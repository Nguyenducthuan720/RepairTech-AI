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
import { lockSubject, recordCash } from '../commerce/settlement';
import { assertBookableSlot, assertOnSlotStep, nextOpening, shopHours, holdUntil, vietnamTime } from './booking-window';
import { careOnly, NO_CARE_WARRANTY } from './care';
import { money, takeWindow, tripTotal, windowEnd, windowText, withTrips } from './trips';
import { serviceRates } from '../services/service-pricing';
import { InventoryGateway } from '../platform/inventory.gateway';
import { NotificationsService } from '../notifications/notifications.module';
import {
  ApproveOfficialDto, BundlePurchaseInstallDto, CompleteRepairDto, CreateAppointmentDto,
  CreateChangeRequestDto, DecideChangeRequestDto,
  InspectRepairOrderDto, PriceCallDto, ReceiveDeviceDto, SubmitTestResultDto,
} from './repair.dto';

import { ANSWER_DAYS, closeVisit, customersToCall, declineRepair, voidQuoted } from './answers';
import { freeInspection, freeTechnician, INSPECTION_MINUTES, LATE_MINUTES, lockCounter, markMissed, nextVersion } from './visit';

export type RepairBooking = {
  providerId: string; visitAt: string; deviceDescription: string; symptoms: string
  deviceModelId?: string; analysisId?: string; customerGroup?: string; contactPhone?: string; serialNumber?: string
  /** Set when the shop fetches the device; `visitAt` is then the start of the window (BR-103). */
  pickup?: { area: string; address: string }
};

export const cleanSerial = (text?: string) => text?.toUpperCase().replace(/\s+/g, '') || null;
/** The service code a web booking puts before the customer's words. */
const BOOKING_MARKS = /^\[[A-Z_]+\]\s*/;
export const code = (id: string) => '#' + id.slice(0, 8).toUpperCase();

// Extra work found during a repair is a quote of kind 'change'. The API keeps its own words for the answer.
const CHANGE_STATUS: Record<string, string> = { sent: 'pending', accepted: 'approved', rejected: 'rejected' };

const requestDetails = {
  users: { select: { full_name: true, phone: true } },
  quotations: { where: { kind: { not: 'change' } }, orderBy: { version: 'desc' } },
} satisfies Prisma.repair_requestsInclude;
const orderDetails = {
  changes: { orderBy: { created_at: 'desc' } },
  payments: { include: { taker: { select: { full_name: true } } } },
  courier: { select: { id: true, full_name: true } },
  repair_requests: { select: { service_mode: true, visit_address: true, contact_phone: true, device_description: true, users: { select: { full_name: true, phone: true } } } },
  reviews: { select: { id: true, rating: true, comment: true } },
} satisfies Prisma.repair_ordersInclude;
type RequestRow = Prisma.repair_requestsGetPayload<{ include: typeof requestDetails }>;
export type OrderRow = Prisma.repair_ordersGetPayload<{ include: typeof orderDetails }>;
type QuoteRow = RequestRow['quotations'][number];

/** How one shop answered a request it was sent. */
function answerOf(r: { received_ids: string[]; declined_ids: string[]; quotations: { provider_id: string }[] }, shop: string) {
  return r.declined_ids.includes(shop) ? 'declined' : r.quotations.some(q => q.provider_id === shop) ? 'quoted'
    : r.received_ids.includes(shop) ? 'received' : 'sent';
}

/** Some shops already wrote the city in their street address. */
const fullAddress = (s: { address_line: string; city: string }) => s.address_line.includes(s.city) ? s.address_line : `${s.address_line}, ${s.city}`;

const quoteLines = (items: { kind: string; description: string; productId?: string | null; unitPrice: number; quantity: number }[]) =>
  toLines(items.map(i => ({
    kind: i.kind, description: i.description.trim(), product_id: i.productId ?? null, unit_price: i.unitPrice, quantity: i.quantity,
  })));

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
  const lines = linesOf(order.items);
  const promised = quote.warranty_terms;
  // The customer turned the repair down and paid only for the trips.
  if (!lines.some(l => !l.trip) && order.trip_fee !== null) return;
  const care = careOnly(lines);
  // Cleaning is not covered (BR-100), unless an older quote the customer approved names a period.
  if (care && !/\d\s*(?:ngày|tháng|năm)/i.test(promised)) return;
  // The quote was for cleaning, and the customer then approved real repairs on top of it.
  const extra = promised === NO_CARE_WARRANTY && !care;
  const period = extra ? { unit: 'month' as const, count: 3 } : warrantyPeriod(promised, lines.some(i => i.purchased_item_id));
  if (!period) return;
  const now = new Date();
  const ends = new Date(now);
  if (period.unit === 'day') ends.setDate(ends.getDate() + period.count);
  else ends.setMonth(ends.getMonth() + period.count);
  const warranty = await tx.warranties.create({
    data: {
      customer_id: customerId,
      repair_order_id: repairOrderId,
      terms: `Bảo hành sửa chữa đơn ${code(repairOrderId)} trong ${period.count} ${period.unit === 'day' ? 'ngày' : 'tháng'}. ${extra ? 'Áp dụng cho phần sửa phát sinh, không gồm vệ sinh, bảo dưỡng.' : `Theo báo giá: ${promised}`}`,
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

  /** A web booking: one shop, one free hour. The price is told after the free inspection (BR-094). */
  async bookRepair(customerId: string, booking: RepairBooking) {
    return withActor(this.db, customerId, async tx => {
      if (booking.analysisId) {
        // A second click on the same AI result must not book twice.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${booking.analysisId}, 0))`;
        const open = await tx.repair_requests.findFirst({ where: {
          analysis_id: booking.analysisId, customer_id: customerId,
          OR: [{ status: { in: ['requested', 'quoted'] } }, { repair_orders: { some: { visit_status: 'scheduled' } } }],
        } });
        if (open) throw new ConflictException('Bạn đã đặt lịch từ kết quả AI này. Xem lại trong mục Đơn hàng.');
      }
      const shop = await tx.providers.findFirst({ where: { id: booking.providerId, status: 'verified', is_service: true }, select: { id: true, city: true, pickup_areas: true } });
      if (!shop) throw new BadRequestException('Cửa hàng này hiện không nhận sửa chữa');
      if (booking.pickup && !shop.pickup_areas.includes(booking.pickup.area)) {
        throw new BadRequestException('Cửa hàng chưa nhận lấy máy ở khu vực này. Hãy chọn khu vực khác hoặc tự mang máy tới.');
      }
      if (booking.pickup && !booking.contactPhone) throw new BadRequestException('Cần số điện thoại để cửa hàng gọi trước khi tới lấy máy');
      await assertNotOwnShop(tx, [shop.id], customerId);
      // The warranty is looked up by this phone after the repair (BR-077). A number already saved is kept.
      if (booking.contactPhone) {
        await tx.users.updateMany({ where: { id: customerId, OR: [{ phone: null }, { phone: '' }] }, data: { phone: booking.contactPhone } });
      }
      const req = await tx.repair_requests.create({
        data: {
          customer_id: customerId,
          device_model_id: booking.deviceModelId ?? null,
          device_description: booking.deviceDescription.trim(),
          symptoms: booking.symptoms.trim(),
          city: shop.city,
          analysis_id: booking.analysisId ?? null,
          customer_group: booking.customerGroup ?? null,
          serial_number: cleanSerial(booking.serialNumber),
          contact_phone: booking.contactPhone ?? null,
          ...(booking.pickup ? { service_mode: 'pickup', visit_address: `${booking.pickup.address.trim()}, ${booking.pickup.area}, ${shop.city}` } : {}),
          status: 'requested', recipient_ids: [shop.id],
        },
      });
      const at = new Date(booking.visitAt);
      const visit = booking.pickup ? await this.bookCollection(tx, req, shop.id, at) : { ...await this.bookVisit(tx, req, shop.id, at), pickup: false };
      return {
        id: req.id, customerId: req.customer_id, deviceModelId: req.device_model_id,
        deviceDescription: req.device_description, symptoms: req.symptoms, city: req.city,
        analysisId: req.analysis_id, status: 'scheduled', visit, createdAt: req.created_at,
      };
    }).catch(e => mapDbError(e, 'Không thể đặt lịch sửa chữa'));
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

  // Older requests went to several shops. Each one sees only its own answer and quotes (BR-022).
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

  // Serializes booking and cancelling of one request.
  private async lockOpenRequest(tx: Tx, requestId: string) {
    const [request] = await tx.$queryRaw<{ status: string }[]>`
      SELECT status FROM repair_requests WHERE id=${requestId}::uuid FOR UPDATE`;
    if (request?.status === 'cancelled') throw new ConflictException('Yêu cầu sửa chữa đã bị hủy');
  }

  /** The customer picks an hour to bring the device in. The price comes after the free inspection (BR-086). */
  private async bookVisit(tx: Tx, request: { id: string; customer_id: string; device_description: string }, providerId: string, startAt: Date) {
    const shop = await tx.providers.findUniqueOrThrow({ where: { id: providerId }, select: { name: true, address_line: true, city: true, opening_hours: true } });
    const endAt = new Date(startAt.getTime() + INSPECTION_MINUTES * 60_000);
    const hours = shopHours(shop.opening_hours);
    assertBookableSlot(startAt, endAt, INSPECTION_MINUTES, new Date(), hours);
    assertOnSlotStep(startAt, hours);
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
    return { repairOrderId: order.id, code: code(order.id), startAt, endAt, shop: shop.name, address: fullAddress(shop) };
  }

  /** The shop fetches the device. A technician is booked for the first free half hour after the window (BR-103). */
  private async bookCollection(tx: Tx, request: { id: string; customer_id: string; device_description: string; visit_address: string | null }, providerId: string, from: Date) {
    const shop = await tx.providers.findUniqueOrThrow({ where: { id: providerId } });
    await lockCounter(tx, providerId);
    if (await tx.repair_orders.count({ where: { customer_id: request.customer_id, provider_id: providerId, collect_from: from, visit_status: 'scheduled' } })) {
      throw new ConflictException('Bạn đã có lịch lấy máy vào khung giờ này. Xem lại trong mục Đơn hàng.');
    }
    const slot = await takeWindow(tx, shop, from);
    const quotationId = await freeInspection(tx, request.id, providerId, slot.startAt,
      `Cửa hàng tới lấy máy, phí ${money(asMoney(shop.pickup_fee)!)} mỗi lượt lấy hoặc trả. Kiểm tra miễn phí, bạn đồng ý giá thì mới sửa.`);
    const order = await tx.repair_orders.create({ data: {
      quotation_id: quotationId, request_id: request.id, provider_id: providerId, customer_id: request.customer_id,
      technician_id: slot.technicianId, technician_user_id: slot.technicianUserId, start_at: slot.startAt, end_at: slot.endAt,
      collect_from: from, trip_fee: shop.pickup_fee, trip_free_from: shop.pickup_free_from, return_home: true,
    } });
    await tx.repair_requests.update({ where: { id: request.id }, data: { status: 'scheduled', received_ids: [providerId] } });
    await this.notifications.notify(request.customer_id, 'appointment_scheduled',
      `Đã giữ lịch ${shop.name} tới lấy máy từ ${windowText(from)}. Mã hẹn ${code(order.id)}. Cửa hàng sẽ gọi xác nhận trước khi tới.`, order.id, tx);
    await this.notifications.notifyShop(providerId, 'pickup_requested',
      `Khách nhờ tới lấy ${request.device_description} từ ${windowText(from)}. Mã hẹn ${code(order.id)}. Hãy gọi khách rồi phân người đi lấy.`, order.id, tx);
    return { repairOrderId: order.id, code: code(order.id), startAt: from, endAt: slot.startAt, shop: shop.name, address: request.visit_address!, pickup: true };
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

  async listQuotations(userId: string, requestId: string) {
    const req = await this.detailRequest(userId, requestId);
    return req.quotations;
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
        const at = appt.collect_from ? 'lấy máy ' + windowText(appt.collect_from) : vietnamTime(appt.start_at);
        if (appt.courier_id && appt.courier_id !== userId) {
          await this.notifications.notify(appt.courier_id, 'trip_cancelled', `Không cần đi nữa: lịch hẹn ${at} đã hủy.`, appointmentId, tx);
        }
        await this.notifications.notifyShop(appt.provider_id, 'appointment_cancelled',
          `Lịch hẹn ${at} đã bị ${isCustomer ? 'khách' : 'cửa hàng'} hủy.`, appointmentId, tx,
          { technicianId: appt.technician_user_id, actorId: userId });
        if (!isCustomer) {
          await this.notifications.notify(appt.customer_id, 'appointment_cancelled',
            `Cửa hàng đã hủy lịch hẹn ${at}. ${bundle ? 'Đơn linh kiện kèm theo cũng đã hủy.' : appt.collect_from ? 'Bạn có thể đặt lịch mới, không mất phí.' : 'Bạn có thể chọn giờ khác trong mục Đơn hàng.'}`, appointmentId, tx);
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
        where: { id: appointmentId, visit_status: 'scheduled' }, data: { visit_status: 'cancelled', status: 'cancelled', courier_id: null },
      });
      if (!cancelled.count) throw new ConflictException('Lịch đã được xử lý');
      // The chosen quote still stands, so the customer can pick another time (BR-046).
      await tx.repair_requests.updateMany({ where: { id: appt.request_id, status: 'scheduled' }, data: { status: appt.collect_from ? 'cancelled' : 'quoted' } });
      await told();
      return { id: appointmentId, status: 'cancelled' };
    });
    this.gateway.inventoryChanged();
    return result;
  }

  async loadAuthorizedOrder(tx: Tx, userId: string, orderId: string, mode: 'any' | 'customer' | 'worker' | 'counter') {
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
      startAt: o.start_at, endAt: o.end_at, missedAt: o.missed_at, pickupAt: o.pickup_at,
      total, items, calledAt: o.called_at,
      trip: o.collect_from ? {
        from: o.collect_from, to: windowEnd(o.collect_from), address: o.repair_requests.visit_address, returnHome: o.return_home,
        fee: asMoney(o.trip_fee) ?? 0, freeFrom: asMoney(o.trip_free_from),
        courier: o.courier && { id: o.courier.id, name: o.courier.full_name },
        /** Nobody was there. Another window has to be chosen (BR-106). */
        missed: o.status === 'scheduled' && Boolean(o.missed_at),
      } : null,
      payment: o.payments.filter(p => !['expired', 'failed'].includes(p.status))
        .map(p => ({ id: p.id, method: p.method, status: p.status, amount: asMoney(p.amount) ?? 0, takenBy: p.taker?.full_name ?? null }))[0] ?? null,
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
      status: true, inspection_result: true, test_result: true, items: true, official_quotation_id: true, pickup_at: true, collect_from: true, return_home: true,
      provider_members: { select: { providers: { select: { name: true } } } },
      booked_quote: { select: { items: true } },
      repair_requests: { select: {
        device_description: true, symptoms: true, service_mode: true, visit_address: true, serial_number: true, intake_note: true, contact_phone: true,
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
      const lines = linesOf(a.items).filter(l => !l.trip);
      const work = lines.length ? lines : linesOf(a.booked_quote.items);
      return {
        id: a.id, providerId: a.provider_id, startAt: a.start_at, endAt: a.end_at, status: a.visit_status,
        providerName: a.provider_members.providers.name,
        repairOrderId: a.id, repairStatus: a.status,
        device: request.device_description, symptoms: request.symptoms,
        visitAddress: request.service_mode === 'on_site' ? request.visit_address : null,
        serialNumber: request.serial_number, intakeNote: request.intake_note,
        customer: { name: request.users.full_name, phone: request.contact_phone ?? request.users.phone },
        collect: a.collect_from && { from: a.collect_from, to: windowEnd(a.collect_from), returnHome: a.return_home },
        // A free inspection has no price yet, so the technician must name one.
        priced: Boolean(a.official_quotation_id) || linesTotal(a.booked_quote.items) > 0n,
        onSite: request.service_mode === 'on_site', pickupAt: a.pickup_at,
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
    const calls = await customersToCall(this.db, rows.filter(o => providerIds.includes(o.provider_id)).map(o => o.id));
    return rows.map(o => ({ ...this.serializeRepairOrder(o), callCustomer: calls.get(o.id) ?? null,
      // The shop has to reach a customer it is expecting, and whoever fetches the device has to reach them until it is back.
      customer: (o.collect_from || o.status === 'scheduled') && providerIds.includes(o.provider_id)
        ? { name: o.repair_requests.users.full_name, phone: o.repair_requests.contact_phone ?? o.repair_requests.users.phone, device: o.repair_requests.device_description } : null }));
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
    // The customer brought the device after all, so nobody travels and no trip is charged.
    const converted = await tx.repair_orders.updateMany({ where: { id: orderId, trip_fee: { not: null } },
      data: { trip_fee: null, trip_free_from: null, collect_from: null, courier_id: null, return_home: false } });
    if (converted.count) {
      await tx.repair_requests.updateMany({ where: { repair_orders: { some: { id: orderId } } }, data: { service_mode: 'at_store' } });
    }
  }

  /** `mode` is 'counter' when any member of the shop takes the device in, not only the technician (BR-087). */
  async startInspection(userId: string, orderId: string, dto: ReceiveDeviceDto = {}, mode: 'worker' | 'counter' = 'worker') {
    return withActor(this.db, userId, async tx => {
      const order = await this.loadAuthorizedOrder(tx, userId, orderId, mode);
      if (order.status === 'collected') {
        await tx.repair_orders.update({ where: { id: orderId }, data: { status: 'inspecting', courier_id: null } });
        await this.notifications.notify(order.customer_id, 'device_arrived', `Máy của đơn ${code(orderId)} đã về tới cửa hàng và đang được kiểm tra. Cửa hàng sẽ gọi báo giá.`, orderId, tx);
        return { id: orderId, status: 'inspecting' };
      }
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
      const result = await this.recordInspection(tx, order, dto);
      await this.notifications.notify(
        order.customer_id, 'inspection_completed',
        'Kỹ thuật viên đã hoàn tất kiểm tra và gửi kết quả/báo giá chính thức chờ bạn xác nhận.',
        orderId, tx,
      );
      return result;
    }).catch(e => mapDbError(e, 'Không thể ghi kết quả kiểm tra'));
  }

  /**
   * With the device in hand, the shop calls the customer with the price and the time to collect it, then writes both here.
   * The customer has already answered on the phone, so they press nothing; they are sent what was agreed (BR-093).
   */
  async priceCall(actorId: string, orderId: string, dto: PriceCallDto) {
    return withActor(this.db, actorId, async tx => {
      await lockSubject(tx, null, orderId);
      const order = await this.loadAuthorizedOrder(tx, actorId, orderId, 'counter');
      if (order.status !== 'inspecting') throw new ConflictException('Chỉ báo giá khi đã nhận máy và đang kiểm tra');
      const request = await tx.repair_requests.findUniqueOrThrow({
        where: { id: order.request_id }, select: { service_mode: true, origin: true, contact_phone: true, users: { select: { phone: true } } },
      });
      const reached = dto.answer !== 'unreached';
      if (reached && order.customer_id === actorId) throw new ForbiddenException('Bạn là khách của đơn này nên không tự ghi câu trả lời được');
      if (reached && !request.contact_phone && !request.users.phone && request.origin === 'web' && request.service_mode !== 'on_site') {
        throw new ConflictException('Khách chưa lưu số điện thoại. Hãy chọn "Chưa gọi được" để khách trả lời trên web.');
      }
      const calledAt = dto.calledAt ? new Date(dto.calledAt) : null;
      if (reached && !calledAt) throw new BadRequestException('Hãy gọi khách trước, rồi xác nhận đã nói chuyện và giờ gọi');
      if (calledAt && (calledAt.getTime() > Date.now() + 60_000 || calledAt.getTime() < order.created_at.getTime() - 60_000)) throw new BadRequestException('Giờ gọi khách chưa đúng');
      const home = order.trip_fee !== null && (dto.returnHome ?? order.return_home);
      await tx.repair_orders.update({ where: { id: orderId }, data: { return_home: home, ...(reached ? { called_at: calledAt } : {}) } });
      order.return_home = home;
      const crew = { technicianId: order.technician_user_id };
      const fault = dto.inspectionResult.trim();
      const wrong = request.origin === 'web' ? 'Nếu không đúng, hãy gửi khiếu nại trong đơn sửa.' : 'Nếu không đúng, hãy báo cửa hàng.';
      if (dto.answer === 'declined') {
        await tx.repair_orders.update({ where: { id: orderId }, data: { inspection_result: fault } });
        const closed = await declineRepair(tx, order);
        await this.notifications.notifyShop(order.provider_id, 'quote_declined',
          `Khách không sửa đơn ${code(orderId)}. Hãy trả máy, không thu phí kiểm tra.`, orderId, tx, crew);
        await this.notifications.notify(order.customer_id, 'price_declined',
          `Cửa hàng đã ghi nhận bạn không sửa đơn ${code(orderId)}. ${home ? 'Cửa hàng sẽ hẹn giờ mang máy trả' : 'Mời bạn nhận lại máy'}${order.trip_fee !== null ? `, miễn phí kiểm tra, phí đi lại ${money(closed.total)}` : closed.total ? '' : ', không mất phí kiểm tra'}. Nếu không đúng, hãy báo cửa hàng.`, orderId, tx);
        return { id: orderId, ...closed };
      }
      const pickupAt = request.service_mode !== 'on_site' ? await this.pickupTime(tx, order.provider_id, dto.pickupAt) : null;
      const { officialQuotationId } = await this.recordInspection(tx, order, dto);
      await tx.repair_orders.update({ where: { id: orderId }, data: { pickup_at: pickupAt } });
      const { items, warranty_terms } = await tx.quotations.findUniqueOrThrow({
        where: { id: officialQuotationId ?? order.official_quotation_id ?? order.quotation_id }, select: { items: true, warranty_terms: true },
      });
      const travel = tripTotal(withTrips(linesOf(items), order));
      const terms = `${fault}. Giá ${(asMoney(linesTotal(items)) ?? 0).toLocaleString('vi-VN')} đ${travel ? `, phí đi lại ${money(travel)}` : ''}${pickupAt ? `, hẹn ${home ? 'mang máy trả' : 'lấy máy'} ${vietnamTime(pickupAt)}` : ''}${warranty_terms === NO_CARE_WARRANTY ? '. ' + NO_CARE_WARRANTY : ''}`;
      if (dto.answer === 'unreached') {
        await this.notifications.notify(order.customer_id, 'inspection_completed',
          `Cửa hàng gọi bạn chưa được về đơn ${code(orderId)}: ${terms}. Bạn mở Đơn hàng để đồng ý hoặc từ chối, hoặc chờ cửa hàng gọi lại.`, orderId, tx);
        return { id: orderId, status: 'awaiting_approval', officialQuotationId };
      }
      const approved = await this.applyApproval(tx, { ...order, status: 'awaiting_approval', pickup_at: pickupAt });
      await this.notifications.notifyShop(order.provider_id, 'quote_approved',
        `Khách đã đồng ý giá đơn ${code(orderId)} qua điện thoại. Bắt đầu sửa được${pickupAt ? `, hẹn trả máy ${vietnamTime(pickupAt)}` : ''}.`, orderId, tx, crew);
      await this.notifications.notify(order.customer_id, 'price_agreed',
        `Cửa hàng đã chốt với bạn đơn ${code(orderId)}: ${terms}. Cửa hàng bắt đầu sửa. ${wrong}`, orderId, tx);
      return approved;
    }).catch(e => mapDbError(e, 'Không thể ghi giá đã báo khách'));
  }

  private async pickupTime(tx: Tx, providerId: string, value?: string) {
    if (!value) throw new BadRequestException('Hãy ghi giờ hẹn khách tới lấy máy');
    const at = new Date(value);
    if (at <= new Date()) throw new BadRequestException('Giờ lấy máy phải ở tương lai');
    if (at.getTime() > Date.now() + 90 * 86_400_000) throw new BadRequestException('Giờ lấy máy chỉ trong 90 ngày tới');
    const { opening_hours } = await tx.providers.findUniqueOrThrow({ where: { id: providerId }, select: { opening_hours: true } });
    if (nextOpening(at, shopHours(opening_hours)) > at) throw new BadRequestException('Giờ lấy máy phải trong giờ mở cửa của cửa hàng');
    return at;
  }

  /** Saves the fault and, when there is one, the price. The repair then waits for the customer's answer. */
  private async recordInspection(tx: Tx, order: OrderRow, dto: InspectRepairOrderDto) {
    const orderId = order.id;
    let officialQuoteId: string | null = null;
    if (!dto.officialQuote && !order.official_quotation_id
      && linesTotal((await tx.quotations.findUniqueOrThrow({ where: { id: order.quotation_id }, select: { items: true } })).items) === 0n) {
      throw new BadRequestException('Máy này chưa có giá. Hãy nhập báo giá cho khách.');
    }
    if (dto.officialQuote) {
      const asked = new Date(dto.officialQuote.expiresAt);
      if (Number.isNaN(asked.getTime()) || asked <= new Date()) {
        throw new BadRequestException('Thời hạn báo giá chính thức phải ở tương lai');
      }
      // The device is in the shop, so the price holds for as long as the customer may still answer (BR-092).
      const expiresAt = new Date(Math.max(asked.getTime(), Date.now() + ANSWER_DAYS * 86_400_000));
      await tx.quotations.updateMany({
        where: { request_id: order.request_id, provider_id: order.provider_id, kind: { not: 'change' }, status: 'sent' }, data: { status: 'expired' },
      });
      const items = quoteLines(dto.officialQuote.items);
      const official = await tx.quotations.create({
        data: {
          request_id: order.request_id, provider_id: order.provider_id,
          version: await nextVersion(tx, order.request_id, order.provider_id), kind: 'official', status: 'sent',
          items, terms: dto.officialQuote.terms.trim(),
          warranty_terms: careOnly(linesOf(items as Prisma.JsonValue)) ? NO_CARE_WARRANTY : dto.officialQuote.warrantyTerms.trim(),
          duration_minutes: dto.officialQuote.durationMinutes, expires_at: expiresAt,
        },
      });
      officialQuoteId = official.id;
    }
    await tx.repair_orders.update({
      where: { id: orderId },
      data: { inspection_result: dto.inspectionResult.trim(), status: 'awaiting_approval' },
    });
    return { id: orderId, status: 'awaiting_approval', officialQuotationId: officialQuoteId };
  }

  /** What both sides sign when the device changes hands (BR-089). */
  async receipt(userId: string, orderId: string) {
    const order = await this.loadAuthorizedOrder(this.db, userId, orderId, 'any');
    const [taken] = await this.db.$queryRaw<{ at: Date; name: string | null }[]>`
      SELECT a.created_at AS at, u.full_name AS name FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id
      WHERE a.entity='repair_orders' AND a.after_values->>'id'=${orderId} AND a.after_values->>'status' IN ('collected','inspecting')
      ORDER BY a.created_at LIMIT 1`;
    if (!taken) throw new ConflictException('Cửa hàng chưa nhận máy của đơn này');
    const [photos] = await this.db.$queryRaw<{ count: number }[]>`SELECT coalesce(cardinality(device_photos),0) AS count FROM repair_orders WHERE id=${orderId}::uuid`;
    const { repair_requests: request, booked_quote: { providers: shop }, provider_members: technician } = await this.db.repair_orders.findUniqueOrThrow({
      where: { id: orderId }, select: {
        repair_requests: { include: { users: { select: { full_name: true, phone: true } } } },
        booked_quote: { select: { providers: { select: { name: true, address_line: true, city: true, hotline: true } } } },
        provider_members: { select: { users: { select: { full_name: true } } } },
      },
    });
    return {
      code: code(orderId), receivedAt: taken.at, receivedBy: taken.name, technician: technician.users.full_name,
      shop: { name: shop.name, address: fullAddress(shop), hotline: shop.hotline },
      customer: { name: request.users.full_name, phone: request.contact_phone ?? request.users.phone },
      collectedFrom: order.collect_from ? request.visit_address : null, photos: photos.count,
      device: request.device_description, serialNumber: request.serial_number, condition: request.intake_note,
      symptoms: request.symptoms.replace(BOOKING_MARKS, ''),
      scheduledAt: request.origin === 'web' ? order.collect_from ?? order.start_at : null,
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
    if (request.service_mode !== 'at_store') throw new ConflictException(request.service_mode === 'pickup' ? 'Lịch lấy máy tận nơi: hãy ghi ở mục Lấy, trả máy' : 'Lịch sửa tận nơi: quản lý hủy lịch hoặc hẹn lại với khách');
    if (await tx.orders.count({ where: { repair_order_id: orderId } })) throw new ConflictException('Lịch này kèm đơn linh kiện. Hãy xử lý ở mục Đơn linh kiện');
  }

  // Ends a visit without acceptance: free the technician and leave only a payable total, if any.
  async approveOfficial(customerId: string, orderId: string, dto: ApproveOfficialDto, actorId = customerId) {
    return withActor(this.db, actorId, async tx => {
      await lockSubject(tx, null, orderId);
      const order = await this.loadAuthorizedOrder(tx, customerId, orderId, 'customer');
      if (order.status !== 'awaiting_approval') {
        throw new ConflictException('Đơn không ở trạng thái chờ duyệt báo giá chính thức');
      }
      if (!dto.approved) {
        await this.notifications.notifyShop(order.provider_id, 'quote_declined',
          `Khách không sửa tiếp đơn ${code(orderId)}. Hãy trả máy, không thu phí kiểm tra.`, orderId, tx,
          { technicianId: order.technician_user_id });
        return { id: orderId, ...await declineRepair(tx, order) };
      }
      const approved = await this.applyApproval(tx, order, dto.quotationId);
      await this.notifications.notifyShop(order.provider_id, 'quote_approved',
        `Khách đã duyệt giá đơn ${code(orderId)}. Bắt đầu sửa được.`, orderId, tx,
        { technicianId: order.technician_user_id });
      return approved;
    }).catch(e => mapDbError(e, 'Không thể duyệt báo giá chính thức'));
  }

  /** Turns the latest price into the agreed one and lets the repair start. */
  private async applyApproval(tx: Tx, order: OrderRow, quotationId?: string) {
    const orderId = order.id;
    let lines = linesOf(order.items).filter(l => !l.trip);
    const official = await tx.quotations.findFirst({
      where: { request_id: order.request_id, provider_id: order.provider_id, kind: 'official', status: 'sent' },
      orderBy: { version: 'desc' },
    });
    const chosenQuoteId = official?.id ?? order.official_quotation_id ?? order.quotation_id;
    if (quotationId && quotationId !== chosenQuoteId) {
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
      data: {
        official_quotation_id: chosenQuoteId, status: 'repairing', items: toLines(withTrips(lines, order)),
        // An answer that came after the promised hour leaves that promise empty.
        ...(order.pickup_at && order.pickup_at <= new Date() ? { pickup_at: null } : {}),
      },
    });
    return { id: orderId, status: 'repairing', officialQuotationId: chosenQuoteId };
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
        const closed = await closeVisit(tx, order.id, linesOf(order.items));
        return { id: cr.id, status: nextCrStatus, repairOrderStatus: closed.status, total: closed.total, paymentId: closed.paymentId };
      }
      const nextOrderStatus = 'repairing';
      await tx.repair_orders.update({ where: { id: order.id }, data: {
        status: nextOrderStatus,
        ...(dto.approved ? { items: toLines(withTrips([...linesOf(order.items), ...linesOf(cr.items).map(l => ({ ...l, change_id: cr.id }))], order)) } : {}),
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
      if (order.return_home) await this.notifications.notifyShop(order.provider_id, 'return_ready',
        `Đơn ${code(orderId)} đã sửa xong. Hãy gọi khách và phân người mang máy trả.`, orderId, tx, { actorId: userId });
      await this.notifications.notify(
        order.customer_id, 'ready_for_acceptance',
        `Máy đã sửa và chạy thử xong. ${order.return_home ? 'Cửa hàng sẽ gọi rồi mang máy tới trả bạn.' : 'Mời bạn tới nhận.'}`,
        orderId, tx,
      );
      return { id: orderId, status: 'awaiting_acceptance' };
    });
  }

  async completeByCustomer(customerId: string, orderId: string, dto: CompleteRepairDto, actorId = customerId) {
    if (!dto.accepted && !dto.reason?.trim()) throw new BadRequestException('Hãy ghi máy còn lỗi gì để cửa hàng xử lý');
    return withActor(this.db, actorId, async tx => {
      await this.lockWithParts(tx, orderId);
      const order = await this.loadAuthorizedOrder(tx, customerId, orderId, 'customer');
      if (order.status !== 'awaiting_acceptance') {
        throw new ConflictException('Đơn không ở trạng thái chờ nghiệm thu');
      }
      const crew = { technicianId: order.technician_user_id };
      if (order.trip_fee !== null && !order.test_result) throw new ConflictException('Máy này không sửa, chỉ chờ trả lại');
      if (dto.accepted && order.return_home) throw new ConflictException('Bạn thanh toán sau khi nhân viên mang máy tới');
      if (!dto.accepted) {
        await tx.repair_orders.update({ where: { id: orderId }, data: { status: 'repairing', courier_id: null } });
        await this.notifications.notifyShop(order.provider_id, 'repair_rework',
          `Khách chưa nghiệm thu đơn ${code(orderId)}: ${dto.reason!.trim()}`, orderId, tx, crew);
        return { id: orderId, status: 'repairing' };
      }
      const { total, due } = await this.accept(tx, order);
      const finalStatus = due ? 'awaiting_settlement' : 'completed';
      await this.notifications.notifyShop(order.provider_id, 'repair_accepted',
        `Khách đã nghiệm thu đơn ${code(orderId)}.${finalStatus === 'awaiting_settlement' ? ` Cần thu ${(asMoney(total) ?? 0).toLocaleString('vi-VN')} đ.` : ''}`,
        orderId, tx, crew);
      return { id: orderId, status: finalStatus, total: asMoney(total) ?? 0,
        paymentId: due?.id ?? order.payments.find(p => p.status === 'paid')?.id ?? null };
    }).catch(e => mapDbError(e, 'Không thể nghiệm thu đơn sửa chữa'));
  }

  /** A repair may come with parts bought in the same checkout. Those are locked first, like every other writer does. */
  async lockWithParts(tx: Tx, orderId: string) {
    const bundle = await tx.orders.findFirst({ where: { repair_order_id: orderId }, select: { checkout_group_id: true } });
    if (bundle) await lockSubject(tx, bundle.checkout_group_id);
    await lockSubject(tx, null, orderId);
  }

  /** Closes the work. With nothing left to pay it also completes the repair; otherwise it returns the payment due. */
  async accept(tx: Tx, order: OrderRow) {
    const total = linesTotal(order.items);
    const owed = total > 0n && !order.payments.some(p => p.status === 'paid');
    await tx.repair_orders.update({
      where: { id: order.id },
      data: { accepted_at: new Date(), status: owed ? 'awaiting_settlement' : 'completed', visit_status: 'completed' },
    });
    const due = owed ? await tx.payments.create({
      data: { repair_order_id: order.id, method: 'cash', amount: total, status: 'unpaid' },
    }) : null;
    if (!due) await issueRepairWarranty(tx, order.id, order.customer_id);
    // The part was fitted at the shop, so accepting the work is also receiving the part (BR-051).
    const part = await tx.orders.findFirst({ where: { repair_order_id: order.id, customer_id: order.customer_id } });
    if (part && ['confirmed', 'processing', 'shipping', 'delivered'].includes(part.status)) {
      await tx.orders.update({ where: { id: part.id }, data: { status: 'completed' } });
      await issueOrderWarranties(tx, part.id, order.customer_id);
    }
    return { total, due };
  }

  /** Chooses who carries the device back, and charges or drops that trip. */
  async setReturn(tx: Tx, order: OrderRow, home: boolean) {
    const lines = linesOf(order.items);
    const { items } = await tx.repair_orders.update({ where: { id: order.id }, data: {
      return_home: home, ...(home ? {} : { courier_id: null }),
      ...(lines.some(l => l.trip) ? { items: toLines(withTrips(lines, { ...order, return_home: home })) } : {}),
    } });
    return { return_home: home, items };
  }

  /** The shop gives the device back and takes the cash in one step, so the customer confirms nothing (BR-091). */
  async handOver(userId: string, orderId: string) {
    return withActor(this.db, userId, async tx => {
      await this.lockWithParts(tx, orderId);
      const order = await this.loadAuthorizedOrder(tx, userId, orderId, 'counter');
      if (order.customer_id === userId) throw new ForbiddenException('Bạn không thể tự giao máy cho mình');
      if (order.status !== 'awaiting_acceptance') throw new ConflictException('Chỉ giao máy khi đã sửa và chạy thử xong');
      // The customer came to collect it, so nobody brings it back.
      if (order.return_home) Object.assign(order, await this.setReturn(tx, order, false));
      const { total, due } = await this.accept(tx, order);
      if (due) {
        await assertProviderMember(tx, order.provider_id, userId, ['owner', 'manager']);
        await recordCash(tx, due);
        await tx.repair_orders.update({ where: { id: orderId }, data: { status: 'completed' } });
        await issueRepairWarranty(tx, orderId, order.customer_id);
      }
      await this.notifications.notify(order.customer_id, 'repair_handed_over',
        `Cửa hàng đã giao máy${due ? ` và thu ${(asMoney(total) ?? 0).toLocaleString('vi-VN')} đ tiền mặt` : ''} cho đơn ${code(orderId)}. Nếu không đúng, hãy gửi khiếu nại trong đơn sửa.`,
        orderId, tx);
      return { id: orderId, status: 'completed', total: asMoney(total) ?? 0, paymentId: due?.id ?? null };
    }).catch(e => mapDbError(e, 'Không thể giao máy'));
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
