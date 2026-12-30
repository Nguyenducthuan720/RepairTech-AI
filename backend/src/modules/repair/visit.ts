import { ConflictException } from '@nestjs/common';
import { toLines } from '../../middleware/lines';
import type { Tx } from '../../middleware/transaction.helper';
import type { NotificationsService } from '../notifications/notifications.module';
import { vietnamTime } from './booking-window';

export const INSPECTION_MINUTES = 30;
/** How long past the hour a customer is still expected. */
export const LATE_MINUTES = 30;
const KEEP_DAYS = 30;

export async function nextVersion(tx: Tx, requestId: string, providerId: string) {
  const { _max } = await tx.quotations.aggregate({ where: { request_id: requestId, provider_id: providerId }, _max: { version: true } });
  return (_max.version ?? 0) + 1;
}

/** Everyone who gives out a technician's time at this shop waits here, so a booking and the counter cannot take the same person. */
export const lockCounter = (tx: Tx, providerId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'counter:' + providerId}, 0))`;

/** The quote behind a visit whose price is not known yet: a free inspection. The real price follows it (BR-086). */
export async function freeInspection(tx: Tx, requestId: string, providerId: string, startAt: Date, terms: string) {
  const quote = await tx.quotations.create({ data: {
    request_id: requestId, provider_id: providerId, version: await nextVersion(tx, requestId, providerId),
    kind: 'preliminary', status: 'draft', terms, warranty_terms: 'Theo báo giá chính thức',
    duration_minutes: INSPECTION_MINUTES, expires_at: new Date(startAt.getTime() + KEEP_DAYS * 86_400_000),
    items: toLines([{ kind: 'labor', description: 'Kiểm tra máy', product_id: null, unit_price: 0, quantity: 1 }]),
  } });
  await tx.quotations.update({ where: { id: quote.id }, data: { status: 'sent' } });
  await tx.quotations.update({ where: { id: quote.id }, data: { status: 'accepted' } });
  return quote.id;
}

/** The technician free for the whole slot, the one with the fewest visits that day first. */
export async function freeTechnician(tx: Tx, providerId: string, startAt: Date, endAt: Date) {
  const technicians = await tx.provider_members.findMany({
    where: { provider_id: providerId, active: true, technician_active: true }, select: { technician_id: true, user_id: true },
  });
  const near = await tx.repair_orders.findMany({
    where: { technician_user_id: { in: technicians.map(t => t.user_id) }, visit_status: { in: ['scheduled', 'in_progress'] },
      start_at: { lt: new Date(startAt.getTime() + 43_200_000) }, end_at: { gt: new Date(startAt.getTime() - 43_200_000) } },
    select: { technician_user_id: true, start_at: true, end_at: true },
  });
  const [free] = technicians.map(t => ({ ...t, visits: near.filter(v => v.technician_user_id === t.user_id) }))
    .filter(t => !t.visits.some(v => v.start_at < endAt && v.end_at > startAt)).sort((a, b) => a.visits.length - b.visits.length);
  if (!free) throw new ConflictException('Giờ này vừa kín chỗ. Hãy chọn giờ khác.');
  return free;
}

/** The customer did not come. The hour goes back and the request stays, so another one can be picked (BR-088). */
export async function markMissed(tx: Tx, notifications: NotificationsService, orderId: string) {
  const changed = await tx.repair_orders.updateMany({
    where: { id: orderId, visit_status: 'scheduled' }, data: { visit_status: 'cancelled', status: 'cancelled', missed_at: new Date() },
  });
  if (!changed.count) return false;
  const order = await tx.repair_orders.findUniqueOrThrow({ where: { id: orderId } });
  await tx.repair_requests.updateMany({ where: { id: order.request_id, status: 'scheduled' }, data: { status: 'quoted' } });
  await notifications.notify(order.customer_id, 'visit_missed',
    `Bạn chưa mang máy tới lịch hẹn ${vietnamTime(order.start_at)}. Không mất phí, bạn chọn giờ khác trong mục Đơn hàng.`, orderId, tx);
  return true;
}
