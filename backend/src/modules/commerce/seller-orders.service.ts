import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.module';
import { asMoney, assertProviderMember, mapDbError, Tx, withActor } from '../../middleware/transaction.helper';
import { InventoryGateway } from '../platform/inventory.gateway';
import { NotificationsService } from '../notifications/notifications.module';
import { checkoutSummary, lockSubject, confirmHeld } from './settlement';
import { cancelPending } from './orders.service';

export type OrderStatus =
  | 'pending' | 'confirmed' | 'processing' | 'shipping' | 'delivered'
  | 'delivery_failed' | 'completed' | 'cancelled' | 'return_requested' | 'returned';

// Notifications are read by customers, so they use the words shown on the order page.
const STATUS_TEXT: Record<OrderStatus, string> = {
  pending: 'Chờ xác nhận', confirmed: 'Đã xác nhận', processing: 'Đang đóng gói', shipping: 'Đang giao hàng',
  delivered: 'Đã giao hàng', delivery_failed: 'Giao không thành công', completed: 'Hoàn tất', cancelled: 'Đã hủy',
  return_requested: 'Đã yêu cầu trả hàng', returned: 'Đã trả hàng',
};

// SRS Section 5 state machine for seller-driven transitions.
const SELLER_TRANSITIONS: Record<string, OrderStatus[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['processing', 'cancelled'],
  processing: ['shipping'],
  shipping: ['delivered', 'delivery_failed'],
  delivery_failed: ['shipping', 'cancelled'],
  // A delivered order closes when the customer confirms it, or by itself after RETURN_DAYS (BR-042).
  return_requested: ['returned', 'completed'],
};

// Days a customer has to confirm or return a delivered order before it closes by itself.
export const RETURN_DAYS = 7;

export async function issueOrderWarranties(tx: Tx, orderId: string, customerId: string) {
  const items = await tx.order_items.findMany({
    where: { order_id: orderId, warranty_months: { gt: 0 } },
  });
  const now = new Date();
  for (const item of items) {
    const existing = await tx.warranties.findFirst({ where: { order_item_id: item.id } });
    if (existing) continue;
    const ends = new Date(now);
    ends.setMonth(ends.getMonth() + item.warranty_months);
    await tx.warranties.create({
      data: {
        customer_id: customerId,
        order_item_id: item.id,
        terms: `Bảo hành linh kiện ${item.product_name} (${item.sku}) trong ${item.warranty_months} tháng theo chính sách nhà bán.`,
        starts_at: now,
        ends_at: ends,
      },
    });
  }
}

@Injectable()
export class SellerOrdersService {
  constructor(
    private readonly db: PrismaService,
    private readonly gateway: InventoryGateway,
    private readonly notifications: NotificationsService,
  ) {}

  private async providerIdsForUser(userId: string) {
    const rows = await this.db.provider_members.findMany({
      where: { user_id: userId, active: true, providers: { status: 'verified' } },
      select: { provider_id: true },
    });
    return rows.map(r => r.provider_id);
  }

  async list(userId: string, status?: string) {
    const providerIds = await this.providerIdsForUser(userId);
    if (!providerIds.length) return [];
    const rows = await this.db.orders.findMany({
      where: { provider_id: { in: providerIds }, ...(status ? { status } : {}) },
      orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
      include: {
        order_items: true,
        checkout_groups: { select: checkoutSummary },
      },
    });
    // The customer's reason lives in the notice sent to each member of the shop.
    const returning = rows.filter(o => o.status === 'return_requested').map(o => o.id);
    const notes = new Map((returning.length ? await this.db.notifications.findMany({
      where: { user_id: userId, kind: 'return_requested', resource_id: { in: returning } },
      select: { resource_id: true, body: true }, orderBy: { created_at: 'asc' },
    }) : []).map(n => [n.resource_id, n.body]));
    return rows.map(o => ({
      returnNote: notes.get(o.id) ?? null,
      id: o.id, checkoutId: o.checkout_group_id, providerId: o.provider_id,
      customerId: o.customer_id, repairOrderId: o.repair_order_id,
      status: o.status, createdAt: o.created_at,
      address: o.checkout_groups.shipping_address,
      payment: o.status === 'cancelled' ? null : o.checkout_groups.payments[0] ?? null,
      shippingFee: asMoney(o.shipping_fee) ?? 0,
      discount: asMoney(o.discount) ?? 0,
      total: asMoney(o.order_items.reduce((s, i) => s + i.unit_price * BigInt(i.quantity), o.shipping_fee - o.discount)) ?? 0,
      items: o.order_items.map(i => ({
        id: i.id, productId: i.product_id, sku: i.sku, name: i.product_name,
        price: asMoney(i.unit_price) ?? 0, quantity: i.quantity, warrantyMonths: i.warranty_months,
      })),
    }));
  }

  async detail(userId: string, orderId: string) {
    const providerIds = await this.providerIdsForUser(userId);
    const order = await this.db.orders.findFirst({
      where: { id: orderId, provider_id: { in: providerIds } },
      include: { order_items: true, checkout_groups: { select: checkoutSummary } },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng thuộc cửa hàng của bạn');
    return {
      id: order.id, checkoutId: order.checkout_group_id, providerId: order.provider_id,
      customerId: order.customer_id, status: order.status, createdAt: order.created_at,
      address: order.checkout_groups.shipping_address,
      payment: order.status === 'cancelled' ? null : order.checkout_groups.payments[0] ?? null,
      shippingFee: asMoney(order.shipping_fee) ?? 0,
      total: asMoney(order.order_items.reduce((s, i) => s + i.unit_price * BigInt(i.quantity), order.shipping_fee - order.discount)) ?? 0,
      items: order.order_items.map(i => ({
        id: i.id, productId: i.product_id, sku: i.sku, name: i.product_name,
        price: asMoney(i.unit_price) ?? 0, quantity: i.quantity, warrantyMonths: i.warranty_months,
      })),
    };
  }

  async updateStatus(userId: string, orderId: string, nextStatus: OrderStatus, reason?: string) {
    let inventoryTouched = false;
    await withActor(this.db, userId, async tx => {
      const target = await tx.orders.findUnique({ where: { id: orderId } });
      if (!target) throw new NotFoundException('Không tìm thấy đơn hàng');
      await lockSubject(tx, target.checkout_group_id);
      const order = await tx.orders.findUnique({
        where: { id: orderId },
        include: { order_items: { include: { stock_reservations: true } } },
      });
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng');
      await assertProviderMember(tx, order.provider_id, userId, ['owner', 'manager', 'staff']);
      const allowed = SELLER_TRANSITIONS[order.status] ?? [];
      if (!allowed.includes(nextStatus)) {
        throw new ConflictException(order.status === 'delivered'
          ? `Đơn đã giao chờ khách xác nhận, hoặc tự hoàn tất sau ${RETURN_DAYS} ngày khi đã thu đủ tiền`
          : `Đơn đang ở trạng thái "${STATUS_TEXT[order.status as OrderStatus]}", không chuyển sang "${STATUS_TEXT[nextStatus]}" được`);
      }
      const refusing = order.status === 'return_requested' && nextStatus === 'completed';
      if (refusing && !reason?.trim()) throw new BadRequestException('Cần ghi lý do từ chối trả hàng để báo cho khách');
      if (order.status === 'pending' && nextStatus === 'confirmed') {
        const cod = await tx.payments.findFirst({
          where: { checkout_group_id: order.checkout_group_id, method: 'cod', status: 'unpaid' },
        });
        if (!cod) throw new ConflictException('Chưa nhận thanh toán trực tuyến');
        await confirmHeld(tx, orderId);
        inventoryTouched = true;
      } else if (nextStatus === 'cancelled') {
        await cancelPending(tx, orderId, order.checkout_group_id, order.status);
        inventoryTouched = true;
        // Restock items that were already consumed upon confirmation.
        for (const item of order.order_items) {
          if (item.stock_reservations?.status === 'consumed') {
            await tx.inventories.update({
              where: { product_id: item.product_id },
              data: { on_hand: { increment: item.quantity } },
            });
            await tx.stock_movements.create({
              data: {
                product_id: item.product_id,
                reservation_id: item.stock_reservations.id,
                delta_on_hand: item.quantity,
                delta_reserved: 0,
                reason: 'order_cancelled_restock',
              },
            });
            inventoryTouched = true;
          }
        }
      } else {
        await tx.orders.update({ where: { id: orderId }, data: { status: nextStatus } });
        if (nextStatus === 'completed') {
          await issueOrderWarranties(tx, orderId, order.customer_id);
        }
      }
      await this.notifications.notify(
        order.customer_id,
        'order_status',
        `Đơn hàng ${orderId.slice(0, 8)} ${refusing
          ? `không được nhận trả hàng. Lý do: ${reason!.trim()} Bạn có thể gửi khiếu nại nếu chưa đồng ý`
          : 'đã chuyển sang trạng thái: ' + STATUS_TEXT[nextStatus]}.`,
        orderId,
        tx,
      );
    }).catch(e => mapDbError(e, 'Không thể cập nhật trạng thái đơn hàng'));
    if (inventoryTouched) this.gateway.inventoryChanged();
    return this.detail(userId, orderId);
  }

  private async lockOwnOrder(tx: Tx, customerId: string, orderId: string) {
    const target = await tx.orders.findFirst({ where: { id: orderId, customer_id: customerId } });
    if (!target) throw new NotFoundException('Không tìm thấy đơn hàng');
    await lockSubject(tx, target.checkout_group_id);
    return tx.orders.findUniqueOrThrow({ where: { id: orderId } });
  }

  async customerConfirmDelivery(customerId: string, orderId: string) {
    return withActor(this.db, customerId, async tx => {
      const order = await this.lockOwnOrder(tx, customerId, orderId);
      if (order.status !== 'delivered') {
        throw new ConflictException('Chỉ có thể xác nhận hoàn tất khi đơn đã giao');
      }
      await tx.orders.update({ where: { id: orderId }, data: { status: 'completed' } });
      await issueOrderWarranties(tx, orderId, customerId);
      await this.notifications.notify(
        customerId, 'order_completed',
        `Đơn hàng ${orderId.slice(0, 8)} đã hoàn tất và cấp phiếu bảo hành điện tử (nếu có).`,
        orderId, tx,
      );
      await this.notifications.notifyShop(order.provider_id, 'order_completed',
        `Khách đã xác nhận nhận đơn #${orderId.slice(0, 8).toUpperCase()}.`, orderId, tx);
      return { id: orderId, status: 'completed' };
    });
  }

  async customerRequestReturn(customerId: string, orderId: string, reason?: string) {
    return withActor(this.db, customerId, async tx => {
      const order = await this.lockOwnOrder(tx, customerId, orderId);
      if (order.status !== 'delivered') {
        throw new ConflictException('Chỉ có thể yêu cầu đổi trả khi đơn đã giao');
      }
      await tx.orders.update({ where: { id: orderId }, data: { status: 'return_requested' } });
      await this.notifications.notifyShop(order.provider_id, 'return_requested',
        `Khách yêu cầu trả đơn ${orderId.slice(0, 8)}.${reason ? ` Lý do: ${reason.trim()}` : ''}`, orderId, tx);
      return { id: orderId, status: 'return_requested' };
    });
  }
}
