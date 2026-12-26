import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.module';
import { assertProviderMember, mapDbError, withActor } from '../../middleware/transaction.helper';
import { NotificationsService } from '../notifications/notifications.module';

const CLAIM_STEPS: Record<string, string[]> = { pending: ['accepted', 'rejected'], accepted: ['resolved'] };
const DISPUTE_STEPS: Record<string, string[]> = {
  open: ['investigating', 'resolved', 'closed'], investigating: ['resolved', 'closed'],
};

@Injectable()
export class AfterSalesService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async people(ids: string[]) {
    const rows = await this.db.users.findMany({
      where: { id: { in: [...new Set(ids)] } }, select: { id: true, full_name: true, email: true, phone: true },
    });
    return new Map(rows.map(u => [u.id, u]));
  }

  async listWarranties(customerId: string) {
    const rows = await this.db.warranties.findMany({
      where: { customer_id: customerId },
      include: { warranty_requests: { orderBy: { created_at: 'desc' } } },
      orderBy: { starts_at: 'desc' },
    });
    const now = new Date();
    return rows.map(w => ({
      id: w.id, orderItemId: w.order_item_id, repairOrderId: w.repair_order_id,
      terms: w.terms, startsAt: w.starts_at, endsAt: w.ends_at,
      active: now >= w.starts_at && now < w.ends_at,
      requests: w.warranty_requests.map(r => ({
        id: r.id, description: r.description, status: r.status,
        resolution: r.resolution, createdAt: r.created_at,
      })),
    }));
  }

  async createWarrantyRequest(customerId: string, warrantyId: string, description: string) {
    return withActor(this.db, customerId, async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${warrantyId}, 0))`;
      const warranty = await tx.warranties.findFirst({
        where: { id: warrantyId, customer_id: customerId },
        include: {
          order_items: { select: { provider_id: true, product_name: true } }, repair_orders: { select: { provider_id: true } },
          warranty_requests: { where: { status: { in: ['pending', 'accepted'] } }, select: { id: true } },
        },
      });
      if (!warranty) throw new NotFoundException('Không tìm thấy phiếu bảo hành');
      if (warranty.warranty_requests.length) throw new ConflictException('Phiếu này đang có yêu cầu bảo hành chưa xử lý xong');
      const created = await tx.warranty_requests.create({
        data: { warranty_id: warrantyId, customer_id: customerId, description: description.trim() },
      });
      await this.notifications.notifyShop((warranty.order_items ?? warranty.repair_orders)!.provider_id, 'warranty_requested',
        `Khách yêu cầu bảo hành ${warranty.order_items?.product_name ?? 'máy đã sửa'}: ${created.description.slice(0, 200)}`,
        created.id, tx);
      return {
        id: created.id, warrantyId: created.warranty_id,
        description: created.description, status: created.status, createdAt: created.created_at,
      };
    }).catch(e => mapDbError(e, 'Phiếu bảo hành không còn hiệu lực'));
  }

  async listWarrantyRequests(userId: string, roles: string[]) {
    const isAdmin = roles.includes('admin');
    const providerIds = (await this.db.provider_members.findMany({
      where: { user_id: userId, active: true },
      select: { provider_id: true },
    })).map(m => m.provider_id);

    const rows = await this.db.warranty_requests.findMany({
      where: isAdmin
        ? {}
        : {
            OR: [
              { customer_id: userId },
              ...(providerIds.length
                ? [
                    { warranties: { order_items: { provider_id: { in: providerIds } } } },
                    { warranties: { repair_orders: { provider_id: { in: providerIds } } } },
                  ]
                : []),
            ],
          },
      include: { warranties: { include: {
        order_items: { select: { provider_id: true, order_id: true, product_name: true, sku: true } },
        repair_orders: { select: { provider_id: true, repair_requests: { select: { device_description: true } } } },
      } } },
      orderBy: { created_at: 'desc' },
    });
    const people = await this.people(rows.map(r => r.customer_id));
    return rows.map(r => ({
      id: r.id, warrantyId: r.warranty_id, customerId: r.customer_id,
      providerId: r.warranties.order_items?.provider_id ?? r.warranties.repair_orders?.provider_id ?? null,
      subject: r.warranties.order_items?.product_name ?? r.warranties.repair_orders?.repair_requests.device_description ?? '',
      orderId: r.warranties.order_items?.order_id ?? null, repairOrderId: r.warranties.repair_order_id,
      endsAt: r.warranties.ends_at,
      customerName: people.get(r.customer_id)?.full_name ?? '', customerPhone: people.get(r.customer_id)?.phone ?? null,
      description: r.description, status: r.status, resolution: r.resolution, createdAt: r.created_at,
    }));
  }

  async resolveWarrantyRequest(
    actorId: string,
    id: string,
    status: 'accepted' | 'rejected' | 'resolved',
    resolution?: string,
  ) {
    return withActor(this.db, actorId, async tx => {
      await tx.$queryRaw`SELECT id FROM warranty_requests WHERE id=${id}::uuid FOR UPDATE`;
      const req = await tx.warranty_requests.findUnique({
        where: { id },
        include: { warranties: { include: { order_items: true, repair_orders: true } } },
      });
      if (!req) throw new NotFoundException('Không tìm thấy yêu cầu bảo hành');
      const providerId = req.warranties.order_items?.provider_id ?? req.warranties.repair_orders?.provider_id;
      if (!providerId) throw new ForbiddenException('Không xác định được đơn vị bảo hành');
      await assertProviderMember(tx, providerId, actorId, ['owner', 'manager', 'staff']);
      if (!CLAIM_STEPS[req.status]?.includes(status)) {
        throw new ConflictException(req.status === 'pending' ? 'Cần tiếp nhận yêu cầu trước khi ghi đã xử lý xong'
          : req.status === 'accepted' ? 'Yêu cầu đã được tiếp nhận, chỉ còn bước ghi kết quả xử lý'
            : 'Yêu cầu bảo hành này đã khép lại');
      }
      if (!resolution?.trim()) throw new BadRequestException('Cần ghi nội dung trả lời khách');
      const updated = await tx.warranty_requests.update({ where: { id }, data: { status, resolution: resolution.trim() } });
      await this.notifications.notify(
        req.customer_id, 'warranty_updated',
        `Yêu cầu bảo hành của bạn: ${{ accepted: 'đã được tiếp nhận', rejected: 'bị từ chối', resolved: 'đã xử lý xong' }[status]}. ${updated.resolution}`,
        updated.id, tx,
      );
      return { id: updated.id, status: updated.status, resolution: updated.resolution };
    });
  }

  async createReview(
    customerId: string,
    input: { orderItemId?: string; repairOrderId?: string; rating: number; comment?: string },
  ) {
    if (Boolean(input.orderItemId) === Boolean(input.repairOrderId)) {
      throw new BadRequestException('Phải chọn đúng một trong hai: orderItemId hoặc repairOrderId');
    }
    return withActor(this.db, customerId, async tx => {
      if (input.orderItemId) {
        const review = await tx.product_reviews.create({
          data: {
            customer_id: customerId, order_item_id: input.orderItemId,
            rating: input.rating, comment: input.comment?.trim() ?? null,
          },
        });
        return {
          id: review.id, kind: 'product', orderItemId: review.order_item_id,
          rating: review.rating, comment: review.comment, createdAt: review.created_at,
        };
      }
      const review = await tx.service_reviews.create({
        data: {
          customer_id: customerId, repair_order_id: input.repairOrderId!,
          rating: input.rating, comment: input.comment?.trim() ?? null,
        },
      });
      return {
        id: review.id, kind: 'service', repairOrderId: review.repair_order_id,
        rating: review.rating, comment: review.comment, createdAt: review.created_at,
      };
    }).catch(e => mapDbError(e, 'Chỉ được đánh giá một lần sau khi giao dịch hoàn tất'));
  }

  async updateReview(customerId: string, kind: string, id: string, rating: number, comment?: string) {
    if (kind !== 'product' && kind !== 'service') {
      throw new BadRequestException('Loại đánh giá chỉ chấp nhận product hoặc service');
    }
    return withActor(this.db, customerId, async tx => {
      if (kind === 'product') {
        const existing = await tx.product_reviews.findFirst({ where: { id, customer_id: customerId } });
        if (!existing) throw new NotFoundException('Không tìm thấy đánh giá sản phẩm');
        const updated = await tx.product_reviews.update({
          where: { id }, data: { rating, comment: comment?.trim() ?? existing.comment },
        });
        return { id: updated.id, kind, rating: updated.rating, comment: updated.comment };
      }
      const existing = await tx.service_reviews.findFirst({ where: { id, customer_id: customerId } });
      if (!existing) throw new NotFoundException('Không tìm thấy đánh giá dịch vụ');
      const updated = await tx.service_reviews.update({
        where: { id }, data: { rating, comment: comment?.trim() ?? existing.comment },
      });
      return { id: updated.id, kind, rating: updated.rating, comment: updated.comment };
    });
  }

  async productReviews(productId: string) {
    const rows = await this.db.product_reviews.findMany({
      where: { order_items: { product_id: productId } },
      include: { users: { select: { full_name: true } } },
      orderBy: { created_at: 'desc' },
    });
    const avg = rows.length ? Number((rows.reduce((s, r) => s + r.rating, 0) / rows.length).toFixed(2)) : null;
    return {
      count: rows.length, averageRating: avg,
      items: rows.map(r => ({
        id: r.id, customerName: r.users.full_name, rating: r.rating,
        comment: r.comment, createdAt: r.created_at,
      })),
    };
  }

  async providerReviews(providerId: string) {
    const rows = await this.db.service_reviews.findMany({
      where: { repair_orders: { provider_id: providerId } },
      include: { users: { select: { full_name: true } } },
      orderBy: { created_at: 'desc' },
    });
    const avg = rows.length ? Number((rows.reduce((s, r) => s + r.rating, 0) / rows.length).toFixed(2)) : null;
    return {
      count: rows.length, averageRating: avg,
      items: rows.map(r => ({
        id: r.id, customerName: r.users.full_name, rating: r.rating,
        comment: r.comment, createdAt: r.created_at,
      })),
    };
  }

  async createDispute(
    customerId: string,
    input: { orderId?: string; repairOrderId?: string; description: string },
  ) {
    if (Boolean(input.orderId) === Boolean(input.repairOrderId)) {
      throw new BadRequestException('Phải chọn đúng một trong hai: orderId hoặc repairOrderId');
    }
    return withActor(this.db, customerId, async tx => {
      const subject = (input.orderId ?? input.repairOrderId)!;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${subject}, 0))`;
      let shop = { providerId: '', technicianId: undefined as string | undefined };
      if (input.orderId) {
        const order = await tx.orders.findFirst({ where: { id: input.orderId, customer_id: customerId } });
        if (!order) throw new NotFoundException('Không tìm thấy đơn hàng');
        if (['pending', 'cancelled'].includes(order.status)) throw new ConflictException('Cửa hàng chưa nhận đơn này nên chưa thể khiếu nại');
        shop.providerId = order.provider_id;
      } else if (input.repairOrderId) {
        const ro = await tx.repair_orders.findFirst({
          where: { id: input.repairOrderId, customer_id: customerId }, include: { appointments: { select: { technician_user_id: true } } },
        });
        if (!ro) throw new NotFoundException('Không tìm thấy đơn sửa chữa');
        if (['scheduled', 'cancelled'].includes(ro.status)) throw new ConflictException('Cửa hàng chưa nhận máy nên chưa thể khiếu nại');
        shop = { providerId: ro.provider_id, technicianId: ro.appointments.technician_user_id };
      }
      const open = await tx.disputes.findFirst({ where: {
        ...(input.orderId ? { order_id: input.orderId } : { repair_order_id: input.repairOrderId }), status: { in: ['open', 'investigating'] },
      } });
      if (open) throw new ConflictException('Đơn này đang có khiếu nại chờ xử lý');
      const created = await tx.disputes.create({
        data: {
          customer_id: customerId,
          order_id: input.orderId ?? null,
          repair_order_id: input.repairOrderId ?? null,
          description: input.description.trim(),
          status: 'open',
        },
      });
      const about = `đơn ${input.orderId ? 'linh kiện' : 'sửa'} #${subject.slice(0, 8).toUpperCase()}`;
      await this.notifications.notifyAdmins('dispute_opened', `Khiếu nại mới về ${about}.`, created.id, tx);
      await this.notifications.notifyShop(shop.providerId, 'dispute_opened',
        `Khách khiếu nại ${about}: ${created.description.slice(0, 300)} RepairTech sẽ liên hệ để xác minh.`,
        created.id, tx, { technicianId: shop.technicianId });
      return {
        id: created.id, orderId: created.order_id, repairOrderId: created.repair_order_id,
        description: created.description, status: created.status, createdAt: created.created_at,
      };
    });
  }

  async listDisputes(userId: string, roles: string[]) {
    const isAdmin = roles.includes('admin');
    const rows = await this.db.disputes.findMany({
      where: isAdmin ? {} : { customer_id: userId },
      orderBy: { created_at: 'desc' },
    });
    const people = isAdmin ? await this.people(rows.map(d => d.customer_id)) : undefined;
    return rows.map(d => ({
      ...(people ? { customerName: people.get(d.customer_id)?.full_name, customerEmail: people.get(d.customer_id)?.email } : {}),
      id: d.id, customerId: d.customer_id, orderId: d.order_id, repairOrderId: d.repair_order_id,
      description: d.description, status: d.status, resolution: d.resolution, createdAt: d.created_at,
    }));
  }

  async resolveDispute(
    adminId: string,
    id: string,
    status: 'investigating' | 'resolved' | 'closed',
    resolution?: string,
  ) {
    return withActor(this.db, adminId, async tx => {
      await tx.$queryRaw`SELECT id FROM disputes WHERE id=${id}::uuid FOR UPDATE`;
      const existing = await tx.disputes.findUnique({
        where: { id }, include: { orders: { select: { provider_id: true } }, repair_orders: { select: { provider_id: true } } },
      });
      if (!existing) throw new NotFoundException('Không tìm thấy khiếu nại');
      if (!DISPUTE_STEPS[existing.status]?.includes(status)) {
        throw new ConflictException(existing.status === 'investigating' ? 'Khiếu nại đang được xác minh, hãy ghi kết quả giải quyết'
          : 'Khiếu nại này đã khép lại, không sửa kết quả được');
      }
      if (!resolution?.trim()) throw new BadRequestException('Cần ghi nội dung xử lý để báo cho khách');
      const updated = await tx.disputes.update({ where: { id }, data: { status, resolution: resolution.trim() } });
      await this.notifications.notify(
        existing.customer_id, 'dispute_updated',
        `Khiếu nại của bạn ${{ investigating: 'đang được xác minh', resolved: 'đã được giải quyết', closed: 'đã đóng' }[status]}. ${updated.resolution}`,
        updated.id, tx,
      );
      if (status !== 'investigating') await this.notifications.notifyShop(
        (existing.orders ?? existing.repair_orders)!.provider_id, 'dispute_updated',
        `RepairTech đã khép lại khiếu nại của khách. Kết quả: ${updated.resolution}`, updated.id, tx);
      return { id: updated.id, status: updated.status, resolution: updated.resolution };
    });
  }
}
