import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.module';
import { assertNotOwnShop, assertProviderMember, mapDbError, Tx, withActor } from '../../middleware/transaction.helper';
import { toLines } from '../../middleware/lines';
import { NotificationsService } from '../notifications/notifications.module';
import { CounterDecisionDto, IntakeDto } from './repair.dto';
import { cleanSerial, RepairService } from './repair.service';

/** With this many devices already at the counter, a new customer gets a slip and a call back (BR-080). */
export const COUNTER_LIMIT = 10;
const INSPECTION_MINUTES = 30;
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

  /** The customer on a slip came back with the device. */
  async receiveTicket(actorId: string, providerId: string, requestId: string) {
    return withActor(this.db, actorId, async tx => {
      await this.assertCounter(tx, providerId, actorId);
      const request = await tx.repair_requests.findFirst({
        where: { id: requestId, awaiting_callback: true, status: 'requested', recipient_ids: { has: providerId } },
      });
      if (!request) throw new NotFoundException('Phiếu này đã được xử lý hoặc không thuộc cửa hàng');
      await tx.repair_requests.update({ where: { id: requestId }, data: { awaiting_callback: false } });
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

  /** Records what a counter customer said in person. The audit log names the staff member, and the customer is told. */
  async decide(actorId: string, orderId: string, dto: CounterDecisionDto) {
    const order = await this.db.repair_orders.findUnique({
      where: { id: orderId },
      include: { repair_requests: { select: { origin: true } }, changes: { where: { status: 'sent' }, select: { id: true } } },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn sửa chữa');
    await assertProviderMember(this.db, order.provider_id, actorId);
    if (order.repair_requests.origin !== 'counter') {
      throw new ForbiddenException('Đơn đặt trên web do khách tự quyết định trong tài khoản của mình');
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
    await this.notifications.notify(customer, 'counter_decision',
      `Cửa hàng đã ghi nhận tại quầy: ${COUNTER_TEXT[dto.action]} (đơn #${orderId.slice(0, 8).toUpperCase()}). Nếu không đúng, hãy báo cửa hàng.`, orderId);
    return result;
  }

  private async assertCounter(tx: Tx, providerId: string, actorId: string) {
    const { providers: shop } = await assertProviderMember(tx, providerId, actorId);
    if (shop.status !== 'verified') throw new ForbiddenException('Đơn vị dịch vụ chưa được xác minh');
    if (!shop.is_service) {
      throw new BadRequestException('Cửa hàng chưa đăng ký dịch vụ sửa chữa');
    }
    // One counter at a time, so two clerks cannot both take the last place or the same technician.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'counter:' + providerId}, 0))`;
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

    const quote = await tx.quotations.create({ data: {
      request_id: requestId, provider_id: providerId, version: 1, kind: 'preliminary', status: 'draft',
      terms: 'Nhận máy tại quầy để kiểm tra. Miễn phí kiểm tra nếu khách không sửa.', warranty_terms: 'Theo báo giá chính thức',
      duration_minutes: INSPECTION_MINUTES, expires_at: new Date(next.start + 30 * 86_400_000),
      items: toLines([{ kind: 'labor', description: 'Kiểm tra máy', product_id: null, unit_price: 0, quantity: 1 }]),
    } });
    await tx.quotations.update({ where: { id: quote.id }, data: { status: 'sent' } });
    await tx.quotations.update({ where: { id: quote.id }, data: { status: 'accepted' } });
    const order = await tx.repair_orders.create({ data: {
      quotation_id: quote.id, request_id: requestId, provider_id: providerId, customer_id: customerId,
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
