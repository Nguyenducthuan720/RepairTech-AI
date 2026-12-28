import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.module';
import { asMoney, assertNotOwnShop, assertProviderMember, mapDbError, Tx, withActor } from '../../middleware/transaction.helper';
import { digest } from '../commerce/cart.service';
import { cancelPending } from '../commerce/orders.service';
import { issueOrderWarranties } from '../commerce/seller-orders.service';
import { lockSubject } from '../commerce/settlement';
import { assertBookableSlot, shopHours, holdUntil, vietnamTime } from './booking-window';
import { cityKey, serviceRates } from '../services/service-pricing';
import { InventoryGateway } from '../platform/inventory.gateway';
import { NotificationsService } from '../notifications/notifications.module';
import {
  ApproveOfficialDto, BundlePurchaseInstallDto, CompleteRepairDto, CreateAppointmentDto,
  CreateChangeRequestDto, CreateQuotationDto, CreateRepairRequestDto, DecideChangeRequestDto,
  InspectRepairOrderDto, RespondRecipientDto, SubmitTestResultDto,
} from './repair.dto';


const code = (id: string) => '#' + id.slice(0, 8).toUpperCase();

/** The longest period a shop promised in its quote, e.g. "6 tháng cho pin". Three months when it named none. */
export function warrantyPeriod(terms: string, installOnly = false): { unit: 'day' | 'month'; count: number } | null {
  // A bundle's quote also states the part's own warranty, which has a separate certificate.
  const text = installOnly ? terms.split(/[;.,\n]/).filter(t => !/linh kiện/i.test(t)).join(';') : terms;
  const periods = [...text.matchAll(/(\d{1,3})\s*(ngày|tháng|năm)/gi)].map(([, count, unit]) => {
    const n = Number(count);
    return /ngày/i.test(unit) ? { unit: 'day' as const, count: n, days: n }
      : { unit: 'month' as const, count: Math.min(/năm/i.test(unit) ? n * 12 : n, 60), days: n * (/năm/i.test(unit) ? 365 : 30) };
  }).filter(p => p.count > 0).sort((a, b) => b.days - a.days);
  if (periods.length) return { unit: periods[0].unit, count: periods[0].count };
  return /không (?:có )?bảo hành|(?:^|\D)0\s*(?:ngày|tháng|năm)/i.test(text) ? null : { unit: 'month', count: 3 };
}

/** The period comes from the quote the customer approved (BR-048), never from the request. */
export async function issueRepairWarranty(tx: Tx, repairOrderId: string, customerId: string) {
  const existing = await tx.warranties.findFirst({ where: { repair_order_id: repairOrderId } });
  if (existing) return;
  // A customer who declined the quote only settles the inspection fee. No work, no warranty.
  const order = await tx.repair_orders.findUniqueOrThrow({
    where: { id: repairOrderId },
    include: { appointments: { select: { quotation_id: true } }, repair_order_items: { select: { purchased_item_id: true } } },
  });
  if (!order.accepted_at && !order.official_quotation_id) return;
  const quote = await tx.quotations.findUniqueOrThrow({
    where: { id: order.official_quotation_id ?? order.appointments.quotation_id }, select: { warranty_terms: true },
  });
  const period = warrantyPeriod(quote.warranty_terms, order.repair_order_items.some(i => i.purchased_item_id));
  if (!period) return;
  const now = new Date();
  const ends = new Date(now);
  if (period.unit === 'day') ends.setDate(ends.getDate() + period.count);
  else ends.setMonth(ends.getMonth() + period.count);
  await tx.warranties.create({
    data: {
      customer_id: customerId,
      repair_order_id: repairOrderId,
      terms: `Bảo hành sửa chữa đơn ${code(repairOrderId)} trong ${period.count} ${period.unit === 'day' ? 'ngày' : 'tháng'}. Theo báo giá: ${quote.warranty_terms}`,
      starts_at: now,
      ends_at: ends,
    },
  });
}

@Injectable()
export class RepairService {
  constructor(
    private readonly db: PrismaService,
    private readonly gateway: InventoryGateway,
    private readonly notifications: NotificationsService,
  ) {}

  async createRequest(customerId: string, dto: CreateRepairRequestDto) {
    return withActor(this.db, customerId, async tx => {
      if (dto.analysisId) {
        // A second click on the same AI result must not send shops a duplicate.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${dto.analysisId}, 0))`;
        const open = await tx.repair_requests.findFirst({
          where: { analysis_id: dto.analysisId, customer_id: customerId, status: { in: ['requested', 'quoted'] } },
        });
        if (open) throw new ConflictException('Bạn đã gửi yêu cầu sửa chữa từ kết quả AI này. Xem lại trong mục Theo dõi đơn.');
      }
      let targetProviderIds: string[] = [];
      if (dto.providerIds?.length) {
        const verified = await tx.providers.findMany({
          where: { id: { in: dto.providerIds }, status: 'verified', service_profiles: { isNot: null } },
          select: { id: true },
        });
        if (!verified.length) throw new BadRequestException('Không có đơn vị sửa chữa hợp lệ trong danh sách');
        targetProviderIds = verified.map(v => v.id);
        await assertNotOwnShop(tx, targetProviderIds, customerId);
      } else {
        // "HCM", "TP. Ho Chi Minh" and "Thành phố Hồ Chí Minh" are the same place.
        const wanted = cityKey(dto.city);
        const matched = (await tx.providers.findMany({
          where: {
            status: 'verified', service_profiles: { isNot: null },
            provider_members: { none: { user_id: customerId, active: true } },
          },
          select: { id: true, city: true }, orderBy: { id: 'asc' },
        })).filter(p => wanted && cityKey(p.city).includes(wanted)).slice(0, 10);
        targetProviderIds = matched.map(m => m.id);
      }

      const req = await tx.repair_requests.create({
        data: {
          customer_id: customerId,
          device_model_id: dto.deviceModelId ?? null,
          device_description: dto.deviceDescription.trim(),
          symptoms: dto.symptoms.trim(),
          city: dto.city.trim(),
          analysis_id: dto.analysisId ?? null,
          status: 'requested',
        },
      });
      if (targetProviderIds.length) {
        await tx.request_recipients.createMany({
          data: targetProviderIds.map(provider_id => ({ request_id: req.id, provider_id, status: 'sent' })),
          skipDuplicates: true,
        });
        for (const providerId of targetProviderIds) {
          await this.notifications.notifyShop(providerId, 'repair_requested',
            `Yêu cầu sửa chữa mới: ${req.device_description} tại ${req.city}. Hãy gửi báo giá cho khách.`, req.id, tx);
        }
      }
      return {
        id: req.id, customerId: req.customer_id, deviceModelId: req.device_model_id,
        deviceDescription: req.device_description, symptoms: req.symptoms, city: req.city,
        analysisId: req.analysis_id, status: req.status, recipientCount: targetProviderIds.length,
        createdAt: req.created_at,
      };
    }).catch(e => mapDbError(e, 'Không thể tạo yêu cầu sửa chữa'));
  }

  async listRequests(userId: string, roles: string[]) {
    const isProvider = roles.includes('service_provider');
    const providerIds = isProvider
      ? (await this.db.provider_members.findMany({
          where: { user_id: userId, active: true },
          select: { provider_id: true },
        })).map(m => m.provider_id)
      : [];

    const rows = await this.db.repair_requests.findMany({
      where: providerIds.length
        ? { OR: [{ customer_id: userId }, { request_recipients: { some: { provider_id: { in: providerIds } } } }] }
        : { customer_id: userId },
      include: {
        request_recipients: {
          include: {
            service_profiles: { include: { providers: { select: { name: true } } } },
            quotations: { include: { quotation_items: true }, orderBy: [{ version: 'desc' }] },
          },
        },
      },
      orderBy: { created_at: 'desc' },
    });
    return rows.map(r => this.serializeRequest(r, userId, providerIds));
  }

  async detailRequest(userId: string, requestId: string) {
    const providerIds = (await this.db.provider_members.findMany({
      where: { user_id: userId, active: true },
      select: { provider_id: true },
    })).map(m => m.provider_id);

    const r = await this.db.repair_requests.findFirst({
      where: {
        id: requestId,
        OR: [
          { customer_id: userId },
          ...(providerIds.length ? [{ request_recipients: { some: { provider_id: { in: providerIds } } } }] : []),
        ],
      },
      include: {
        request_recipients: {
          include: {
            service_profiles: { include: { providers: { select: { name: true } } } },
            quotations: { include: { quotation_items: true }, orderBy: [{ version: 'desc' }] },
          },
        },
      },
    });
    if (!r) throw new NotFoundException('Không tìm thấy yêu cầu sửa chữa');
    return this.serializeRequest(r, userId, providerIds);
  }

  // The customer compares every quote. A shop sees only its own recipient row and quotes (BR-022).
  private serializeRequest(r: any, viewerId: string, providerIds: string[]) {
    const recipients = r.customer_id === viewerId
      ? r.request_recipients
      : r.request_recipients.filter((rec: any) => providerIds.includes(rec.provider_id));
    const quotations = recipients.flatMap((rec: any) => rec.quotations ?? []);
    return {
      id: r.id, customerId: r.customer_id, deviceModelId: r.device_model_id,
      deviceDescription: r.device_description, symptoms: r.symptoms, city: r.city,
      analysisId: r.analysis_id, status: r.status, createdAt: r.created_at,
      recipients: recipients.map((rec: any) => ({
        providerId: rec.provider_id,
        providerName: rec.service_profiles.providers.name,
        status: rec.status,
      })),
      quotations: quotations.map((q: any) => this.serializeQuotation(q)),
    };
  }

  private serializeQuotation(q: any) {
    const items = (q.quotation_items ?? []).map((i: any) => ({
      id: i.id, kind: i.kind, description: i.description, productId: i.product_id,
      unitPrice: asMoney(i.unit_price) ?? 0, quantity: i.quantity,
      subtotal: asMoney(i.unit_price * BigInt(i.quantity)) ?? 0,
    }));
    const total = items.reduce((s: number, i: { subtotal: number }) => s + i.subtotal, 0);
    return {
      id: q.id, requestId: q.request_id, providerId: q.provider_id,
      version: q.version, kind: q.kind, status: q.status,
      terms: q.terms, warrantyTerms: q.warranty_terms, durationMinutes: q.duration_minutes,
      createdAt: q.created_at, expiresAt: q.expires_at, acceptedAt: q.accepted_at,
      total, items,
    };
  }

  // Serializes quoting, accepting, booking and cancelling of one request.
  private async lockOpenRequest(tx: Tx, requestId: string, unbooked = false) {
    const [request] = await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM repair_requests WHERE id=${requestId}::uuid FOR UPDATE`;
    if (request?.status === 'cancelled') throw new ConflictException('Yêu cầu sửa chữa đã bị hủy');
    // After booking, prices change only through the inspection and its approval.
    if (unbooked && request?.status === 'scheduled') throw new ConflictException('Yêu cầu đã xếp lịch, không đổi báo giá ở bước này được');
  }

  async cancelRequest(customerId: string, requestId: string) {
    return withActor(this.db, customerId, async tx => {
      await tx.$queryRaw`SELECT id FROM repair_requests WHERE id=${requestId}::uuid FOR UPDATE`;
      const req = await tx.repair_requests.findFirst({ where: { id: requestId, customer_id: customerId } });
      if (!req) throw new NotFoundException('Không tìm thấy yêu cầu sửa chữa');
      if (!['requested', 'quoted'].includes(req.status)) {
        throw new ConflictException('Không thể hủy yêu cầu ở trạng thái hiện tại');
      }
      await tx.repair_requests.update({ where: { id: requestId }, data: { status: 'cancelled' } });
      const recipients = await tx.request_recipients.findMany({
        where: { request_id: requestId, status: { not: 'declined' } }, select: { provider_id: true },
      });
      for (const r of recipients) {
        await this.notifications.notifyShop(r.provider_id, 'repair_request_cancelled',
          `Khách đã hủy yêu cầu sửa ${req.device_description}.`, requestId, tx);
      }
      return { id: requestId, status: 'cancelled' };
    });
  }

  async respondRecipient(userId: string, requestId: string, dto: RespondRecipientDto) {
    return withActor(this.db, userId, async tx => {
      const { providers: shop } = await assertProviderMember(tx, dto.providerId, userId, ['owner', 'manager']);
      await this.lockOpenRequest(tx, requestId, true);
      const updated = await tx.request_recipients.updateMany({
        where: { request_id: requestId, provider_id: dto.providerId, status: { in: ['sent', 'received'] } },
        data: { status: dto.status },
      });
      if (!updated.count) throw new NotFoundException('Không tìm thấy yêu cầu đang chờ cửa hàng này trả lời');
      if (dto.status === 'declined') {
        const request = await tx.repair_requests.findUniqueOrThrow({
          where: { id: requestId }, include: { request_recipients: { select: { status: true } } },
        });
        const waiting = request.request_recipients.some(r => r.status !== 'declined');
        await this.notifications.notify(request.customer_id, 'repair_request_declined',
          `${shop.name} không nhận sửa ${request.device_description}.` +
          (waiting ? ' Các cửa hàng khác vẫn đang xem yêu cầu.' : ' Hãy hủy yêu cầu này và gửi lại tới cửa hàng khác.'), requestId, tx);
      }
      return { requestId, providerId: dto.providerId, status: dto.status };
    });
  }

  async createQuotation(userId: string, requestId: string, dto: CreateQuotationDto) {
    const expiresAt = new Date(dto.expiresAt);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date()) {
      throw new BadRequestException('Thời hạn báo giá phải ở tương lai');
    }
    return withActor(this.db, userId, async tx => {
      const membership = await assertProviderMember(tx, dto.providerId, userId, ['owner', 'manager']);
      if (membership.providers.status !== 'verified') {
        throw new ForbiddenException('Đơn vị dịch vụ chưa được xác minh');
      }
      const recipient = await tx.request_recipients.findUnique({
        where: { request_id_provider_id: { request_id: requestId, provider_id: dto.providerId } },
        include: { repair_requests: true },
      });
      if (!recipient) throw new NotFoundException('Đơn vị chưa được gửi yêu cầu sửa chữa này');
      await this.lockOpenRequest(tx, requestId, true);
      const { status: answer } = await tx.request_recipients.findUniqueOrThrow({
        where: { request_id_provider_id: { request_id: requestId, provider_id: dto.providerId } }, select: { status: true },
      });
      if (answer === 'declined') throw new ConflictException('Cửa hàng đã từ chối yêu cầu này');
      const chosen = await tx.quotations.findFirst({
        where: { request_id: requestId, status: 'accepted', provider_id: { not: dto.providerId }, expires_at: { gt: new Date() } },
      });
      if (chosen) throw new ConflictException('Khách đã chọn báo giá của cửa hàng khác');
      // The new version replaces the one still waiting, so the customer cannot accept an outdated price (BR-046).
      await tx.quotations.updateMany({
        where: { request_id: requestId, provider_id: dto.providerId, status: 'sent' }, data: { status: 'expired' },
      });
      const last = await tx.quotations.findFirst({
        where: { request_id: requestId, provider_id: dto.providerId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const version = (last?.version ?? 0) + 1;
      // Insert draft first so trigger lock_quote_line allows adding items.
      const draft = await tx.quotations.create({
        data: {
          request_id: requestId, provider_id: dto.providerId, version,
          kind: dto.kind ?? 'preliminary', status: 'draft',
          terms: dto.terms.trim(), warranty_terms: dto.warrantyTerms.trim(),
          duration_minutes: dto.durationMinutes, expires_at: expiresAt,
        },
      });
      await tx.quotation_items.createMany({
        data: dto.items.map(i => ({
          quotation_id: draft.id, kind: i.kind, description: i.description.trim(),
          product_id: i.productId ?? null, unit_price: BigInt(i.unitPrice), quantity: i.quantity,
        })),
      });
      const sent = await tx.quotations.update({
        where: { id: draft.id },
        data: { status: 'sent' },
        include: { quotation_items: true },
      });
      await tx.request_recipients.update({
        where: { request_id_provider_id: { request_id: requestId, provider_id: dto.providerId } },
        data: { status: 'quoted' },
      });
      if (recipient.repair_requests.status === 'requested') {
        await tx.repair_requests.update({ where: { id: requestId }, data: { status: 'quoted' } });
      }
      await this.notifications.notify(
        recipient.repair_requests.customer_id,
        'quotation_received',
        `Đơn vị ${membership.providers.name} đã gửi báo giá phiên bản v${version}.`,
        sent.id,
        tx,
      );
      return this.serializeQuotation(sent);
    }).catch(e => mapDbError(e, 'Không thể tạo báo giá'));
  }

  async listQuotations(userId: string, requestId: string) {
    const req = await this.detailRequest(userId, requestId);
    return req.quotations;
  }

  async acceptQuotation(customerId: string, quotationId: string) {
    return withActor(this.db, customerId, async tx => {
      const quote = await tx.quotations.findUnique({
        where: { id: quotationId },
        include: { request_recipients: { include: { repair_requests: true } } },
      });
      if (!quote || quote.request_recipients.repair_requests.customer_id !== customerId) {
        throw new NotFoundException('Không tìm thấy báo giá');
      }
      await this.lockOpenRequest(tx, quote.request_id, true);
      const current = await tx.quotations.findUniqueOrThrow({ where: { id: quotationId }, select: { status: true } });
      if (current.status !== 'sent') throw new ConflictException('Báo giá này không còn để chọn. Hãy xem báo giá mới nhất.');
      if (quote.expires_at <= new Date()) throw new ConflictException('Báo giá đã hết hạn');
      const existingAccepted = await tx.quotations.findFirst({
        where: { request_id: quote.request_id, status: 'accepted' },
      });
      if (existingAccepted) {
        if (existingAccepted.provider_id === quote.provider_id || existingAccepted.expires_at <= new Date()) {
          await tx.quotations.update({ where: { id: existingAccepted.id }, data: { status: 'superseded' } });
        } else {
          throw new ConflictException('Yêu cầu này đã có báo giá được chấp nhận');
        }
      }
      const accepted = await tx.quotations.update({
        where: { id: quotationId },
        data: { status: 'accepted' },
        include: { quotation_items: true },
      });
      const others = await tx.quotations.findMany({
        where: { request_id: quote.request_id, id: { not: quotationId }, status: 'sent' }, select: { provider_id: true },
      });
      await tx.quotations.updateMany({
        where: { request_id: quote.request_id, id: { not: quotationId }, status: 'sent' }, data: { status: 'rejected' },
      });
      const device = quote.request_recipients.repair_requests.device_description;
      await this.notifications.notifyShop(quote.provider_id, 'quotation_accepted',
        `Khách đã chọn báo giá sửa ${device} và sẽ chọn giờ hẹn.`, quote.request_id, tx);
      for (const { provider_id } of others) {
        await this.notifications.notifyShop(provider_id, 'quotation_rejected',
          `Khách đã chọn cửa hàng khác để sửa ${device}.`, quote.request_id, tx);
      }
      return this.serializeQuotation(accepted);
    }).catch(e => mapDbError(e, 'Không thể chấp nhận báo giá'));
  }

  async rejectQuotation(customerId: string, quotationId: string) {
    return withActor(this.db, customerId, async tx => {
      const quote = await tx.quotations.findUnique({
        where: { id: quotationId },
        include: { request_recipients: { include: { repair_requests: true } } },
      });
      if (!quote || quote.request_recipients.repair_requests.customer_id !== customerId) {
        throw new NotFoundException('Không tìm thấy báo giá');
      }
      await this.lockOpenRequest(tx, quote.request_id, true);
      const updated = await tx.quotations.updateMany({ where: { id: quotationId, status: 'sent' }, data: { status: 'rejected' } });
      if (!updated.count) throw new ConflictException('Báo giá không ở trạng thái có thể từ chối');
      await this.notifications.notifyShop(quote.provider_id, 'quotation_rejected',
        `Khách đã từ chối báo giá sửa ${quote.request_recipients.repair_requests.device_description}. Bạn có thể gửi báo giá mới.`, quote.request_id, tx);
      return { id: quotationId, status: 'rejected' };
    });
  }

  async bookAppointment(customerId: string, key: string | undefined, dto: CreateAppointmentDto) {
    const startAt = new Date(dto.startAt);
    const endAt = new Date(dto.endAt);
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime()) || endAt <= startAt) {
      throw new BadRequestException('Khung giờ hẹn không hợp lệ');
    }
    const idempotencyKey = key?.trim();
    if (idempotencyKey && !/^[a-zA-Z0-9_-]{1,128}$/.test(idempotencyKey)) {
      throw new BadRequestException('Idempotency-Key không hợp lệ');
    }
    const reqHash = digest([dto.quotationId, dto.technicianId, startAt.toISOString(), endAt.toISOString()]);

    return withActor(this.db, customerId, async tx => {
      if (idempotencyKey) {
        const prior = await tx.idempotency_keys.findUnique({
          where: { user_id_operation_request_key: { user_id: customerId, operation: 'appointment', request_key: idempotencyKey } },
        });
        if (prior) {
          if (prior.request_hash !== reqHash || !prior.resource_id) {
            throw new ConflictException('Idempotency-Key đã được dùng cho yêu cầu khác');
          }
          const existing = await tx.appointments.findUniqueOrThrow({
            where: { id: prior.resource_id },
            include: { repair_orders: true },
          });
          return {
            appointmentId: existing.id, repairOrderId: existing.repair_orders?.id,
            status: existing.status, startAt: existing.start_at, endAt: existing.end_at, replay: true,
          };
        }
      }

      const quote = await tx.quotations.findUnique({
        where: { id: dto.quotationId },
        include: { request_recipients: { include: { repair_requests: true } } },
      });
      if (!quote || quote.request_recipients.repair_requests.customer_id !== customerId) {
        throw new NotFoundException('Không tìm thấy báo giá');
      }
      await this.lockOpenRequest(tx, quote.request_id);
      if (quote.status !== 'accepted') throw new ConflictException('Báo giá chưa được chấp nhận');
      const profile = await tx.service_profiles.findUniqueOrThrow({
        where: { provider_id: quote.provider_id }, select: { opening_hours: true },
      });
      assertBookableSlot(startAt, endAt, quote.duration_minutes, new Date(), shopHours(profile.opening_hours));
      const tech = await tx.technicians.findFirst({
        where: { id: dto.technicianId, provider_id: quote.provider_id, active: true },
      });
      if (!tech) throw new BadRequestException('Kỹ thuật viên không thuộc đơn vị hoặc không hoạt động');

      const appt = await tx.appointments.create({
        data: {
          quotation_id: quote.id,
          request_id: quote.request_id,
          provider_id: quote.provider_id,
          technician_id: tech.id,
          technician_user_id: tech.user_id,
          start_at: startAt,
          end_at: endAt,
          status: 'scheduled',
        },
      });
      const repairOrder = await tx.repair_orders.create({
        data: {
          appointment_id: appt.id,
          request_id: quote.request_id,
          provider_id: quote.provider_id,
          customer_id: customerId,
          status: 'scheduled',
        },
      });
      await tx.repair_requests.update({
        where: { id: quote.request_id },
        data: { status: 'scheduled' },
      });
      if (idempotencyKey) {
        await tx.idempotency_keys.create({
          data: {
            user_id: customerId, operation: 'appointment', request_key: idempotencyKey,
            request_hash: reqHash, resource_id: appt.id, response_status: 201,
          },
        });
      }
      await this.notifications.notify(
        customerId, 'appointment_scheduled',
        `Đã xác nhận lịch hẹn sửa chữa vào ${vietnamTime(startAt)}.`,
        appt.id, tx,
      );
      await this.notifications.notifyShop(quote.provider_id, 'technician_assigned',
        `Lịch sửa chữa mới vào ${vietnamTime(startAt)}: ${quote.request_recipients.repair_requests.device_description}.`,
        repairOrder.id, tx, { technicianId: tech.user_id });
      return {
        appointmentId: appt.id, repairOrderId: repairOrder.id,
        status: appt.status, startAt: appt.start_at, endAt: appt.end_at, replay: false,
      };
    }).catch(e => mapDbError(e, 'Không thể đặt lịch sửa chữa'));
  }

  async cancelAppointment(userId: string, appointmentId: string) {
    const result = await withActor(this.db, userId, async tx => {
      const appt = await tx.appointments.findUnique({
        where: { id: appointmentId },
        include: { repair_orders: true },
      });
      if (!appt) throw new NotFoundException('Không tìm thấy lịch hẹn');
      const isCustomer = appt.repair_orders?.customer_id === userId;
      if (!isCustomer) {
        await assertProviderMember(tx, appt.provider_id, userId, ['owner', 'manager']);
      }
      if (appt.status !== 'scheduled') throw new ConflictException('Chỉ có thể hủy lịch hẹn đang ở trạng thái đã đặt');
      const bundle = appt.repair_orders && await tx.orders.findFirst({ where: { repair_order_id: appt.repair_orders.id } });
      const told = async () => {
        const at = vietnamTime(appt.start_at);
        await this.notifications.notifyShop(appt.provider_id, 'appointment_cancelled',
          `Lịch hẹn ${at} đã bị ${isCustomer ? 'khách' : 'cửa hàng'} hủy.`, appointmentId, tx,
          { technicianId: appt.technician_user_id, actorId: userId });
        if (!isCustomer && appt.repair_orders) {
          await this.notifications.notify(appt.repair_orders.customer_id, 'appointment_cancelled',
            `Cửa hàng đã hủy lịch hẹn ${at}. ${bundle ? 'Đơn linh kiện kèm theo cũng đã hủy.' : 'Bạn có thể chọn giờ khác trong mục Đơn hàng.'}`, appointmentId, tx);
        }
      };
      if (bundle) {
        if (bundle.status !== 'pending') {
          throw new ConflictException(isCustomer ? 'Cửa hàng đã chuẩn bị linh kiện cho lịch này. Hãy liên hệ cửa hàng để hủy.'
            : 'Linh kiện đã xác nhận. Hãy hủy đơn ở mục Đơn linh kiện, lịch hẹn sẽ hủy theo.');
        }
        await cancelPending(tx, bundle.id, bundle.checkout_group_id);
        await told();
        return { id: appointmentId, status: 'cancelled' };
      }
      const cancelled = await tx.appointments.updateMany({
        where: { id: appointmentId, status: 'scheduled' }, data: { status: 'cancelled' },
      });
      if (!cancelled.count) throw new ConflictException('Lịch đã được xử lý');
      if (appt.repair_orders) {
        await tx.repair_orders.update({ where: { id: appt.repair_orders.id }, data: { status: 'cancelled' } });
      }
      // The chosen quote still stands, so the customer can pick another time (BR-046).
      await tx.repair_requests.updateMany({ where: { id: appt.request_id, status: 'scheduled' }, data: { status: 'quoted' } });
      await told();
      return { id: appointmentId, status: 'cancelled' };
    });
    this.gateway.inventoryChanged();
    return result;
  }

  private async loadAuthorizedOrder(tx: Tx, userId: string, orderId: string, mode: 'any' | 'customer' | 'worker') {
    const order = await tx.repair_orders.findUnique({
      where: { id: orderId },
      include: {
        appointments: true,
        repair_order_items: true,
        repair_change_requests: { include: { repair_change_items: true }, orderBy: { created_at: 'desc' } },
        payments: true,
        service_reviews: { select: { id: true, rating: true, comment: true } },
      },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn sửa chữa');
    const isCustomer = order.customer_id === userId;
    const isAssignedTech = order.appointments.technician_user_id === userId;
    const member = await tx.provider_members.findFirst({
      where: { provider_id: order.provider_id, user_id: userId, active: true },
    });
    const isProviderMgr = Boolean(member && ['owner', 'manager'].includes(member.member_role));

    if (mode === 'customer' && !isCustomer) throw new ForbiddenException('Chỉ khách hàng sở hữu đơn được thao tác');
    if (mode === 'worker' && !isAssignedTech && !isProviderMgr) {
      throw new ForbiddenException('Chỉ kỹ thuật viên được phân công hoặc quản lý đơn vị được thao tác');
    }
    if (mode === 'any' && !isCustomer && !isAssignedTech && !member) {
      throw new ForbiddenException('Không có quyền xem đơn sửa chữa này');
    }
    return order;
  }

  private serializeRepairOrder(o: any) {
    const items = (o.repair_order_items ?? []).map((i: any) => ({
      id: i.id, description: i.description, productId: i.product_id,
      purchasedItemId: i.purchased_item_id, changeRequestId: i.change_request_id,
      quantity: i.quantity, unitPrice: asMoney(i.unit_price) ?? 0,
      subtotal: asMoney(i.unit_price * BigInt(i.quantity)) ?? 0,
    }));
    const total = items.reduce((s: number, i: { subtotal: number }) => s + i.subtotal, 0);
    return {
      id: o.id, appointmentId: o.appointment_id, requestId: o.request_id,
      providerId: o.provider_id, customerId: o.customer_id,
      officialQuotationId: o.official_quotation_id, status: o.status,
      review: o.service_reviews ?? null,
      inspectionResult: o.inspection_result, testResult: o.test_result,
      acceptedAt: o.accepted_at, createdAt: o.created_at,
      startAt: o.appointments?.start_at, endAt: o.appointments?.end_at,
      total, items,
      payment: (o.payments ?? []).filter((p: any) => !['expired', 'failed'].includes(p.status))
        .map((p: any) => ({ id: p.id, method: p.method, status: p.status, amount: asMoney(p.amount) ?? 0 }))[0] ?? null,
      changeRequests: (o.repair_change_requests ?? []).map((cr: any) => ({
        id: cr.id, reason: cr.reason, status: cr.status, createdAt: cr.created_at, decidedAt: cr.decided_at,
        items: cr.repair_change_items.map((ci: any) => ({
          id: ci.id, description: ci.description, productId: ci.product_id,
          unitPrice: asMoney(ci.unit_price) ?? 0, quantity: ci.quantity,
        })),
      })),
    };
  }

  async technicianDashboard(userId: string) {
    const appointments = await this.db.appointments.findMany({
      where: {
        technician_user_id: userId, status: { in: ['scheduled', 'in_progress'] },
        technicians: { active: true, provider_members: { active: true, providers: { status: 'verified' } } },
      },
      select: {
        id: true, provider_id: true, start_at: true, end_at: true, status: true,
        technicians: { select: { provider_members: { select: { providers: { select: { name: true } } } } } },
        repair_orders: { select: { id: true, status: true } },
      },
      orderBy: [{ start_at: 'asc' }, { id: 'asc' }],
    });
    const scheduled = appointments.filter(a => a.status === 'scheduled').length;
    // Why the customer sent the device back, taken from the notice this technician received.
    const reworking = appointments.filter(a => a.repair_orders?.status === 'repairing').map(a => a.repair_orders!.id);
    const notes = new Map((reworking.length ? await this.db.notifications.findMany({
      where: { user_id: userId, kind: 'repair_rework', resource_id: { in: reworking } },
      select: { resource_id: true, body: true }, orderBy: { created_at: 'asc' },
    }) : []).map(n => [n.resource_id, n.body]));
    return {
      scheduled, inProgress: appointments.length - scheduled,
      appointments: appointments.map(a => ({
        id: a.id, providerId: a.provider_id, startAt: a.start_at, endAt: a.end_at, status: a.status,
        providerName: a.technicians.provider_members.providers.name,
        repairOrderId: a.repair_orders?.id, repairStatus: a.repair_orders?.status,
        reworkNote: notes.get(a.repair_orders?.id ?? '') ?? null,
      })),
    };
  }

  async listRepairOrders(userId: string) {
    const providerIds = (await this.db.provider_members.findMany({
      where: { user_id: userId, active: true },
      select: { provider_id: true },
    })).map(m => m.provider_id);

    const rows = await this.db.repair_orders.findMany({
      where: {
        OR: [
          { customer_id: userId },
          { appointments: { technician_user_id: userId } },
          ...(providerIds.length ? [{ provider_id: { in: providerIds } }] : []),
        ],
      },
      include: {
        appointments: true,
        repair_order_items: true,
        repair_change_requests: { include: { repair_change_items: true }, orderBy: { created_at: 'desc' } },
        payments: true,
        service_reviews: { select: { id: true, rating: true, comment: true } },
      },
      orderBy: { created_at: 'desc' },
    });
    return rows.map(o => this.serializeRepairOrder(o));
  }

  async detailRepairOrder(userId: string, orderId: string) {
    const order = await this.loadAuthorizedOrder(this.db, userId, orderId, 'any');
    return this.serializeRepairOrder(order);
  }

  async repairOrderTimeline(userId: string, orderId: string) {
    await this.loadAuthorizedOrder(this.db, userId, orderId, 'any');
    const logs = await this.db.$queryRaw<{ id: string; action: string; before_values: unknown; after_values: unknown; created_at: Date }[]>`
      SELECT id, action, before_values, after_values, created_at
      FROM audit_logs
      WHERE entity = 'repair_orders' AND (after_values->>'id' = ${orderId} OR before_values->>'id' = ${orderId})
      ORDER BY created_at ASC`;
    return logs.map(l => ({
      id: l.id, action: l.action, before: l.before_values, after: l.after_values, createdAt: l.created_at,
    }));
  }

  private async beginAppointment(tx: Tx, orderId: string, appointmentId: string) {
    const bundle = await tx.orders.findFirst({ where: { repair_order_id: orderId } });
    if (bundle) {
      await lockSubject(tx, bundle.checkout_group_id);
      const current = await tx.orders.findUniqueOrThrow({ where: { id: bundle.id } });
      if (!['confirmed', 'processing', 'shipping', 'delivered', 'completed'].includes(current.status)) {
        throw new ConflictException('Cần xác nhận linh kiện trước khi tiếp nhận gói lắp đặt');
      }
    }
    const started = await tx.appointments.updateMany({
      where: { id: appointmentId, status: 'scheduled' }, data: { status: 'in_progress' },
    });
    if (!started.count) throw new ConflictException('Lịch đã được xử lý');
  }

  async startInspection(userId: string, orderId: string) {
    return withActor(this.db, userId, async tx => {
      const order = await this.loadAuthorizedOrder(tx, userId, orderId, 'worker');
      if (order.status !== 'scheduled') throw new ConflictException('Đơn sửa chữa không ở trạng thái chờ kiểm tra');
      await this.beginAppointment(tx, orderId, order.appointment_id);
      await tx.repair_orders.update({ where: { id: orderId }, data: { status: 'inspecting' } });
      // Reception can be earlier than the appointment, so the customer always hears about it.
      await this.notifications.notify(order.customer_id, 'device_received',
        `Cửa hàng đã nhận máy và bắt đầu kiểm tra (lịch hẹn ${vietnamTime(order.appointments.start_at)}). Nếu bạn chưa giao máy, hãy báo cửa hàng.`,
        orderId, tx);
      return { id: orderId, status: 'inspecting' };
    });
  }

  async submitInspection(userId: string, orderId: string, dto: InspectRepairOrderDto) {
    return withActor(this.db, userId, async tx => {
      const order = await this.loadAuthorizedOrder(tx, userId, orderId, 'worker');
      if (!['scheduled', 'inspecting'].includes(order.status)) {
        throw new ConflictException('Chỉ có thể ghi kết quả kiểm tra khi đang tiếp nhận/kiểm tra');
      }
      if (order.status === 'scheduled') {
        await this.beginAppointment(tx, orderId, order.appointment_id);
      }
      let officialQuoteId: string | null = null;
      if (dto.officialQuote) {
        const expiresAt = new Date(dto.officialQuote.expiresAt);
        if (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date()) {
          throw new BadRequestException('Thời hạn báo giá chính thức phải ở tương lai');
        }
        await tx.quotations.updateMany({
          where: { request_id: order.request_id, provider_id: order.provider_id, status: 'sent' }, data: { status: 'expired' },
        });
        const last = await tx.quotations.findFirst({
          where: { request_id: order.request_id, provider_id: order.provider_id },
          orderBy: { version: 'desc' }, select: { version: true },
        });
        const draft = await tx.quotations.create({
          data: {
            request_id: order.request_id, provider_id: order.provider_id,
            version: (last?.version ?? 0) + 1, kind: 'official', status: 'draft',
            terms: dto.officialQuote.terms.trim(), warranty_terms: dto.officialQuote.warrantyTerms.trim(),
            duration_minutes: dto.officialQuote.durationMinutes, expires_at: expiresAt,
          },
        });
        await tx.quotation_items.createMany({
          data: dto.officialQuote.items.map(i => ({
            quotation_id: draft.id, kind: i.kind, description: i.description.trim(),
            product_id: i.productId ?? null, unit_price: BigInt(i.unitPrice), quantity: i.quantity,
          })),
        });
        await tx.quotations.update({ where: { id: draft.id }, data: { status: 'sent' } });
        officialQuoteId = draft.id;
      }
      await tx.repair_orders.update({
        where: { id: orderId },
        data: { inspection_result: dto.inspectionResult.trim(), status: 'awaiting_approval' },
      });
      await this.notifications.notify(
        order.customer_id, 'inspection_completed',
        'Kỹ thuật viên đã hoàn tất kiểm tra và gửi kết quả/báo giá chính thức chờ bạn xác nhận.',
        orderId, tx,
      );
      return { id: orderId, status: 'awaiting_approval', officialQuotationId: officialQuoteId };
    }).catch(e => mapDbError(e, 'Không thể ghi kết quả kiểm tra'));
  }

  // Ends a visit without acceptance: free the technician and leave only a payable total, if any.
  private async closeVisit(tx: Tx, orderId: string, appointmentId: string) {
    const items = await tx.repair_order_items.findMany({ where: { repair_order_id: orderId } });
    const total = items.reduce((s, i) => s + i.unit_price * BigInt(i.quantity), 0n);
    const status = total > 0n ? 'awaiting_settlement' : 'cancelled';
    await tx.appointments.update({
      where: { id: appointmentId }, data: { status: total > 0n ? 'completed' : 'cancelled' },
    });
    await tx.repair_orders.update({ where: { id: orderId }, data: { status } });
    let paymentId: string | null = null;
    if (total > 0n) {
      const payment = await tx.payments.create({
        data: { repair_order_id: orderId, method: 'cash', amount: total, status: 'unpaid' },
      });
      paymentId = payment.id;
    }
    return { status, total: asMoney(total) ?? 0, paymentId };
  }

  // Quoted lines are kept at zero price as a record. Purchased parts and approved changes stay untouched.
  private async voidQuotedItems(tx: Tx, orderId: string, note: string) {
    await tx.$executeRaw`
      UPDATE repair_order_items SET unit_price=0, description=description || ${note}
      WHERE repair_order_id=${orderId}::uuid AND purchased_item_id IS NULL
        AND change_request_id IS NULL AND unit_price > 0`;
  }

  private async copyQuoteItems(tx: Tx, orderId: string, quotationId: string, kind?: string) {
    const items = await tx.quotation_items.findMany({ where: { quotation_id: quotationId, kind } });
    if (!items.length) return;
    await tx.repair_order_items.createMany({
      data: items.map(i => ({
        repair_order_id: orderId, description: i.description,
        product_id: i.product_id, unit_price: i.unit_price, quantity: i.quantity,
      })),
    });
  }

  async approveOfficial(customerId: string, orderId: string, dto: ApproveOfficialDto) {
    return withActor(this.db, customerId, async tx => {
      await lockSubject(tx, null, orderId);
      const order = await this.loadAuthorizedOrder(tx, customerId, orderId, 'customer');
      if (order.status !== 'awaiting_approval') {
        throw new ConflictException('Đơn không ở trạng thái chờ duyệt báo giá chính thức');
      }
      const bookedQuoteId = order.appointments.quotation_id;
      if (!dto.approved) {
        // Work approved in an earlier round stays payable. Otherwise only the published fee is due (BR-026).
        if (!order.official_quotation_id) {
          await this.voidQuotedItems(tx, orderId, ' (khách không duyệt)');
          await this.copyQuoteItems(tx, orderId, bookedQuoteId, 'fee');
        }
        await this.notifications.notifyShop(order.provider_id, 'quote_declined',
          `Khách không sửa tiếp đơn ${code(orderId)}. Hãy trả máy và thu phí đã báo (nếu có).`, orderId, tx,
          { technicianId: order.appointments.technician_user_id });
        return { id: orderId, ...await this.closeVisit(tx, orderId, order.appointment_id) };
      }
      const official = await tx.quotations.findFirst({
        where: { request_id: order.request_id, provider_id: order.provider_id, kind: 'official', status: 'sent' },
        orderBy: { version: 'desc' },
      });
      const chosenQuoteId = official?.id ?? order.official_quotation_id ?? bookedQuoteId;
      if (dto.quotationId && dto.quotationId !== chosenQuoteId) {
        throw new ConflictException('Báo giá đã chọn không còn hiệu lực. Vui lòng xem báo giá mới nhất.');
      }
      if (official) {
        const prevAccepted = await tx.quotations.findFirst({
          where: { request_id: order.request_id, status: 'accepted' },
        });
        if (prevAccepted) {
          await tx.quotations.update({ where: { id: prevAccepted.id }, data: { status: 'superseded' } });
        }
        await tx.quotations.update({ where: { id: official.id }, data: { status: 'accepted' } });
        await this.voidQuotedItems(tx, orderId, ' (thay bằng báo giá chính thức)');
        await this.copyQuoteItems(tx, orderId, official.id);
      } else if (!order.repair_order_items.length) {
        // Bundles and re-inspections already carry the agreed lines. Copying again would charge twice.
        await this.copyQuoteItems(tx, orderId, chosenQuoteId);
      }
      await tx.repair_orders.update({
        where: { id: orderId },
        data: { official_quotation_id: chosenQuoteId, status: 'repairing' },
      });
      await this.notifications.notifyShop(order.provider_id, 'quote_approved',
        `Khách đã duyệt giá đơn ${code(orderId)}. Bắt đầu sửa được.`, orderId, tx,
        { technicianId: order.appointments.technician_user_id });
      return { id: orderId, status: 'repairing', officialQuotationId: chosenQuoteId };
    }).catch(e => mapDbError(e, 'Không thể duyệt báo giá chính thức'));
  }

  async createChangeRequest(userId: string, orderId: string, dto: CreateChangeRequestDto) {
    return withActor(this.db, userId, async tx => {
      const order = await this.loadAuthorizedOrder(tx, userId, orderId, 'worker');
      if (order.status !== 'repairing') throw new ConflictException('Chỉ tạo yêu cầu phát sinh khi đang sửa chữa');
      const cr = await tx.repair_change_requests.create({
        data: { repair_order_id: orderId, reason: dto.reason.trim(), status: 'pending' },
      });
      await tx.repair_change_items.createMany({
        data: dto.items.map(i => ({
          change_request_id: cr.id, description: i.description.trim(),
          product_id: i.productId ?? null, unit_price: BigInt(i.unitPrice), quantity: i.quantity,
        })),
      });
      await tx.repair_orders.update({ where: { id: orderId }, data: { status: 'awaiting_additional_approval' } });
      await this.notifications.notify(
        order.customer_id, 'change_request_created',
        `Đơn sửa chữa có yêu cầu phát sinh chờ bạn duyệt: ${dto.reason.trim()}`,
        cr.id, tx,
      );
      return { id: cr.id, repairOrderId: orderId, status: cr.status };
    });
  }

  async decideChangeRequest(customerId: string, changeRequestId: string, dto: DecideChangeRequestDto) {
    return withActor(this.db, customerId, async tx => {
      await tx.$queryRaw`SELECT o.id FROM repair_orders o JOIN repair_change_requests c ON c.repair_order_id=o.id
        WHERE c.id=${changeRequestId}::uuid FOR UPDATE OF o`;
      const cr = await tx.repair_change_requests.findUnique({
        where: { id: changeRequestId },
        include: { repair_orders: { include: { appointments: { select: { technician_user_id: true } } } }, repair_change_items: true },
      });
      if (!cr || cr.repair_orders.customer_id !== customerId) {
        throw new NotFoundException('Không tìm thấy yêu cầu phát sinh');
      }
      if (cr.status !== 'pending') throw new ConflictException('Yêu cầu phát sinh đã được xử lý');
      const now = new Date();
      const nextCrStatus = dto.approved ? 'approved' : 'rejected';
      await tx.repair_change_requests.update({
        where: { id: changeRequestId },
        data: { status: nextCrStatus, decided_at: now },
      });
      if (dto.approved) {
        await tx.repair_order_items.createMany({
          data: cr.repair_change_items.map(i => ({
            repair_order_id: cr.repair_order_id,
            change_request_id: cr.id,
            description: i.description,
            product_id: i.product_id,
            unit_price: i.unit_price,
            quantity: i.quantity,
          })),
        });
      }
      await this.notifications.notifyShop(cr.repair_orders.provider_id, 'change_decided',
        `Đơn ${code(cr.repair_order_id)}: khách ${dto.approved ? 'đã duyệt phần phát sinh'
          : dto.stopRepair ? 'không duyệt phát sinh và dừng sửa' : 'không duyệt phát sinh, sửa tiếp theo giá cũ'}.`,
        cr.repair_order_id, tx, { technicianId: cr.repair_orders.appointments.technician_user_id });
      if (!dto.approved && dto.stopRepair) {
        const closed = await this.closeVisit(tx, cr.repair_order_id, cr.repair_orders.appointment_id);
        return { id: cr.id, status: nextCrStatus, repairOrderStatus: closed.status, total: closed.total, paymentId: closed.paymentId };
      }
      const nextOrderStatus = 'repairing';
      await tx.repair_orders.update({ where: { id: cr.repair_order_id }, data: { status: nextOrderStatus } });
      return { id: cr.id, status: nextCrStatus, repairOrderStatus: nextOrderStatus };
    }).catch(e => mapDbError(e, 'Không thể xử lý yêu cầu phát sinh'));
  }

  async startTesting(userId: string, orderId: string) {
    return withActor(this.db, userId, async tx => {
      const order = await this.loadAuthorizedOrder(tx, userId, orderId, 'worker');
      if (order.status !== 'repairing') throw new ConflictException('Chỉ chuyển kiểm thử khi đang sửa chữa');
      await tx.repair_orders.update({ where: { id: orderId }, data: { status: 'testing' } });
      return { id: orderId, status: 'testing' };
    });
  }

  async submitTestResult(userId: string, orderId: string, dto: SubmitTestResultDto) {
    return withActor(this.db, userId, async tx => {
      const order = await this.loadAuthorizedOrder(tx, userId, orderId, 'worker');
      if (!['repairing', 'testing'].includes(order.status)) {
        throw new ConflictException('Đơn không ở trạng thái kiểm thử');
      }
      await tx.repair_orders.update({
        where: { id: orderId },
        data: { test_result: dto.testResult.trim(), status: 'awaiting_acceptance' },
      });
      await this.notifications.notify(
        order.customer_id, 'ready_for_acceptance',
        'Thiết bị đã sửa chữa và kiểm thử xong, mời bạn nghiệm thu.',
        orderId, tx,
      );
      return { id: orderId, status: 'awaiting_acceptance' };
    });
  }

  async completeByCustomer(customerId: string, orderId: string, dto: CompleteRepairDto) {
    if (!dto.accepted && !dto.reason?.trim()) throw new BadRequestException('Hãy ghi máy còn lỗi gì để cửa hàng xử lý');
    return withActor(this.db, customerId, async tx => {
      const bundle = await tx.orders.findFirst({ where: { repair_order_id: orderId, customer_id: customerId } });
      if (bundle) await lockSubject(tx, bundle.checkout_group_id);
      await lockSubject(tx, null, orderId);
      const order = await this.loadAuthorizedOrder(tx, customerId, orderId, 'customer');
      if (order.status !== 'awaiting_acceptance') {
        throw new ConflictException('Đơn không ở trạng thái chờ nghiệm thu');
      }
      const crew = { technicianId: order.appointments.technician_user_id };
      if (!dto.accepted) {
        await tx.repair_orders.update({ where: { id: orderId }, data: { status: 'repairing' } });
        await this.notifications.notifyShop(order.provider_id, 'repair_rework',
          `Khách chưa nghiệm thu đơn ${code(orderId)}: ${dto.reason!.trim()}`, orderId, tx, crew);
        return { id: orderId, status: 'repairing' };
      }
      const now = new Date();
      const total = order.repair_order_items.reduce((s, i) => s + i.unit_price * BigInt(i.quantity), 0n);
      await tx.appointments.update({ where: { id: order.appointment_id }, data: { status: 'completed' } });
      const existingPaid = order.payments.find(p => p.status === 'paid');
      const finalStatus = total === 0n || existingPaid ? 'completed' : 'awaiting_settlement';
      await tx.repair_orders.update({
        where: { id: orderId },
        data: { accepted_at: now, status: finalStatus },
      });
      let paymentId = existingPaid?.id ?? null;
      if (total > 0n && !existingPaid) {
        const payment = await tx.payments.create({
          data: { repair_order_id: orderId, method: 'cash', amount: total, status: 'unpaid' },
        });
        paymentId = payment.id;
      }
      if (finalStatus === 'completed') await issueRepairWarranty(tx, orderId, customerId);
      // The part was fitted at the shop, so accepting the work is also receiving the part (BR-051).
      const part = bundle && await tx.orders.findUniqueOrThrow({ where: { id: bundle.id } });
      if (part && ['confirmed', 'processing', 'shipping', 'delivered'].includes(part.status)) {
        await tx.orders.update({ where: { id: part.id }, data: { status: 'completed' } });
        await issueOrderWarranties(tx, part.id, customerId);
      }
      await this.notifications.notifyShop(order.provider_id, 'repair_accepted',
        `Khách đã nghiệm thu đơn ${code(orderId)}.${finalStatus === 'awaiting_settlement' ? ` Cần thu ${(asMoney(total) ?? 0).toLocaleString('vi-VN')} đ.` : ''}`,
        orderId, tx, crew);
      return { id: orderId, status: finalStatus, total: asMoney(total) ?? 0, paymentId };
    }).catch(e => mapDbError(e, 'Không thể nghiệm thu đơn sửa chữa'));
  }

  // UC-06: Atomic bundle purchase + installation with same verified provider.
  async bundlePurchaseAndInstall(
    customerId: string, key: string, dto: BundlePurchaseInstallDto, paymentMethod: 'cod' | 'vnpay_sandbox' = 'cod',
  ) {
    if (!key || !/^[a-zA-Z0-9_-]{1,128}$/.test(key)) throw new BadRequestException('Thiếu hoặc sai Idempotency-Key');
    const startAt = new Date(dto.startAt);
    const endAt = new Date(dto.endAt);
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime()) || endAt <= startAt) {
      throw new BadRequestException('Khung giờ hẹn không hợp lệ');
    }
    // COD keeps the original hash so keys issued before online payment still replay.
    const reqHash = digest([dto.productId, dto.deviceModelId, dto.quantity, dto.technicianId, startAt.toISOString(),
      endAt.toISOString(), ...(paymentMethod === 'cod' ? [] : [paymentMethod])]);
    const identity = { user_id: customerId, operation: 'bundle', request_key: key };

    const result = await withActor(this.db, customerId, async tx => {
      const prior = await tx.idempotency_keys.findUnique({ where: { user_id_operation_request_key: identity } });
      if (prior) {
        if (prior.request_hash !== reqHash || !prior.resource_id) {
          throw new ConflictException('Idempotency-Key đã được dùng cho gói khác');
        }
        const existing = await tx.orders.findFirstOrThrow({
          where: { repair_order_id: prior.resource_id },
          include: { order_items: true, repair_orders: { include: { repair_order_items: true } } },
        });
        const parts = existing.order_items.reduce((s, i) => s + i.unit_price * BigInt(i.quantity), 0n);
        const work = existing.repair_orders!.repair_order_items.reduce((s, i) => s + i.unit_price * BigInt(i.quantity), 0n);
        return {
          checkoutId: existing.checkout_group_id, orderId: existing.id, repairOrderId: prior.resource_id,
          appointmentId: existing.repair_orders!.appointment_id, partTotal: asMoney(parts) ?? 0,
          grandTotal: asMoney(parts + work)!, replay: true as const,
        };
      }
      // 1. Lock product inventory and verify live catalog + verified compatibility + dual seller/service provider.
      await tx.$queryRaw`SELECT product_id FROM inventories WHERE product_id = ${dto.productId}::uuid FOR UPDATE`;
      const product = await tx.products.findUnique({
        where: { id: dto.productId },
        include: {
          categories: true,
          inventories: true,
          seller_profiles: { include: { providers: { include: { service_profiles: true } } } },
        },
      });
      if (!product || product.status !== 'published' || product.price === null) {
        throw new ConflictException('Linh kiện chưa mở bán hoặc chưa có giá');
      }
      if (product.price !== BigInt(dto.seenPrice)) {
        throw new ConflictException('Giá linh kiện vừa thay đổi, vui lòng kiểm tra lại');
      }
      const provider = product.seller_profiles.providers;
      if (provider.status !== 'verified' || !provider.service_profiles) {
        throw new ConflictException('Cửa hàng không hỗ trợ đồng thời bán linh kiện và lắp đặt');
      }
      await assertNotOwnShop(tx, [provider.id], customerId);
      assertBookableSlot(startAt, endAt, undefined, new Date(), shopHours(provider.service_profiles.opening_hours));
      const compat = await tx.product_compatibility.findUnique({
        where: { product_id_device_model_id: { product_id: dto.productId, device_model_id: dto.deviceModelId } },
      });
      if (!compat || compat.status !== 'verified') {
        throw new ConflictException('Linh kiện chưa được xác minh tương thích với model thiết bị');
      }
      const tech = await tx.technicians.findFirst({
        where: { id: dto.technicianId, provider_id: provider.id, active: true },
      });
      if (!tech) throw new BadRequestException('Kỹ thuật viên không thuộc cùng cửa hàng bán linh kiện');

      const modelInfo = await tx.device_models.findUniqueOrThrow({
        where: { id: dto.deviceModelId }, include: { brands: true, device_types: true },
      });
      await tx.$queryRaw`SELECT id FROM service_prices WHERE provider_id=${provider.id}::uuid
        AND category_id=${product.category_id}::uuid ORDER BY id FOR SHARE`;
      const category = product.categories.code;
      const rates = await serviceRates(tx, {
        providerId: provider.id, categories: [category], device: modelInfo.device_types.code,
      });
      const rate = rates[category]?.[0];
      if (!rate) throw new ConflictException('Chưa có bảng công đã duyệt cho thiết bị này. Vui lòng yêu cầu báo giá.');
      if ((dto.laborFee !== undefined && dto.laborFee !== rate.min) || (dto.inspectionFee ?? 0) !== rate.fee) {
        throw new ConflictException('Công lắp đặt hoặc phí kiểm tra đã thay đổi. Vui lòng xem lại gói dịch vụ.');
      }
      const laborAmount = BigInt(rate.min);
      const inspectionAmount = BigInt(rate.fee);

      // 2. Create repair request + accepted labor quote + appointment (fails atomically if slot overlaps!) + repair order.
      const repairReq = await tx.repair_requests.create({
        data: {
          customer_id: customerId, device_model_id: dto.deviceModelId,
          device_description: `${modelInfo.brands.name} ${modelInfo.model}`,
          symptoms: dto.symptoms?.trim() || `Lắp đặt linh kiện ${product.name}`,
          city: dto.city.trim(), status: 'scheduled',
        },
      });
      await tx.request_recipients.create({
        data: { request_id: repairReq.id, provider_id: provider.id, status: 'quoted' },
      });
      const quoteExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const hours = shopHours(provider.service_profiles.opening_hours);
      // Nothing for the shop to confirm until an online payment arrives.
      const holdExpires = paymentMethod === 'cod' ? holdUntil(new Date(), hours) : quoteExpires;
      const quote = await tx.quotations.create({
        data: {
          request_id: repairReq.id, provider_id: provider.id, version: 1, kind: 'preliminary',
          status: 'draft', terms: 'Gói mua linh kiện kèm lắp đặt tại cửa hàng. Kiểm tra trực tiếp trước khi thay.',
          warranty_terms: `Bảo hành linh kiện ${product.warranty_months} tháng; bảo hành lắp đặt 3 tháng.`,
          duration_minutes: Math.max(15, Math.round((endAt.getTime() - startAt.getTime()) / 60000)),
          expires_at: quoteExpires,
        },
      });
      await tx.quotation_items.create({
        data: {
          quotation_id: quote.id, kind: 'labor',
          description: `Công lắp đặt ${product.name} (linh kiện tính riêng ở đơn hàng)`,
          unit_price: laborAmount, quantity: 1,
        },
      });
      if (inspectionAmount > 0n) {
        await tx.quotation_items.create({ data: {
          quotation_id: quote.id, kind: 'fee', description: 'Phí kiểm tra thiết bị', quantity: 1, unit_price: inspectionAmount,
        } });
      }
      await tx.quotations.update({ where: { id: quote.id }, data: { status: 'accepted' } });

      const appt = await tx.appointments.create({
        data: {
          quotation_id: quote.id, request_id: repairReq.id, provider_id: provider.id,
          technician_id: tech.id, technician_user_id: tech.user_id,
          start_at: startAt, end_at: endAt, status: 'scheduled',
        },
      });
      const repairOrder = await tx.repair_orders.create({
        data: {
          appointment_id: appt.id, request_id: repairReq.id,
          provider_id: provider.id, customer_id: customerId, status: 'scheduled',
        },
      });

      // 3. Create linked commerce order + stock reservation (fails atomically if stock insufficient!).
      const group = await tx.checkout_groups.create({
        data: {
          customer_id: customerId,
          shipping_address: { recipient: dto.recipient.trim(), phone: dto.phone, address: dto.address.trim() },
        },
      });
      const order = await tx.orders.create({
        data: {
          checkout_group_id: group.id, customer_id: customerId,
          provider_id: provider.id, repair_order_id: repairOrder.id,
        },
      });
      const [orderItem] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO order_items(order_id, provider_id, product_id, quantity, unit_price)
        VALUES (${order.id}::uuid, ${provider.id}::uuid, ${product.id}::uuid, ${dto.quantity}, ${product.price})
        RETURNING id`;
      await tx.stock_reservations.create({
        data: {
          order_item_id: orderItem.id, product_id: product.id, quantity: dto.quantity,
          expires_at: holdExpires,
        },
      });
      const partTotal = product.price * BigInt(dto.quantity);
      await tx.payments.create({
        data: {
          checkout_group_id: group.id, method: paymentMethod, amount: partTotal,
          status: paymentMethod === 'vnpay_sandbox' ? 'pending' : 'unpaid',
        },
      });

      // 4. Link purchased item to repair_order_items with unit_price = 0 (never double-charged!).
      await tx.repair_order_items.createMany({
        data: [
          {
            repair_order_id: repairOrder.id, product_id: product.id,
            purchased_item_id: orderItem.id, description: `Linh kiện đã đặt mua: ${product.name}`,
            quantity: dto.quantity, unit_price: 0n,
          },
          {
            repair_order_id: repairOrder.id, description: `Công lắp đặt ${product.name}`,
            quantity: 1, unit_price: laborAmount,
          },
          ...(inspectionAmount > 0n ? [{
            repair_order_id: repairOrder.id, description: 'Phí kiểm tra thiết bị', quantity: 1, unit_price: inspectionAmount,
          }] : []),
        ],
      });

      await tx.idempotency_keys.create({
        data: { ...identity, request_hash: reqHash, resource_id: repairOrder.id, response_status: 201 },
      });
      await this.notifications.notifyShop(provider.id, 'order_new',
        `Khách mua ${product.name} kèm lắp đặt lúc ${vietnamTime(startAt)}. Hãy xác nhận đơn trước ${vietnamTime(holdExpires)}.`,
        order.id, tx, { technicianId: tech.user_id });
      if (paymentMethod === 'cod') await this.notifications.notifyClosed(customerId, provider.name, order.id, hours, holdExpires, tx);
      return {
        checkoutId: group.id, orderId: order.id, repairOrderId: repairOrder.id,
        appointmentId: appt.id, partTotal: asMoney(partTotal) ?? 0,
        laborTotal: rate.min, inspectionFee: rate.fee, servicePriceId: rate.servicePriceId,
        grandTotal: asMoney(partTotal + laborAmount + inspectionAmount)!,
        replay: false as const,
      };
    }).catch(e => mapDbError(e, 'Không thể tạo gói mua linh kiện kèm lắp đặt (hết hàng hoặc trùng lịch)'));

    if (!result.replay) this.gateway.inventoryChanged();
    return result;
  }
}
