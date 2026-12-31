import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { linesOf, toLines } from '../../middleware/lines';
import { asMoney, assertProviderMember, mapDbError, Tx, withActor } from '../../middleware/transaction.helper';
import { PrismaService } from '../../prisma/prisma.module';
import { lockSubject, recordCash } from '../commerce/settlement';
import { NotificationsService } from '../notifications/notifications.module';
import { cleanSerial, code, issueRepairWarranty, OrderRow, RepairService } from './repair.service';
import { CollectDeviceDto, DeliverDeviceDto } from './repair.dto';
import { freeWindows, money, takeWindow, windowEnd, windowText, withTrips } from './trips';
import { lockCounter } from './visit';

export type Photo = { buffer: Buffer };
const MAX_PHOTOS = 4;
const isPicture = (b: Buffer) => b.length > 12 && (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
  || b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  || b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP');
export const pictureType = (b: Buffer) => b[0] === 0xff ? 'image/jpeg' : b[0] === 0x89 ? 'image/png' : 'image/webp';

/** The device is ready to go back, whether it was repaired or not. */
const waitsForReturn = (o: OrderRow) => o.status === 'awaiting_acceptance' && o.return_home;

/** Technicians without another position work from their own list, which has no trips. */
const BENCH_ONLY = { member_role: 'staff', technician_active: true };

/** Fetching a device from the customer and bringing it back (BR-103 to BR-107). */
@Injectable()
export class TripsService {
  constructor(
    private readonly db: PrismaService,
    private readonly repair: RepairService,
    private readonly notifications: NotificationsService,
  ) {}

  async windows(providerId: string, date: string) {
    const shop = await this.db.providers.findFirst({ where: { id: providerId, status: 'verified', is_service: true } });
    if (!shop) throw new NotFoundException('Không tìm thấy đơn vị sửa chữa đã xác minh');
    if (Number.isNaN(new Date(`${date}T00:00:00+07:00`).getTime())) throw new BadRequestException('Ngày không hợp lệ');
    const found = shop.pickup_areas.length ? await freeWindows(this.db, shop, date) : [];
    return { date, windows: found.map(w => ({ from: w.from, to: windowEnd(w.from) })) };
  }

  /** Names only: a clerk has to pick a colleague but may not read the staff list. */
  async couriers(actorId: string, providerId: string) {
    await assertProviderMember(this.db, providerId, actorId);
    const rows = await this.db.provider_members.findMany({
      where: { provider_id: providerId, active: true, NOT: BENCH_ONLY }, select: { user_id: true, users: { select: { full_name: true } } },
    });
    return rows.map(m => ({ userId: m.user_id, fullName: m.users.full_name })).sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi'));
  }

  /** Works for both ways. The shop has phoned the customer to confirm the address and time first. */
  async assign(actorId: string, orderId: string, userId: string) {
    return this.change(actorId, orderId, async (tx, order) => {
      const collecting = order.status === 'scheduled';
      if (!collecting && !waitsForReturn(order)) throw new ConflictException('Đơn này không có chuyến nào cần người đi');
      if (collecting && order.missed_at) throw new ConflictException('Lần trước không gặp khách. Hãy chọn khung giờ mới trước');
      if (order.customer_id === userId) throw new ConflictException('Khách của đơn không thể tự đi lấy máy cho cửa hàng');
      const courier = await assertProviderMember(tx, order.provider_id, userId).catch(() => { throw new BadRequestException('Người này không thuộc cửa hàng'); });
      if (courier.member_role === BENCH_ONLY.member_role && courier.technician_active) throw new BadRequestException('Kỹ thuật viên ở lại sửa máy. Hãy chọn nhân viên hoặc quản lý');
      const { full_name } = await tx.users.findUniqueOrThrow({ where: { id: courier.user_id }, select: { full_name: true } });
      await tx.repair_orders.update({ where: { id: orderId }, data: { courier_id: userId } });
      const what = collecting ? `tới lấy máy từ ${windowText(order.collect_from!)}` : 'mang máy tới trả';
      if (userId !== actorId) await this.notifications.notify(userId, 'trip_assigned', `Bạn được phân ${what}, đơn ${code(orderId)}.`, orderId, tx);
      await this.notifications.notify(order.customer_id, 'courier_assigned', `${full_name} của cửa hàng sẽ ${what}. Mã đơn ${code(orderId)}.`, orderId, tx);
      return { id: orderId, courier: { id: userId, name: full_name } };
    });
  }

  /** The customer or the shop picks another window, also after nobody was at home (BR-106). */
  async changeWindow(actorId: string, orderId: string, from: Date) {
    return withActor(this.db, actorId, async tx => {
      const { provider_id } = await this.repair.loadAuthorizedOrder(tx, actorId, orderId, 'any');
      await lockCounter(tx, provider_id);
      await lockSubject(tx, null, orderId);
      const order = await this.repair.loadAuthorizedOrder(tx, actorId, orderId, 'any');
      if (order.status !== 'scheduled' || !order.collect_from) throw new ConflictException('Chỉ đổi được giờ khi máy chưa được lấy');
      const shop = await tx.providers.findUniqueOrThrow({ where: { id: provider_id } });
      const slot = await takeWindow(tx, shop, from, orderId);
      await tx.repair_orders.update({ where: { id: orderId }, data: {
        collect_from: from, start_at: slot.startAt, end_at: slot.endAt, technician_id: slot.technicianId, technician_user_id: slot.technicianUserId,
        courier_id: null, missed_at: null,
      } });
      const text = `Giờ lấy máy của đơn ${code(orderId)} đổi thành ${windowText(from)}.`;
      if (actorId !== order.customer_id) await this.notifications.notify(order.customer_id, 'trip_time', text, orderId, tx);
      await this.notifications.notifyShop(provider_id, 'pickup_requested', `${text} Hãy phân người đi lấy.`, orderId, tx, { actorId });
      return { id: orderId, collectFrom: from };
    }).catch(e => mapDbError(e, 'Không thể đổi giờ lấy máy'));
  }

  /** At the customer's door: the condition, the serial number and photos protect both sides (BR-104). */
  async collect(actorId: string, orderId: string, dto: CollectDeviceDto, photos: Photo[] = []) {
    if (!photos.length) throw new BadRequestException('Hãy chụp ít nhất một ảnh máy lúc nhận');
    if (photos.length > MAX_PHOTOS) throw new BadRequestException(`Tối đa ${MAX_PHOTOS} ảnh`);
    if (!photos.every(p => isPicture(p.buffer))) throw new BadRequestException('Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP hợp lệ');
    return this.change(actorId, orderId, async (tx, order) => {
      if (order.status !== 'scheduled' || !order.collect_from) throw new ConflictException('Đơn này không chờ lấy máy');
      await this.assertCourier(tx, order, actorId);
      const serial = cleanSerial(dto.serialNumber);
      await tx.repair_requests.update({ where: { id: order.request_id }, data: {
        intake_note: dto.condition.trim(), ...(serial ? { serial_number: serial } : {}),
      } });
      await tx.repair_orders.update({ where: { id: orderId }, data: {
        visit_status: 'in_progress', status: 'collected', missed_at: null, items: toLines(withTrips(linesOf(order.items), order)),
      } });
      await tx.$executeRaw`UPDATE repair_orders SET device_photos=ARRAY[${Prisma.join(photos.map(p => p.buffer))}]::bytea[] WHERE id=${orderId}::uuid`;
      await this.notifications.notify(order.customer_id, 'device_collected',
        `Cửa hàng đã nhận máy của bạn và đang mang về, đơn ${code(orderId)}. Bạn xem phiếu nhận máy và ảnh trong đơn. Nếu bạn chưa giao máy, hãy báo cửa hàng ngay.`, orderId, tx);
      await this.notifications.notifyShop(order.provider_id, 'device_coming', `Đã lấy máy đơn ${code(orderId)}, đang mang về cửa hàng.`, orderId, tx,
        { technicianId: order.technician_user_id, actorId });
      return { id: orderId, status: 'collected' };
    });
  }

  /** Nobody was there. That trip is not charged (BR-106). */
  async notMet(actorId: string, orderId: string) {
    return this.change(actorId, orderId, async (tx, order) => {
      const collecting = order.status === 'scheduled' && Boolean(order.collect_from);
      if (!collecting && !waitsForReturn(order)) throw new ConflictException('Đơn này không có chuyến nào đang đi');
      await this.assertCourier(tx, order, actorId);
      if (collecting && order.collect_from! > new Date()) throw new ConflictException('Chưa tới giờ hẹn lấy máy');
      await tx.repair_orders.update({ where: { id: orderId }, data: { courier_id: null, ...(collecting ? { missed_at: new Date() } : {}) } });
      await this.notifications.notify(order.customer_id, 'trip_missed', collecting
        ? `Cửa hàng đã tới lấy máy nhưng không gặp bạn, đơn ${code(orderId)}. Không mất phí, bạn chọn khung giờ khác trong mục Đơn hàng.`
        : `Cửa hàng đã mang máy tới nhưng không gặp bạn, đơn ${code(orderId)}. Cửa hàng sẽ gọi hẹn lại, không thu thêm phí.`, orderId, tx);
      await this.notifications.notifyShop(order.provider_id, 'trip_failed',
        `Không gặp khách đơn ${code(orderId)}. Hãy gọi khách để hẹn lại.`, orderId, tx, { actorId });
      return { id: orderId };
    });
  }

  async returnMode(actorId: string, orderId: string, home: boolean) {
    return withActor(this.db, actorId, async tx => {
      await lockSubject(tx, null, orderId);
      const order = await this.repair.loadAuthorizedOrder(tx, actorId, orderId, 'any');
      if (order.trip_fee === null) throw new ConflictException('Chỉ đơn cửa hàng tới lấy máy mới được mang trả tận nơi');
      if (['awaiting_settlement', 'completed', 'cancelled'].includes(order.status)) throw new ConflictException('Máy đã được trả');
      if (order.courier_id && order.status === 'awaiting_acceptance') throw new ConflictException('Nhân viên đã nhận chuyến trả máy. Hãy gọi cửa hàng để đổi');
      if (order.return_home !== home) {
        await this.repair.setReturn(tx, order, home);
        const text = `Đơn ${code(orderId)}: ${home ? 'cửa hàng mang máy trả tận nơi' : 'khách tới cửa hàng lấy máy, không tính phí lượt trả'}.`;
        if (actorId === order.customer_id) await this.notifications.notifyShop(order.provider_id, 'return_mode', text, orderId, tx);
        else await this.notifications.notify(order.customer_id, 'trip_time', text, orderId, tx);
      }
      return { id: orderId, returnHome: home };
    });
  }

  /** Cash a clerk took stays open until a manager has counted it (BR-107). */
  async deliver(actorId: string, orderId: string, { payment }: DeliverDeviceDto) {
    return this.change(actorId, orderId, async (tx, order) => {
      if (!waitsForReturn(order)) throw new ConflictException('Đơn này không chờ mang máy trả');
      await this.assertCourier(tx, order, actorId);
      const { total, due } = await this.repair.accept(tx, order);
      const amount = money(asMoney(total) ?? 0);
      let status = due ? 'awaiting_settlement' : 'completed';
      if (due && payment === 'cash') {
        await tx.payments.update({ where: { id: due.id }, data: { taken_by: actorId, taken_at: new Date() } });
        const { member_role } = await assertProviderMember(tx, order.provider_id, actorId);
        if (['owner', 'manager'].includes(member_role)) {
          await recordCash(tx, due);
          await tx.repair_orders.update({ where: { id: orderId }, data: { status: 'completed' } });
          await issueRepairWarranty(tx, orderId, order.customer_id);
          status = 'completed';
        } else {
          await this.notifications.notifyShop(order.provider_id, 'cash_to_confirm',
            `Đã trả máy và thu ${amount} đơn ${code(orderId)}. Quản lý nhận tiền rồi xác nhận.`, orderId, tx, { technicianId: order.technician_user_id, actorId });
        }
      }
      await this.notifications.notify(order.customer_id, 'device_delivered', `Cửa hàng đã trả máy đơn ${code(orderId)}${
        !due ? '' : payment === 'cash' ? ` và thu ${amount} tiền mặt` : `. Bạn thanh toán ${amount} qua VNPAY trong đơn`}. Nếu không đúng, hãy gửi khiếu nại trong đơn sửa.`, orderId, tx);
      return { id: orderId, status };
    });
  }

  async photo(userId: string, orderId: string, index: number) {
    await this.repair.loadAuthorizedOrder(this.db, userId, orderId, 'any');
    const [row] = await this.db.$queryRaw<{ photo: Uint8Array | null }[]>`SELECT device_photos[${index}::int] AS photo FROM repair_orders WHERE id=${orderId}::uuid`;
    if (!row?.photo) throw new NotFoundException('Không có ảnh này');
    return Buffer.from(row.photo);
  }

  /** Any member of the shop may work on trips; the order is locked so two people cannot act at once. */
  private change<T>(actorId: string, orderId: string, work: (tx: Tx, order: OrderRow) => Promise<T>) {
    return withActor(this.db, actorId, async tx => {
      await lockSubject(tx, null, orderId);
      const order = await this.repair.loadAuthorizedOrder(tx, actorId, orderId, 'counter');
      if (order.customer_id === actorId) throw new ForbiddenException('Bạn là khách của đơn này nên không tự làm bước này được');
      if (order.trip_fee === null) throw new ConflictException('Đơn này khách tự mang máy tới');
      return work(tx, order);
    }).catch(e => mapDbError(e, 'Không thể ghi chuyến lấy, trả máy'));
  }

  private async assertCourier(tx: Tx, order: OrderRow, actorId: string) {
    if (!order.courier_id) throw new ConflictException('Hãy phân người đi trước');
    if (order.courier_id !== actorId) await assertProviderMember(tx, order.provider_id, actorId, ['owner', 'manager']);
  }
}
