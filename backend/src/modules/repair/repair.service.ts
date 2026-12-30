import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.module';
import { asMoney, assertNotOwnShop, assertProviderMember, mapDbError, Tx, withActor } from '../../middleware/transaction.helper';
import { Line, linesOf, linesTotal, toLines } from '../../middleware/lines';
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
  InspectRepairOrderDto, ReceiveDeviceDto, RespondRecipientDto, SubmitTestResultDto,
} from './repair.dto';

import { planOnSite } from './on-site';
import { freeInspection, freeTechnician, INSPECTION_MINUTES, LATE_MINUTES, lockCounter, markMissed, nextVersion } from './visit';

export const cleanSerial = (text?: string) => text?.toUpperCase().replace(/\s+/g, '') || null;
/** The service code and phone number a web booking adds around the customer's words. The slip prints the phone on its own line. */
const BOOKING_MARKS = /^\[[A-Z_]+\]\s*|\s*[—·]\s*SĐT: [\d+]+$/g;
const code = (id: string) => '#' + id.slice(0, 8).toUpperCase();

// Extra work found during a repair is a quote of kind 'change'. The API keeps its own words for the answer.
const CHANGE_STATUS: Record<string, string> = { sent: 'pending', accepted: 'approved', rejected: 'rejected' };

const requestDetails = {
  users: { select: { full_name: true, phone: true } },
  quotations: { where: { kind: { not: 'change' } }, orderBy: { version: 'desc' } },
} satisfies Prisma.repair_requestsInclude;
const orderDetails = {
  changes: { orderBy: { created_at: 'desc' } },
  payments: true,
  reviews: { select: { id: true, rating: true, comment: true } },
} satisfies Prisma.repair_ordersInclude;
type RequestRow = Prisma.repair_requestsGetPayload<{ include: typeof requestDetails }>;
type OrderRow = Prisma.repair_ordersGetPayload<{ include: typeof orderDetails }>;
type QuoteRow = RequestRow['quotations'][number];

/** How one shop answered a request it was sent. */
function answerOf(r: { received_ids: string[]; declined_ids: string[]; quotations: { provider_id: string }[] }, shop: string) {
  return r.declined_ids.includes(shop) ? 'declined' : r.quotations.some(q => q.provider_id === shop) ? 'quoted'
    : r.received_ids.includes(shop) ? 'received' : 'sent';
}

const quoteLines = (items: { kind: string; description: string; productId?: string | null; unitPrice: number; quantity: number }[]) =>
  toLines(items.map(i => ({
    kind: i.kind, description: i.description.trim(), product_id: i.productId ?? null, unit_price: i.unitPrice, quantity: i.quantity,
  })));

/** Quoted lines are kept at zero price as a record. Purchased parts and approved changes stay untouched. */
const voidQuoted = (lines: Line[], note: string) => lines.map(l => l.purchased_item_id || l.change_id || !l.unit_price ? l
  : { ...l, unit_price: 0, description: l.description + note });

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
  // No approved quote means nothing was repaired, so there is nothing to cover.
  const order = await tx.repair_orders.findUniqueOrThrow({
    where: { id: repairOrderId },
    include: { repair_requests: { select: { serial_number: true } } },
  });
  if (!order.accepted_at && !order.official_quotation_id) return;
  const quote = await tx.quotations.findUniqueOrThrow({
    where: { id: order.official_quotation_id ?? order.quotation_id }, select: { warranty_terms: true },
  });
  const period = warrantyPeriod(quote.warranty_terms, linesOf(order.items).some(i => i.purchased_item_id));
  if (!period) return;
  const now = new Date();
  const ends = new Date(now);
  if (period.unit === 'day') ends.setDate(ends.getDate() + period.count);
  else ends.setMonth(ends.getMonth() + period.count);
  const warranty = await tx.warranties.create({
    data: {
      customer_id: customerId,
      repair_order_id: repairOrderId,
      terms: `Bảo hành sửa chữa đơn ${code(repairOrderId)} trong ${period.count} ${period.unit === 'day' ? 'ngày' : 'tháng'}. Theo báo giá: ${quote.warranty_terms}`,
      serial_number: order.repair_requests.serial_number,
      starts_at: now,
      ends_at: ends,
    },
  });
  await tx.notifications.create({ data: {
    user_id: customerId, kind: 'warranty_issued', resource_id: warranty.id,
    body: `Đã cấp phiếu bảo hành sửa chữa BH-${warranty.id.slice(0, 8).toUpperCase()}, hết hạn ngày ${ends.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}. Bạn có thể tra cứu bằng số điện thoại${order.repair_requests.serial_number ? ' hoặc số sê-ri' : ''}.`,
  } });
}

@Injectable()
export class RepairService {
  constructor(
    private readonly db: PrismaService,
    private readonly gateway: InventoryGateway,
    private readonly notifications: NotificationsService,
  ) {}

  async createRequest(customerId: string, dto: CreateRepairRequestDto) {
    const onSite = dto.serviceMode === 'on_site';
    if (onSite && !dto.visitAddress?.trim()) throw new BadRequestException('Hãy nhập địa chỉ để kỹ thuật viên tới');
    // A home visit is confirmed by the shop first, so only the device can be booked in directly (BR-086).
    if (onSite && dto.visitAt) throw new BadRequestException('Sửa tận nơi cần cửa hàng xác nhận trước khi hẹn giờ');
    if (dto.visitAt && dto.providerIds?.length !== 1) throw new BadRequestException('Hãy chọn một cửa hàng để hẹn giờ');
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
          where: { id: { in: dto.providerIds }, status: 'verified', is_service: true },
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
            status: 'verified', is_service: true,
            provider_members: { none: { user_id: customerId, active: true } },
          },
          select: { id: true, city: true }, orderBy: { id: 'asc' },
        })).filter(p => wanted && cityKey(p.city).includes(wanted)).slice(0, 10);
        targetProviderIds = matched.map(m => m.id);
      }

      const plan = onSite ? planOnSite(dto.city, await tx.providers.findMany({
        where: { id: { in: targetProviderIds } }, select: { id: true, latitude: true, longitude: true }, orderBy: { id: 'asc' },
      }), dto.position) : undefined;
      if (plan) targetProviderIds = plan.ids;

      // The warranty is looked up by this phone after the repair (BR-077). A number already saved is kept.
      if (dto.contactPhone) {
        await tx.users.updateMany({ where: { id: customerId, OR: [{ phone: null }, { phone: '' }] }, data: { phone: dto.contactPhone } });
      }
      const req = await tx.repair_requests.create({
        data: {
          customer_id: customerId,
          device_model_id: dto.deviceModelId ?? null,
          device_description: dto.deviceDescription.trim(),
          symptoms: dto.symptoms.trim(),
          city: dto.city.trim(),
          analysis_id: dto.analysisId ?? null,
          customer_group: dto.customerGroup ?? null,
          service_mode: onSite ? 'on_site' : 'at_store',
          visit_address: onSite ? dto.visitAddress!.trim() : null,
          distance_km: plan?.distanceKm ?? null,
          needs_consult: plan?.needsConsult ?? false,
          serial_number: cleanSerial(dto.serialNumber),
          status: 'requested', recipient_ids: targetProviderIds,
        },
      });
      const visit = dto.visitAt ? await this.bookVisit(tx, req, targetProviderIds[0], new Date(dto.visitAt)) : null;
      if (targetProviderIds.length && !visit) {
        for (const providerId of targetProviderIds) {
          await this.notifications.notifyShop(providerId, 'repair_requested',
            `Yêu cầu sửa ${onSite ? 'tận nơi' : 'chữa'} mới: ${req.device_description} tại ${req.city}. ${req.needs_consult
              ? 'Địa chỉ ngoài phạm vi hoặc chưa đo được khoảng cách, hãy liên hệ khách để tư vấn.' : 'Hãy gửi báo giá cho khách.'}`, req.id, tx);
        }
      }
      return {
        id: req.id, customerId: req.customer_id, deviceModelId: req.device_model_id,
        deviceDescription: req.device_description, symptoms: req.symptoms, city: req.city,
        analysisId: req.analysis_id, status: visit ? 'scheduled' : req.status, visit, recipientCount: targetProviderIds.length,
        createdAt: req.created_at, serviceMode: req.service_mode, distanceKm: req.distance_km, needsConsult: req.needs_consult,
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
        ? { OR: [{ customer_id: userId }, { recipient_ids: { hasSome: providerIds } }] }
        : { customer_id: userId },
      include: requestDetails,
      orderBy: { created_at: 'desc' },
    });
    const names = await this.shopNames(rows);
    return rows.map(r => this.serializeRequest(r, names, userId, providerIds));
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
          ...(providerIds.length ? [{ recipient_ids: { hasSome: providerIds } }] : []),
        ],
      },
      include: requestDetails,
    });
    if (!r) throw new NotFoundException('Không tìm thấy yêu cầu sửa chữa');
    return this.serializeRequest(r, await this.shopNames([r]), userId, providerIds);
  }

  private async shopNames(requests: { recipient_ids: string[] }[]) {
    const shops = await this.db.providers.findMany({
      where: { id: { in: [...new Set(requests.flatMap(r => r.recipient_ids))] } }, select: { id: true, name: true },
    });
    return new Map(shops.map(s => [s.id, s.name]));
  }

  // The customer compares every quote. A shop sees only its own answer and quotes (BR-022).
  private serializeRequest(r: RequestRow, names: Map<string, string>, viewerId: string, providerIds: string[]) {
    const recipients = r.recipient_ids.filter(id => r.customer_id === viewerId || providerIds.includes(id));
    const quotations = recipients.flatMap(id => r.quotations.filter(q => q.provider_id === id));
    return {
      id: r.id, customerId: r.customer_id, deviceModelId: r.device_model_id,
      deviceDescription: r.device_description, symptoms: r.symptoms, city: r.city,
      analysisId: r.analysis_id, status: r.status, createdAt: r.created_at,
      origin: r.origin, customerGroup: r.customer_group, serviceMode: r.service_mode, distanceKm: r.distance_km,
      needsConsult: r.needs_consult, serialNumber: r.serial_number, intakeNote: r.intake_note, awaitingCallback: r.awaiting_callback,
      // A shop learns the street only after the customer has chosen it.
      visitAddress: r.customer_id === viewerId || quotations.some(q => q.status === 'accepted') ? r.visit_address : null,
      // Counter customers gave the shop their number in person. A home visit outside the range starts with a call.
      contact: r.users && r.customer_id !== viewerId && (r.origin === 'counter' || r.needs_consult) ? { name: r.users.full_name, phone: r.users.phone } : null,
      recipients: recipients.map(id => ({ providerId: id, providerName: names.get(id), status: answerOf(r, id) })),
      quotations: quotations.map(q => this.serializeQuotation(q)),
    };
  }

  private serializeQuotation(q: QuoteRow) {
    const items = linesOf(q.items).map(i => ({
      id: i.id, kind: i.kind, description: i.description, productId: i.product_id,
      unitPrice: i.unit_price, quantity: i.quantity, subtotal: i.unit_price * i.quantity,
    }));
    const total = asMoney(linesTotal(q.items)) ?? 0;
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

  /** The customer picks an hour to bring the device in. The price comes after the free inspection (BR-086). */
  private async bookVisit(tx: Tx, request: { id: string; customer_id: string; device_description: string }, providerId: string, startAt: Date) {
    const shop = await tx.providers.findUniqueOrThrow({ where: { id: providerId }, select: { name: true, address_line: true, city: true, opening_hours: true } });
    const endAt = new Date(startAt.getTime() + INSPECTION_MINUTES * 60_000);
    assertBookableSlot(startAt, endAt, INSPECTION_MINUTES, new Date(), shopHours(shop.opening_hours));
    await lockCounter(tx, providerId);
    // A second click must not take a second technician.
    if (await tx.repair_orders.count({ where: { customer_id: request.customer_id, provider_id: providerId, start_at: startAt, visit_status: 'scheduled' } })) {
      throw new ConflictException('Bạn đã có lịch ở cửa hàng này vào giờ đó. Xem lại trong mục Đơn hàng.');
    }
    const technician = await freeTechnician(tx, providerId, startAt, endAt);
    const quotationId = await freeInspection(tx, request.id, providerId, startAt,
      'Mang máy tới cửa hàng để kiểm tra miễn phí. Giá sửa báo sau khi kiểm tra, bạn đồng ý thì mới sửa.');
    const order = await tx.repair_orders.create({ data: {
      quotation_id: quotationId, request_id: request.id, provider_id: providerId, customer_id: request.customer_id,
      technician_id: technician.technician_id!, technician_user_id: technician.user_id, start_at: startAt, end_at: endAt,
    } });
    await tx.repair_requests.update({ where: { id: request.id }, data: { status: 'scheduled', received_ids: [providerId] } });
    const at = vietnamTime(startAt);
    await this.notifications.notify(request.customer_id, 'appointment_scheduled',
      `Đã giữ lịch mang máy tới ${shop.name} lúc ${at}. Mã hẹn ${code(order.id)}, đọc mã này ở quầy.`, order.id, tx);
    await this.notifications.notifyShop(providerId, 'technician_assigned',
      `Khách hẹn mang máy tới lúc ${at}: ${request.device_description}. Mã hẹn ${code(order.id)}.`, order.id, tx, { technicianId: technician.user_id });
    return { repairOrderId: order.id, code: code(order.id), startAt, endAt, shop: shop.name, address: `${shop.address_line}, ${shop.city}` };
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
      for (const shop of req.recipient_ids.filter(id => !req.declined_ids.includes(id))) {
        await this.notifications.notifyShop(shop, 'repair_request_cancelled',
          `Khách đã hủy yêu cầu sửa ${req.device_description}.`, requestId, tx);
      }
      return { id: requestId, status: 'cancelled' };
    });
  }

  async respondRecipient(userId: string, requestId: string, dto: RespondRecipientDto) {
    return withActor(this.db, userId, async tx => {
      const { providers: shop } = await assertProviderMember(tx, dto.providerId, userId, ['owner', 'manager']);
      await this.lockOpenRequest(tx, requestId, true);
      const found = await tx.repair_requests.findUnique({ where: { id: requestId }, include: { quotations: { select: { provider_id: true } } } });
      if (!found?.recipient_ids.includes(dto.providerId) || !['sent', 'received'].includes(answerOf(found, dto.providerId))) {
        throw new NotFoundException('Không tìm thấy yêu cầu đang chờ cửa hàng này trả lời');
      }
      const add = (list: string[]) => ({ set: [...new Set([...list, dto.providerId])] });
      const request = await tx.repair_requests.update({ where: { id: requestId }, data: dto.status === 'declined'
        ? { declined_ids: add(found.declined_ids) } : { received_ids: add(found.received_ids) } });
      if (dto.status === 'declined') {
        const waiting = request.declined_ids.length < request.recipient_ids.length;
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
      if (!await tx.repair_requests.count({ where: { id: requestId, recipient_ids: { has: dto.providerId } } })) {
        throw new NotFoundException('Đơn vị chưa được gửi yêu cầu sửa chữa này');
      }
      await this.lockOpenRequest(tx, requestId, true);
      const request = await tx.repair_requests.findUniqueOrThrow({ where: { id: requestId } });
      if (request.declined_ids.includes(dto.providerId)) throw new ConflictException('Cửa hàng đã từ chối yêu cầu này');
      const chosen = await tx.quotations.findFirst({
        where: { request_id: requestId, status: 'accepted', provider_id: { not: dto.providerId }, expires_at: { gt: new Date() } },
      });
      if (chosen) throw new ConflictException('Khách đã chọn báo giá của cửa hàng khác');
      // The new version replaces the one still waiting, so the customer cannot accept an outdated price (BR-046).
      await tx.quotations.updateMany({
        where: { request_id: requestId, provider_id: dto.providerId, status: 'sent' }, data: { status: 'expired' },
      });
      const version = await nextVersion(tx, requestId, dto.providerId);
      const sent = await tx.quotations.create({
        data: {
          request_id: requestId, provider_id: dto.providerId, version,
          kind: dto.kind ?? 'preliminary', status: 'sent', items: quoteLines(dto.items),
          terms: dto.terms.trim(), warranty_terms: dto.warrantyTerms.trim(),
          duration_minutes: dto.durationMinutes, expires_at: expiresAt,
        },
      });
      if (request.status === 'requested') {
        await tx.repair_requests.update({ where: { id: requestId }, data: { status: 'quoted' } });
      }
      await this.notifications.notify(
        request.customer_id,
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
        where: { id: quotationId, kind: { not: 'change' } }, include: { repair_requests: true },
      });
      if (!quote || quote.repair_requests.customer_id !== customerId) {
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
      });
      const others = await tx.quotations.findMany({
        where: { request_id: quote.request_id, id: { not: quotationId }, status: 'sent' }, select: { provider_id: true },
      });
      await tx.quotations.updateMany({
        where: { request_id: quote.request_id, id: { not: quotationId }, status: 'sent' }, data: { status: 'rejected' },
      });
      const device = quote.repair_requests.device_description;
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
        where: { id: quotationId, kind: { not: 'change' } }, include: { repair_requests: true },
      });
      if (!quote || quote.repair_requests.customer_id !== customerId) {
        throw new NotFoundException('Không tìm thấy báo giá');
      }
      await this.lockOpenRequest(tx, quote.request_id, true);
      const updated = await tx.quotations.updateMany({ where: { id: quotationId, status: 'sent' }, data: { status: 'rejected' } });
      if (!updated.count) throw new ConflictException('Báo giá không ở trạng thái có thể từ chối');
      await this.notifications.notifyShop(quote.provider_id, 'quotation_rejected',
        `Khách đã từ chối báo giá sửa ${quote.repair_requests.device_description}. Bạn có thể gửi báo giá mới.`, quote.request_id, tx);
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
          const existing = await tx.repair_orders.findUniqueOrThrow({ where: { id: prior.resource_id } });
          return {
            appointmentId: existing.id, repairOrderId: existing.id,
            status: existing.visit_status, startAt: existing.start_at, endAt: existing.end_at, replay: true,
          };
        }
      }

      const quote = await tx.quotations.findUnique({
        where: { id: dto.quotationId, kind: { not: 'change' } },
        include: { repair_requests: true, providers: { select: { opening_hours: true } } },
      });
      if (!quote || quote.repair_requests.customer_id !== customerId) {
        throw new NotFoundException('Không tìm thấy báo giá');
      }
      await this.lockOpenRequest(tx, quote.request_id);
      if (quote.status !== 'accepted') throw new ConflictException('Báo giá chưa được chấp nhận');
      assertBookableSlot(startAt, endAt, quote.duration_minutes, new Date(), shopHours(quote.providers.opening_hours));
      const tech = await tx.provider_members.findFirst({
        where: { technician_id: dto.technicianId, provider_id: quote.provider_id, technician_active: true },
      });
      if (!tech) throw new BadRequestException('Kỹ thuật viên không thuộc đơn vị hoặc không hoạt động');

      const repairOrder = await tx.repair_orders.create({
        data: {
          quotation_id: quote.id,
          request_id: quote.request_id,
          provider_id: quote.provider_id,
          customer_id: customerId,
          technician_id: dto.technicianId,
          technician_user_id: tech.user_id,
          start_at: startAt,
          end_at: endAt,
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
            request_hash: reqHash, resource_id: repairOrder.id, response_status: 201,
          },
        });
      }
      await this.notifications.notify(
        customerId, 'appointment_scheduled',
        `Đã xác nhận lịch hẹn sửa chữa vào ${vietnamTime(startAt)}.`,
        repairOrder.id, tx,
      );
      await this.notifications.notifyShop(quote.provider_id, 'technician_assigned',
        `Lịch sửa chữa mới vào ${vietnamTime(startAt)}: ${quote.repair_requests.device_description}.`,
        repairOrder.id, tx, { technicianId: tech.user_id });
      return {
        appointmentId: repairOrder.id, repairOrderId: repairOrder.id,
        status: repairOrder.visit_status, startAt: repairOrder.start_at, endAt: repairOrder.end_at, replay: false,
      };
    }).catch(e => mapDbError(e, 'Không thể đặt lịch sửa chữa'));
  }

  async cancelAppointment(userId: string, appointmentId: string) {
    const result = await withActor(this.db, userId, async tx => {
      const appt = await tx.repair_orders.findUnique({ where: { id: appointmentId } });
      if (!appt) throw new NotFoundException('Không tìm thấy lịch hẹn');
      const isCustomer = appt.customer_id === userId;
      if (!isCustomer) {
        await assertProviderMember(tx, appt.provider_id, userId, ['owner', 'manager']);
      }
      if (appt.visit_status !== 'scheduled') throw new ConflictException('Chỉ có thể hủy lịch hẹn đang ở trạng thái đã đặt');
      const bundle = await tx.orders.findFirst({ where: { repair_order_id: appt.id } });
      const told = async () => {
        const at = vietnamTime(appt.start_at);
        await this.notifications.notifyShop(appt.provider_id, 'appointment_cancelled',
          `Lịch hẹn ${at} đã bị ${isCustomer ? 'khách' : 'cửa hàng'} hủy.`, appointmentId, tx,
          { technicianId: appt.technician_user_id, actorId: userId });
        if (!isCustomer) {
          await this.notifications.notify(appt.customer_id, 'appointment_cancelled',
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
      const cancelled = await tx.repair_orders.updateMany({
        where: { id: appointmentId, visit_status: 'scheduled' }, data: { visit_status: 'cancelled', status: 'cancelled' },
      });
      if (!cancelled.count) throw new ConflictException('Lịch đã được xử lý');
      // The chosen quote still stands, so the customer can pick another time (BR-046).
      await tx.repair_requests.updateMany({ where: { id: appt.request_id, status: 'scheduled' }, data: { status: 'quoted' } });
      await told();
      return { id: appointmentId, status: 'cancelled' };
    });
    this.gateway.inventoryChanged();
    return result;
  }

  private async loadAuthorizedOrder(tx: Tx, userId: string, orderId: string, mode: 'any' | 'customer' | 'worker' | 'counter') {
    const order = await tx.repair_orders.findUnique({
      where: { id: orderId },
      include: orderDetails,
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn sửa chữa');
    const isCustomer = order.customer_id === userId;
    const isAssignedTech = order.technician_user_id === userId;
    const member = await tx.provider_members.findFirst({
      where: { provider_id: order.provider_id, user_id: userId, active: true },
    });
    const isProviderMgr = Boolean(member && ['owner', 'manager'].includes(member.member_role));

    if (mode === 'customer' && !isCustomer) throw new ForbiddenException('Chỉ khách hàng sở hữu đơn được thao tác');
    if (mode === 'worker' && !isAssignedTech && !isProviderMgr) {
      throw new ForbiddenException('Chỉ kỹ thuật viên được phân công hoặc quản lý đơn vị được thao tác');
    }
    if (mode === 'counter' && !member) throw new ForbiddenException('Chỉ người của cửa hàng được thao tác');
    if (mode === 'any' && !isCustomer && !isAssignedTech && !member) {
      throw new ForbiddenException('Không có quyền xem đơn sửa chữa này');
    }
    return order;
  }

  private serializeRepairOrder(o: OrderRow) {
    const items = linesOf(o.items).map(i => ({
      id: i.id, description: i.description, productId: i.product_id,
      purchasedItemId: i.purchased_item_id ?? null, changeRequestId: i.change_id ?? null,
      quantity: i.quantity, unitPrice: i.unit_price, subtotal: i.unit_price * i.quantity,
    }));
    const total = asMoney(linesTotal(o.items)) ?? 0;
    return {
      id: o.id, appointmentId: o.id, requestId: o.request_id,
      providerId: o.provider_id, customerId: o.customer_id,
      officialQuotationId: o.official_quotation_id, status: o.status,
      review: o.reviews ?? null,
      inspectionResult: o.inspection_result, testResult: o.test_result,
      acceptedAt: o.accepted_at, createdAt: o.created_at,
      startAt: o.start_at, endAt: o.end_at, missedAt: o.missed_at,
      total, items,
      payment: o.payments.filter(p => !['expired', 'failed'].includes(p.status))
        .map(p => ({ id: p.id, method: p.method, status: p.status, amount: asMoney(p.amount) ?? 0 }))[0] ?? null,
      changeRequests: o.changes.map(c => ({
        id: c.id, reason: c.terms, status: CHANGE_STATUS[c.status], createdAt: c.created_at, decidedAt: c.accepted_at,
        items: linesOf(c.items).map(i => ({
          id: i.id, description: i.description, productId: i.product_id, unitPrice: i.unit_price, quantity: i.quantity,
        })),
      })),
    };
  }

  /** The visits assigned to one technician, with what they need to do the work (BR-074). */
  async technicianDashboard(userId: string) {
    const mine = {
      technician_user_id: userId,
      provider_members: { active: true, technician_active: true, providers: { status: 'verified' } },
    };
    const select = {
      id: true, provider_id: true, start_at: true, end_at: true, visit_status: true,
      status: true, inspection_result: true, test_result: true, items: true,
      provider_members: { select: { providers: { select: { name: true } } } },
      booked_quote: { select: { items: true } },
      repair_requests: { select: {
        device_description: true, symptoms: true, service_mode: true, visit_address: true, serial_number: true, intake_note: true,
        users: { select: { full_name: true, phone: true } },
      } },
    } satisfies Prisma.repair_ordersSelect;
    const [open, done] = await Promise.all([
      this.db.repair_orders.findMany({
        where: { ...mine, visit_status: { in: ['scheduled', 'in_progress'] } }, select,
        orderBy: [{ start_at: 'asc' }, { id: 'asc' }],
      }),
      this.db.repair_orders.findMany({
        where: { ...mine, visit_status: 'completed' }, select, orderBy: [{ start_at: 'desc' }, { id: 'asc' }], take: 30,
      }),
    ]);
    // Why the customer sent the device back, taken from the notice this technician received.
    const reworking = open.filter(a => a.status === 'repairing').map(a => a.id);
    const notes = new Map((reworking.length ? await this.db.notifications.findMany({
      where: { user_id: userId, kind: 'repair_rework', resource_id: { in: reworking } },
      select: { resource_id: true, body: true }, orderBy: { created_at: 'asc' },
    }) : []).map(n => [n.resource_id, n.body]));
    const serialize = (a: (typeof open)[number]) => {
      const request = a.repair_requests;
      const lines = linesOf(a.items);
      const work = lines.length ? lines : linesOf(a.booked_quote.items);
      return {
        id: a.id, providerId: a.provider_id, startAt: a.start_at, endAt: a.end_at, status: a.visit_status,
        providerName: a.provider_members.providers.name,
        repairOrderId: a.id, repairStatus: a.status,
        device: request.device_description, symptoms: request.symptoms,
        visitAddress: request.service_mode === 'on_site' ? request.visit_address : null,
        serialNumber: request.serial_number, intakeNote: request.intake_note,
        customer: { name: request.users.full_name, phone: request.users.phone },
        work: work.map(w => ({ description: w.description, quantity: w.quantity })),
        inspectionResult: a.inspection_result, testResult: a.test_result,
        reworkNote: notes.get(a.id) ?? null,
      };
    };
    const scheduled = open.filter(a => a.visit_status === 'scheduled').length;
    return { scheduled, inProgress: open.length - scheduled, appointments: open.map(serialize), history: done.map(serialize) };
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
          { technician_user_id: userId },
          ...(providerIds.length ? [{ provider_id: { in: providerIds } }] : []),
        ],
      },
      include: orderDetails,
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

  private async beginVisit(tx: Tx, orderId: string) {
    const bundle = await tx.orders.findFirst({ where: { repair_order_id: orderId } });
    if (bundle) {
      await lockSubject(tx, bundle.checkout_group_id);
      const current = await tx.orders.findUniqueOrThrow({ where: { id: bundle.id } });
      if (!['confirmed', 'processing', 'shipping', 'delivered', 'completed'].includes(current.status)) {
        throw new ConflictException('Cần xác nhận linh kiện trước khi tiếp nhận gói lắp đặt');
      }
    }
    const started = await tx.repair_orders.updateMany({
      where: { id: orderId, visit_status: 'scheduled' }, data: { visit_status: 'in_progress', status: 'inspecting' },
    });
    if (!started.count) throw new ConflictException('Lịch đã được xử lý');
  }

  /** `mode` is 'counter' when any member of the shop takes the device in, not only the technician (BR-087). */
  async startInspection(userId: string, orderId: string, dto: ReceiveDeviceDto = {}, mode: 'worker' | 'counter' = 'worker') {
    return withActor(this.db, userId, async tx => {
      const order = await this.loadAuthorizedOrder(tx, userId, orderId, mode);
      if (order.status !== 'scheduled') throw new ConflictException('Đơn sửa chữa không ở trạng thái chờ kiểm tra');
      await this.beginVisit(tx, orderId);
      const serial = cleanSerial(dto.serialNumber);
      if (serial || dto.condition?.trim()) {
        await tx.repair_requests.update({ where: { id: order.request_id }, data: {
          ...(serial ? { serial_number: serial } : {}), ...(dto.condition?.trim() ? { intake_note: dto.condition.trim() } : {}),
        } });
      }
      // Reception can be earlier than the appointment, so the customer always hears about it.
      await this.notifications.notify(order.customer_id, 'device_received',
        `Cửa hàng đã nhận máy và bắt đầu kiểm tra (lịch hẹn ${vietnamTime(order.start_at)}). Nếu bạn chưa giao máy, hãy báo cửa hàng.`,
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
        await this.beginVisit(tx, orderId);
      }
      let officialQuoteId: string | null = null;
      if (!dto.officialQuote && !order.official_quotation_id
        && linesTotal((await tx.quotations.findUniqueOrThrow({ where: { id: order.quotation_id }, select: { items: true } })).items) === 0n) {
        throw new BadRequestException('Máy này chưa có giá. Hãy nhập báo giá cho khách.');
      }
      if (dto.officialQuote) {
        const expiresAt = new Date(dto.officialQuote.expiresAt);
        if (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date()) {
          throw new BadRequestException('Thời hạn báo giá chính thức phải ở tương lai');
        }
        await tx.quotations.updateMany({
          where: { request_id: order.request_id, provider_id: order.provider_id, kind: { not: 'change' }, status: 'sent' }, data: { status: 'expired' },
        });
        const official = await tx.quotations.create({
          data: {
            request_id: order.request_id, provider_id: order.provider_id,
            version: await nextVersion(tx, order.request_id, order.provider_id), kind: 'official', status: 'sent',
            items: quoteLines(dto.officialQuote.items),
            terms: dto.officialQuote.terms.trim(), warranty_terms: dto.officialQuote.warrantyTerms.trim(),
            duration_minutes: dto.officialQuote.durationMinutes, expires_at: expiresAt,
          },
        });
        officialQuoteId = official.id;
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

  /** What both sides sign when the device changes hands (BR-089). */
  async receipt(userId: string, orderId: string) {
    const order = await this.loadAuthorizedOrder(this.db, userId, orderId, 'any');
    const [taken] = await this.db.$queryRaw<{ at: Date; name: string | null }[]>`
      SELECT a.created_at AS at, u.full_name AS name FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id
      WHERE a.entity='repair_orders' AND a.after_values->>'id'=${orderId} AND a.after_values->>'status'='inspecting'
      ORDER BY a.created_at LIMIT 1`;
    if (!taken) throw new ConflictException('Cửa hàng chưa nhận máy của đơn này');
    const { repair_requests: request, booked_quote: { providers: shop }, provider_members: technician } = await this.db.repair_orders.findUniqueOrThrow({
      where: { id: orderId }, select: {
        repair_requests: { include: { users: { select: { full_name: true, phone: true } } } },
        booked_quote: { select: { providers: { select: { name: true, address_line: true, city: true, hotline: true } } } },
        provider_members: { select: { users: { select: { full_name: true } } } },
      },
    });
    return {
      code: code(orderId), receivedAt: taken.at, receivedBy: taken.name, technician: technician.users.full_name,
      shop: { name: shop.name, address: `${shop.address_line}, ${shop.city}`, hotline: shop.hotline },
      customer: { name: request.users.full_name, phone: request.users.phone },
      device: request.device_description, serialNumber: request.serial_number, condition: request.intake_note,
      symptoms: request.symptoms.replace(BOOKING_MARKS, ''),
      scheduledAt: request.origin === 'web' ? order.start_at : null,
    };
  }

  async reportMissed(userId: string, orderId: string) {
    return withActor(this.db, userId, async tx => {
      const order = await this.loadAuthorizedOrder(tx, userId, orderId, 'counter');
      if (order.start_at.getTime() + LATE_MINUTES * 60_000 > Date.now()) {
        throw new ConflictException(`Hãy chờ khách ít nhất ${LATE_MINUTES} phút sau giờ hẹn`);
      }
      await this.assertAtStore(tx, order.id, order.request_id);
      if (!await markMissed(tx, this.notifications, orderId)) throw new ConflictException('Lịch đã được xử lý');
      return { id: orderId, status: 'cancelled' };
    });
  }

  /** Home visits depend on the technician, and a bought part has its own order to cancel. */
  private async assertAtStore(tx: Tx, orderId: string, requestId: string) {
    const request = await tx.repair_requests.findUniqueOrThrow({ where: { id: requestId }, select: { service_mode: true } });
    if (request.service_mode !== 'at_store') throw new ConflictException('Lịch sửa tận nơi: quản lý hủy lịch hoặc hẹn lại với khách');
    if (await tx.orders.count({ where: { repair_order_id: orderId } })) throw new ConflictException('Lịch này kèm đơn linh kiện. Hãy xử lý ở mục Đơn linh kiện');
  }

  // Ends a visit without acceptance: free the technician and leave only a payable total, if any.
  private async closeVisit(tx: Tx, orderId: string, lines: Line[]) {
    const items = lines as unknown as Prisma.InputJsonValue;
    const total = linesTotal(items as Prisma.JsonValue);
    const status = total > 0n ? 'awaiting_settlement' : 'cancelled';
    await tx.repair_orders.update({
      where: { id: orderId }, data: { status, visit_status: total > 0n ? 'completed' : 'cancelled', items },
    });
    let paymentId: string | null = null;
    if (total > 0n) {
      const payment = await tx.payments.create({
        data: { repair_order_id: orderId, method: 'cash', amount: total, status: 'unpaid' },
      });
      paymentId = payment.id;
    }
    return { status, total: asMoney(total) ?? 0, paymentId };
  }

  async approveOfficial(customerId: string, orderId: string, dto: ApproveOfficialDto, actorId = customerId) {
    return withActor(this.db, actorId, async tx => {
      await lockSubject(tx, null, orderId);
      const order = await this.loadAuthorizedOrder(tx, customerId, orderId, 'customer');
      if (order.status !== 'awaiting_approval') {
        throw new ConflictException('Đơn không ở trạng thái chờ duyệt báo giá chính thức');
      }
      let lines = linesOf(order.items);
      if (!dto.approved) {
        // Work approved in an earlier round stays payable. Otherwise the inspection is free (BR-026).
        if (!order.official_quotation_id) {
          lines = voidQuoted(lines, ' (khách không duyệt)');
        }
        await this.notifications.notifyShop(order.provider_id, 'quote_declined',
          `Khách không sửa tiếp đơn ${code(orderId)}. Hãy trả máy, không thu phí kiểm tra.`, orderId, tx,
          { technicianId: order.technician_user_id });
        return { id: orderId, ...await this.closeVisit(tx, orderId, lines) };
      }
      const official = await tx.quotations.findFirst({
        where: { request_id: order.request_id, provider_id: order.provider_id, kind: 'official', status: 'sent' },
        orderBy: { version: 'desc' },
      });
      const chosenQuoteId = official?.id ?? order.official_quotation_id ?? order.quotation_id;
      if (dto.quotationId && dto.quotationId !== chosenQuoteId) {
        throw new ConflictException('Báo giá đã chọn không còn hiệu lực. Vui lòng xem báo giá mới nhất.');
      }
      if (official) {
        const prevAccepted = await tx.quotations.findFirst({
          where: { request_id: order.request_id, kind: { not: 'change' }, status: 'accepted' },
        });
        if (prevAccepted) {
          await tx.quotations.update({ where: { id: prevAccepted.id }, data: { status: 'superseded' } });
        }
        await tx.quotations.update({ where: { id: official.id }, data: { status: 'accepted' } });
        lines = [...voidQuoted(lines, ' (thay bằng báo giá chính thức)'), ...linesOf(official.items)];
      } else if (!lines.length) {
        // Bundles and re-inspections already carry the agreed lines. Copying again would charge twice.
        lines = linesOf((await tx.quotations.findUniqueOrThrow({ where: { id: chosenQuoteId }, select: { items: true } })).items);
      }
      await tx.repair_orders.update({
        where: { id: orderId },
        data: { official_quotation_id: chosenQuoteId, status: 'repairing', items: toLines(lines) },
      });
      await this.notifications.notifyShop(order.provider_id, 'quote_approved',
        `Khách đã duyệt giá đơn ${code(orderId)}. Bắt đầu sửa được.`, orderId, tx,
        { technicianId: order.technician_user_id });
      return { id: orderId, status: 'repairing', officialQuotationId: chosenQuoteId };
    }).catch(e => mapDbError(e, 'Không thể duyệt báo giá chính thức'));
  }

  async createChangeRequest(userId: string, orderId: string, dto: CreateChangeRequestDto) {
    return withActor(this.db, userId, async tx => {
      const order = await this.loadAuthorizedOrder(tx, userId, orderId, 'worker');
      if (order.status !== 'repairing') throw new ConflictException('Chỉ tạo yêu cầu phát sinh khi đang sửa chữa');
      const cr = await tx.quotations.create({ data: {
        request_id: order.request_id, provider_id: order.provider_id, repair_order_id: orderId, kind: 'change', status: 'sent',
        version: await nextVersion(tx, order.request_id, order.provider_id), terms: dto.reason.trim(), warranty_terms: '',
        duration_minutes: 0, expires_at: new Date(Date.now() + 30 * 86_400_000),
        items: quoteLines(dto.items.map(i => ({ ...i, kind: 'part' }))),
      } });
      await tx.repair_orders.update({ where: { id: orderId }, data: { status: 'awaiting_additional_approval' } });
      await this.notifications.notify(
        order.customer_id, 'change_request_created',
        `Đơn sửa chữa có yêu cầu phát sinh chờ bạn duyệt: ${dto.reason.trim()}`,
        cr.id, tx,
      );
      return { id: cr.id, repairOrderId: orderId, status: CHANGE_STATUS[cr.status] };
    });
  }

  async decideChangeRequest(customerId: string, changeRequestId: string, dto: DecideChangeRequestDto, actorId = customerId) {
    return withActor(this.db, actorId, async tx => {
      await tx.$queryRaw`SELECT o.id FROM repair_orders o JOIN quotations c ON c.repair_order_id=o.id
        WHERE c.id=${changeRequestId}::uuid FOR UPDATE OF o`;
      const cr = await tx.quotations.findUnique({
        where: { id: changeRequestId, kind: 'change' }, include: { change_of: true },
      });
      const order = cr?.change_of;
      if (!order || order.customer_id !== customerId) throw new NotFoundException('Không tìm thấy yêu cầu phát sinh');
      if (cr.status !== 'sent') throw new ConflictException('Yêu cầu phát sinh đã được xử lý');
      const nextCrStatus = dto.approved ? 'approved' : 'rejected';
      await tx.quotations.update({ where: { id: cr.id }, data: { status: dto.approved ? 'accepted' : 'rejected' } });
      await this.notifications.notifyShop(order.provider_id, 'change_decided',
        `Đơn ${code(order.id)}: khách ${dto.approved ? 'đã duyệt phần phát sinh'
          : dto.stopRepair ? 'không duyệt phát sinh và dừng sửa' : 'không duyệt phát sinh, sửa tiếp theo giá cũ'}.`,
        order.id, tx, { technicianId: order.technician_user_id });
      if (!dto.approved && dto.stopRepair) {
        const closed = await this.closeVisit(tx, order.id, linesOf(order.items));
        return { id: cr.id, status: nextCrStatus, repairOrderStatus: closed.status, total: closed.total, paymentId: closed.paymentId };
      }
      const nextOrderStatus = 'repairing';
      await tx.repair_orders.update({ where: { id: order.id }, data: {
        status: nextOrderStatus,
        ...(dto.approved ? { items: toLines([...linesOf(order.items), ...linesOf(cr.items).map(l => ({ ...l, change_id: cr.id }))]) } : {}),
      } });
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

  async completeByCustomer(customerId: string, orderId: string, dto: CompleteRepairDto, actorId = customerId) {
    if (!dto.accepted && !dto.reason?.trim()) throw new BadRequestException('Hãy ghi máy còn lỗi gì để cửa hàng xử lý');
    return withActor(this.db, actorId, async tx => {
      const bundle = await tx.orders.findFirst({ where: { repair_order_id: orderId, customer_id: customerId } });
      if (bundle) await lockSubject(tx, bundle.checkout_group_id);
      await lockSubject(tx, null, orderId);
      const order = await this.loadAuthorizedOrder(tx, customerId, orderId, 'customer');
      if (order.status !== 'awaiting_acceptance') {
        throw new ConflictException('Đơn không ở trạng thái chờ nghiệm thu');
      }
      const crew = { technicianId: order.technician_user_id };
      if (!dto.accepted) {
        await tx.repair_orders.update({ where: { id: orderId }, data: { status: 'repairing' } });
        await this.notifications.notifyShop(order.provider_id, 'repair_rework',
          `Khách chưa nghiệm thu đơn ${code(orderId)}: ${dto.reason!.trim()}`, orderId, tx, crew);
        return { id: orderId, status: 'repairing' };
      }
      const now = new Date();
      const total = linesTotal(order.items);
      const existingPaid = order.payments.find(p => p.status === 'paid');
      const finalStatus = total === 0n || existingPaid ? 'completed' : 'awaiting_settlement';
      await tx.repair_orders.update({
        where: { id: orderId },
        data: { accepted_at: now, status: finalStatus, visit_status: 'completed' },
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
          include: { order_items: true, repair_orders: true },
        });
        const parts = existing.order_items.reduce((s, i) => s + i.unit_price * BigInt(i.quantity), 0n);
        const work = linesTotal(existing.repair_orders!.items);
        return {
          checkoutId: existing.checkout_group_id, orderId: existing.id, repairOrderId: prior.resource_id,
          appointmentId: prior.resource_id, partTotal: asMoney(parts) ?? 0,
          grandTotal: asMoney(parts + work)!, replay: true as const,
        };
      }
      // 1. Lock product inventory and verify live catalog + verified compatibility + dual seller/service provider.
      await tx.$queryRaw`SELECT id FROM products WHERE id=${dto.productId}::uuid FOR NO KEY UPDATE`;
      const product = await tx.products.findUnique({
        where: { id: dto.productId },
        include: { categories: true, providers: true },
      });
      if (!product || product.status !== 'published' || product.price === null) {
        throw new ConflictException('Linh kiện chưa mở bán hoặc chưa có giá');
      }
      if (product.price !== BigInt(dto.seenPrice)) {
        throw new ConflictException('Giá linh kiện vừa thay đổi, vui lòng kiểm tra lại');
      }
      const provider = product.providers;
      if (provider.status !== 'verified' || !provider.is_service) {
        throw new ConflictException('Cửa hàng không hỗ trợ đồng thời bán linh kiện và lắp đặt');
      }
      await assertNotOwnShop(tx, [provider.id], customerId);
      assertBookableSlot(startAt, endAt, undefined, new Date(), shopHours(provider.opening_hours));
      const compat = await tx.product_compatibility.findUnique({
        where: { product_id_device_model_id: { product_id: dto.productId, device_model_id: dto.deviceModelId } },
      });
      if (!compat || compat.status !== 'verified') {
        throw new ConflictException('Linh kiện chưa được xác minh tương thích với model thiết bị');
      }
      const tech = await tx.provider_members.findFirst({
        where: { technician_id: dto.technicianId, provider_id: provider.id, technician_active: true },
      });
      if (!tech) throw new BadRequestException('Kỹ thuật viên không thuộc cùng cửa hàng bán linh kiện');

      const modelInfo = await tx.device_models.findUniqueOrThrow({ where: { id: dto.deviceModelId } });
      await tx.$queryRaw`SELECT id FROM service_prices WHERE provider_id=${provider.id}::uuid
        AND category_id=${product.category_id}::uuid ORDER BY id FOR SHARE`;
      const category = product.categories.code;
      const rates = await serviceRates(tx, {
        providerId: provider.id, categories: [category], device: modelInfo.device_type,
      });
      const rate = rates[category]?.[0];
      if (!rate) throw new ConflictException('Chưa có bảng công đã duyệt cho thiết bị này. Vui lòng yêu cầu báo giá.');
      if ((dto.laborFee !== undefined && dto.laborFee !== rate.min) || (dto.inspectionFee ?? 0) !== rate.fee) {
        throw new ConflictException('Công lắp đặt hoặc phí kiểm tra đã thay đổi. Vui lòng xem lại gói dịch vụ.');
      }
      const laborAmount = BigInt(rate.min);
      const inspectionAmount = BigInt(rate.fee);

      // 2. Create repair request + accepted labor quote + repair order (fails atomically if the slot overlaps!).
      const repairReq = await tx.repair_requests.create({
        data: {
          customer_id: customerId, device_model_id: dto.deviceModelId,
          device_description: `${modelInfo.brand} ${modelInfo.model}`,
          symptoms: dto.symptoms?.trim() || `Lắp đặt linh kiện ${product.name}`,
          city: dto.city.trim(), status: 'scheduled', recipient_ids: [provider.id],
        },
      });
      const quoteExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
      // Nothing for the shop to confirm until an online payment arrives.
      const holdExpires = paymentMethod === 'cod' ? holdUntil(new Date(), shopHours(provider.opening_hours)) : quoteExpires;
      const quote = await tx.quotations.create({
        data: {
          request_id: repairReq.id, provider_id: provider.id, version: 1, kind: 'preliminary',
          status: 'draft', terms: 'Gói mua linh kiện kèm lắp đặt tại cửa hàng. Kiểm tra trực tiếp trước khi thay.',
          warranty_terms: `Bảo hành linh kiện ${product.warranty_months} tháng; bảo hành lắp đặt 3 tháng.`,
          duration_minutes: Math.max(15, Math.round((endAt.getTime() - startAt.getTime()) / 60000)),
          expires_at: quoteExpires,
          items: toLines([
            {
              kind: 'labor', description: `Công lắp đặt ${product.name} (linh kiện tính riêng ở đơn hàng)`,
              product_id: null, unit_price: rate.min, quantity: 1,
            },
            ...(rate.fee > 0 ? [{ kind: 'fee', description: 'Phí kiểm tra thiết bị', product_id: null, unit_price: rate.fee, quantity: 1 }] : []),
          ]),
        },
      });
      await tx.quotations.update({ where: { id: quote.id }, data: { status: 'accepted' } });

      const repairOrder = await tx.repair_orders.create({
        data: {
          quotation_id: quote.id, request_id: repairReq.id, provider_id: provider.id, customer_id: customerId,
          technician_id: dto.technicianId, technician_user_id: tech.user_id, start_at: startAt, end_at: endAt,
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
        INSERT INTO order_items(order_id, provider_id, product_id, quantity, unit_price, hold_expires_at)
        VALUES (${order.id}::uuid, ${provider.id}::uuid, ${product.id}::uuid, ${dto.quantity}, ${product.price}, ${holdExpires})
        RETURNING id`;
      const partTotal = product.price * BigInt(dto.quantity);
      await tx.payments.create({
        data: {
          checkout_group_id: group.id, method: paymentMethod, amount: partTotal,
          status: paymentMethod === 'vnpay_sandbox' ? 'pending' : 'unpaid',
        },
      });

      // 4. List the purchased part in the repair at unit_price = 0 (never double-charged!).
      await tx.repair_orders.update({ where: { id: repairOrder.id }, data: { items: toLines([
        {
          kind: 'part', product_id: product.id, purchased_item_id: orderItem.id,
          description: `Linh kiện đã đặt mua: ${product.name}`, quantity: dto.quantity, unit_price: 0,
        },
        { kind: 'labor', product_id: null, description: `Công lắp đặt ${product.name}`, quantity: 1, unit_price: rate.min },
        ...(rate.fee > 0 ? [{ kind: 'fee', product_id: null, description: 'Phí kiểm tra thiết bị', quantity: 1, unit_price: rate.fee }] : []),
      ]) } });

      await tx.idempotency_keys.create({
        data: { ...identity, request_hash: reqHash, resource_id: repairOrder.id, response_status: 201 },
      });
      await this.notifications.notifyShop(provider.id, 'order_new',
        `Khách mua ${product.name} kèm lắp đặt lúc ${vietnamTime(startAt)}. Hãy xác nhận đơn trước ${vietnamTime(holdExpires)}.`,
        order.id, tx, { technicianId: tech.user_id });
      if (paymentMethod === 'cod') await this.notifications.notify(customerId, 'order_created',
        `Đặt hàng thành công. Đơn #${order.id.slice(0, 8).toUpperCase()} đã được gửi tới ${provider.name}.`, order.id, tx);
      return {
        checkoutId: group.id, orderId: order.id, repairOrderId: repairOrder.id,
        appointmentId: repairOrder.id, partTotal: asMoney(partTotal) ?? 0,
        laborTotal: rate.min, inspectionFee: rate.fee, servicePriceId: rate.servicePriceId,
        grandTotal: asMoney(partTotal + laborAmount + inspectionAmount)!,
        replay: false as const,
      };
    }).catch(e => mapDbError(e, 'Không thể tạo gói mua linh kiện kèm lắp đặt (hết hàng hoặc trùng lịch)'));

    if (!result.replay) this.gateway.inventoryChanged();
    return result;
  }
}
