import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.module';
import { assertNotOwnShop, assertProviderMember, mapDbError, Tx, withActor } from '../../middleware/transaction.helper';
import { NotificationsService } from '../notifications/notifications.module';
import { CounterDecisionDto, IntakeDto, ReceiveDeviceDto } from './repair.dto';
import { customersToCall } from './answers';
import { cleanSerial, RepairService } from './repair.service';
import { freeInspection, INSPECTION_MINUTES, lockCounter } from './visit';

/** With this many devices already at the counter, a new customer gets a slip and a call back (BR-080). */
export const COUNTER_LIMIT = 10;
const MINUTE = 60_000;

/** Devices handed over at the counter, without a booking or an account. */
@Injectable()
export class IntakeService {
  constructor(
    private readonly db: PrismaService,
    private readonly repair: RepairService,
    private readonly notifications: NotificationsService,
  ) {}

  async receive(actorId: string, providerId: string, dto: IntakeDto) {
    return withActor(this.db, actorId, async tx => {
      await this.assertCounter(tx, providerId, actorId);
      const waiting = await this.atCounter(tx, providerId);
      const customerId = await this.customerOf(tx, dto);
      await assertNotOwnShop(tx, [providerId], customerId);
      // Without this, a device booked on the web would get a second order at the counter (BR-087).
      if (!dto.anotherDevice && (await this.search(tx, providerId, dto.phone)).some(m => m.next !== 'in_shop')) {
        throw new ConflictException('Khách này đang có lịch hẹn hoặc yêu cầu chờ nhận máy. Hãy tìm theo số điện thoại rồi nhận máy từ đó.');
      }
      const queued = waiting >= COUNTER_LIMIT;
      const request = await tx.repair_requests.create({ data: {
        customer_id: customerId, device_description: dto.deviceDescription.trim(), symptoms: dto.symptoms.trim(),
        city: (await tx.providers.findUniqueOrThrow({ where: { id: providerId }, select: { city: true } })).city,
        origin: 'counter', customer_group: dto.customerGroup, serial_number: cleanSerial(dto.serialNumber),
        intake_note: dto.condition?.trim() || null, awaiting_callback: queued,
        recipient_ids: [providerId], received_ids: [providerId],
      } });
      const base = { requestId: request.id, ticket: 'PT-' + request.id.slice(0, 8).toUpperCase(), waiting, queued };
      if (queued) {
        await this.notifications.notifyShop(providerId, 'intake_callback',
          `Phiếu ${base.ticket}: ${dto.fullName.trim()} để lại ${request.device_description}, cần gọi lại sớm.`, request.id, tx, { actorId });
        return { ...base, repairOrderId: null };
      }
      return { ...base, repairOrderId: await this.openVisit(tx, request.id, providerId, customerId) };
    }).catch(e => mapDbError(e, 'Không thể tiếp nhận máy'));
  }

  /** Finds what this customer already has at the shop, by phone, booking code or slip code (BR-087). */
  async find(actorId: string, providerId: string, query: string) {
    await assertProviderMember(this.db, providerId, actorId);
    return this.search(this.db, providerId, query);
  }

  private search(tx: Tx, providerId: string, query: string) {
    const digits = query.replace(/\D/g, '');
    const phone = /^[\d\s+().-]+$/.test(query.trim()) && digits.length >= 9 ? digits.slice(-9) : null;
    const code = query.trim().replace(/^(#|PT-)/i, '').toLowerCase();
    if (!phone && !/^[0-9a-f]{8}$/.test(code)) {
      throw new BadRequestException('Hãy nhập đủ số điện thoại, hoặc mã hẹn 8 ký tự');
    }
    return tx.$queryRaw<{
      requestId: string; repairOrderId: string | null; next: 'receive' | 'convert' | 'in_shop'; status: string; device: string; symptoms: string
      serialNumber: string | null; startAt: Date | null; name: string; phone: string | null; onSite: boolean; pickup: boolean
    }[]>`
      SELECT r.id AS "requestId", o.id AS "repairOrderId", r.device_description AS device,
        regexp_replace(r.symptoms, '^\\[[A-Z_]+\\]\\s*', '') AS symptoms, r.serial_number AS "serialNumber",
        o.start_at AS "startAt", u.full_name AS name, coalesce(r.contact_phone, u.phone) AS phone, r.service_mode='on_site' AS "onSite", r.service_mode='pickup' AS "pickup", coalesce(o.status, r.status) AS status,
        CASE WHEN o.id IS NULL THEN 'convert' WHEN o.status='scheduled' THEN 'receive' ELSE 'in_shop' END AS next
      FROM repair_requests r JOIN users u ON u.id=r.customer_id
      LEFT JOIN repair_orders o ON o.request_id=r.id AND o.status NOT IN ('completed','cancelled')
      WHERE ${providerId}::uuid=ANY(r.recipient_ids) AND NOT ${providerId}::uuid=ANY(r.declined_ids)
        AND (o.provider_id=${providerId}::uuid OR (o.id IS NULL AND r.status IN ('requested','quoted')))
        AND (CASE WHEN ${phone}::text IS NULL THEN r.id::text LIKE ${code + '%'} OR o.id::text LIKE ${code + '%'}
          ELSE right(regexp_replace(u.phone, '\\D', '', 'g'), 9)=${phone} OR right(regexp_replace(r.contact_phone, '\\D', '', 'g'), 9)=${phone} END)
      ORDER BY o.start_at NULLS LAST, r.created_at DESC LIMIT 10`;
  }

  /** The customer kept the appointment: any clerk can take the device, the technician may be busy (BR-087). */
  async receiveBooked(actorId: string, providerId: string, orderId: string, dto: ReceiveDeviceDto) {
    const order = await this.db.repair_orders.findFirst({
      where: { id: orderId, provider_id: providerId }, select: { repair_requests: { select: { service_mode: true } } },
    });
    if (!order) throw new NotFoundException('Không tìm thấy lịch hẹn ở cửa hàng này');
    if (order.repair_requests.service_mode === 'on_site') throw new ConflictException('Lịch sửa tận nơi do kỹ thuật viên nhận máy');
    await this.repair.startInspection(actorId, orderId, dto, 'counter');
    return { repairOrderId: orderId };
  }

  /** A customer with a call-back slip, or with a web request that has no hour yet, handed the device over. */
  async receiveTicket(actorId: string, providerId: string, requestId: string, dto: ReceiveDeviceDto = {}) {
    return withActor(this.db, actorId, async tx => {
      await this.assertCounter(tx, providerId, actorId);
      await tx.$queryRaw`SELECT id FROM repair_requests WHERE id=${requestId}::uuid FOR UPDATE`;
      const request = await tx.repair_requests.findFirst({
        where: { id: requestId, status: { in: ['requested', 'quoted'] }, service_mode: 'at_store', recipient_ids: { has: providerId } },
      });
      if (!request || request.declined_ids.includes(providerId)) throw new NotFoundException('Phiếu này đã được xử lý hoặc không thuộc cửa hàng');
      const serial = cleanSerial(dto.serialNumber);
      await tx.repair_requests.update({ where: { id: requestId }, data: {
        awaiting_callback: false, received_ids: [...new Set([...request.received_ids, providerId])],
        ...(serial ? { serial_number: serial } : {}), ...(dto.condition?.trim() ? { intake_note: dto.condition.trim() } : {}),
      } });
      return { requestId, repairOrderId: await this.openVisit(tx, requestId, providerId, request.customer_id) };
    }).catch(e => mapDbError(e, 'Không thể tiếp nhận máy'));
  }

  async closeTicket(actorId: string, providerId: string, requestId: string) {
    return withActor(this.db, actorId, async tx => {
      await this.assertCounter(tx, providerId, actorId);
      const closed = await tx.repair_requests.updateMany({
        where: { id: requestId, awaiting_callback: true, status: 'requested', recipient_ids: { has: providerId } },
        data: { status: 'cancelled', awaiting_callback: false },
      });
      if (!closed.count) throw new NotFoundException('Phiếu này đã được xử lý hoặc không thuộc cửa hàng');
      return { requestId, status: 'cancelled' };
    });
  }

  /** Records what a customer said in person or on the phone. The audit log names the staff member, and the customer is told. */
  async decide(actorId: string, orderId: string, dto: CounterDecisionDto) {
    const order = await this.db.repair_orders.findUnique({
      where: { id: orderId },
      include: { repair_requests: { select: { origin: true } }, changes: { where: { status: 'sent' }, select: { id: true } } },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn sửa chữa');
    await assertProviderMember(this.db, order.provider_id, actorId);
    const byPhone = order.repair_requests.origin !== 'counter';
    if (byPhone) {
      // A web customer may answer here or on the phone, but only they can accept the finished repair online (BR-093).
      const call = ['accept', 'rework'].includes(dto.action) ? undefined : (await customersToCall(this.db, [orderId])).get(orderId);
      if (!call) throw new ForbiddenException('Đơn đặt trên web do khách tự quyết định trong tài khoản của mình');
      if (!call.phone) throw new ConflictException('Khách chưa lưu số điện thoại nên không ghi nhận qua điện thoại được');
    }
    const customer = order.customer_id;
    const change = order.changes[0]?.id;
    const extra = (approved: boolean, stopRepair = false) => {
      if (!change) throw new ConflictException('Đơn không có phát sinh đang chờ duyệt');
      return this.repair.decideChangeRequest(customer, change, { approved, stopRepair }, actorId);
    };
    const actions: Record<CounterDecisionDto['action'], () => Promise<object>> = {
      approve: () => this.repair.approveOfficial(customer, orderId, { approved: true }, actorId),
      decline: () => this.repair.approveOfficial(customer, orderId, { approved: false }, actorId),
      approve_change: () => extra(true),
      decline_change: () => extra(false),
      stop: () => extra(false, true),
      accept: () => this.repair.completeByCustomer(customer, orderId, { accepted: true }, actorId),
      rework: () => this.repair.completeByCustomer(customer, orderId, { accepted: false, reason: dto.reason }, actorId),
    };
    const result = await actions[dto.action]();
    if (byPhone) await withActor(this.db, actorId, tx => tx.repair_orders.update({ where: { id: orderId }, data: { called_at: new Date() } }));
    await this.notifications.notify(customer, byPhone ? 'phone_decision' : 'counter_decision',
      `Cửa hàng đã ghi nhận ${byPhone ? 'qua điện thoại' : 'tại quầy'}: ${COUNTER_TEXT[dto.action]} (đơn #${orderId.slice(0, 8).toUpperCase()}). Nếu không đúng, hãy ${byPhone && dto.action !== 'decline' ? 'gửi khiếu nại trong đơn sửa' : 'báo cửa hàng'}.`, orderId);
    return result;
  }

  private async assertCounter(tx: Tx, providerId: string, actorId: string) {
    const { providers: shop } = await assertProviderMember(tx, providerId, actorId);
    if (shop.status !== 'verified') throw new ForbiddenException('Đơn vị dịch vụ chưa được xác minh');
    if (!shop.is_service) {
      throw new BadRequestException('Cửa hàng chưa đăng ký dịch vụ sửa chữa');
    }
    await lockCounter(tx, providerId);
  }

  private atCounter(tx: Tx, providerId: string) {
    return tx.repair_orders.count({ where: { provider_id: providerId, status: 'inspecting', repair_requests: { origin: 'counter' } } });
  }

  /** Reuses the account with this phone, so the warranty and the history stay in one place. */
  private async customerOf(tx: Tx, dto: IntakeDto) {
    const phone = dto.phone.replace(/[^\d+]/g, '');
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'phone:' + phone.slice(-9)}, 0))`;
    const [known] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM users WHERE right(regexp_replace(phone, '\\D', '', 'g'), 9)=${phone.replace(/\D/g, '').slice(-9)}
        AND status IN ('active','pending') ORDER BY is_walk_in, created_at LIMIT 1`;
    if (known) return known.id;
    // No password and an address that receives nothing: nobody can sign in with it.
    const created = await tx.users.create({ data: {
      email: `khach-${randomUUID()}@tai-quay.invalid`, full_name: dto.fullName.trim(), phone, is_walk_in: true, status: 'pending',
    } });
    return created.id;
  }

  /** A web customer may have chosen a price already. Quotes still waiting for an answer end here, because the device is at this shop. */
  private async agreedQuote(tx: Tx, requestId: string, providerId: string) {
    const chosen = await tx.quotations.findFirst({ where: { request_id: requestId, kind: { not: 'change' }, status: 'accepted' } });
    const valid = chosen && chosen.expires_at > new Date();
    if (valid && chosen.provider_id !== providerId) throw new ConflictException('Khách đã chọn báo giá của cửa hàng khác cho máy này');
    if (chosen && !valid) await tx.quotations.update({ where: { id: chosen.id }, data: { status: 'superseded' } });
    const waiting = { request_id: requestId, kind: { not: 'change' }, status: 'sent' };
    const others = await tx.quotations.findMany({ where: { ...waiting, provider_id: { not: providerId } }, select: { provider_id: true } });
    await tx.quotations.updateMany({ where: waiting, data: { status: 'rejected' } });
    for (const shop of new Set(others.map(q => q.provider_id))) {
      await this.notifications.notifyShop(shop, 'quotation_rejected', 'Khách đã mang máy tới cửa hàng khác.', requestId, tx);
    }
    return valid ? chosen.id : null;
  }

  /** The device is here now: a free inspection with the technician who is free first. */
  private async openVisit(tx: Tx, requestId: string, providerId: string, customerId: string) {
    const technicians = await tx.provider_members.findMany({
      where: { provider_id: providerId, active: true, technician_active: true }, select: { technician_id: true, user_id: true },
    });
    if (!technicians.length) throw new ConflictException('Cửa hàng chưa có kỹ thuật viên để nhận máy');
    const now = new Date();
    const busy = await tx.repair_orders.findMany({
      where: { technician_user_id: { in: technicians.map(t => t.user_id) }, visit_status: { in: ['scheduled', 'in_progress'] }, end_at: { gt: now } },
      select: { technician_user_id: true, start_at: true, end_at: true }, orderBy: { start_at: 'asc' },
    });
    const [next] = technicians.map(t => {
      let start = now.getTime();
      for (const b of busy.filter(b => b.technician_user_id === t.user_id)) {
        if (b.start_at.getTime() >= start + INSPECTION_MINUTES * MINUTE) break;
        start = Math.max(start, b.end_at.getTime());
      }
      return { ...t, start };
    }).sort((a, b) => a.start - b.start);

    const quotationId = await this.agreedQuote(tx, requestId, providerId)
      ?? await freeInspection(tx, requestId, providerId, new Date(next.start), 'Nhận máy tại quầy để kiểm tra. Miễn phí kiểm tra nếu khách không sửa.');
    const order = await tx.repair_orders.create({ data: {
      quotation_id: quotationId, request_id: requestId, provider_id: providerId, customer_id: customerId,
      technician_id: next.technician_id!, technician_user_id: next.user_id,
      start_at: new Date(next.start), end_at: new Date(next.start + INSPECTION_MINUTES * MINUTE), visit_status: 'scheduled',
    } });
    await tx.repair_orders.update({ where: { id: order.id }, data: { visit_status: 'in_progress', status: 'inspecting' } });
    const request = await tx.repair_requests.update({ where: { id: requestId }, data: { status: 'scheduled' } });
    await this.notifications.notify(customerId, 'device_received', `Cửa hàng đã nhận ${request.device_description} tại quầy và đang kiểm tra.`, order.id, tx);
    await this.notifications.notify(next.user_id, 'technician_assigned', `Máy mới nhận tại quầy: ${request.device_description}.`, order.id, tx);
    return order.id;
  }
}

const COUNTER_TEXT: Record<CounterDecisionDto['action'], string> = {
  approve: 'bạn đồng ý sửa', decline: 'bạn không sửa', approve_change: 'bạn duyệt phần phát sinh',
  decline_change: 'bạn không duyệt phát sinh, sửa tiếp theo giá cũ', stop: 'bạn dừng sửa', accept: 'bạn đã kiểm tra và nhận máy',
  rework: 'máy còn lỗi, cửa hàng sửa lại',
};
