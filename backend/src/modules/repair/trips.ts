import { BadRequestException, ConflictException } from '@nestjs/common';
import { Line } from '../../middleware/lines';
import type { Tx } from '../../middleware/transaction.helper';
import { isOpenOn, shopHours, vietnamTime, type ShopHours } from './booking-window';

/** The shop fetches the device within a window this long, so the courier can join several addresses (BR-103). */
export const WINDOW_MINUTES = 120;
export const TRIPS_PER_WINDOW = 3;
/** Time for the shop to phone and send somebody. */
const LEAD_MINUTES = 60;
const INSPECTION = 30;
const MINUTE = 60_000;

type Terms = { trip_fee: bigint | null; trip_free_from: bigint | null; return_home: boolean };
const NAMES = { collect: 'Phí tới lấy máy', return: 'Phí mang máy trả' } as const;

/**
 * Charges the trips made so far: one there, and one back when the customer wants the device returned.
 * They are worked out again whenever the repair total changes, because a large repair makes them free (BR-105).
 */
export function withTrips(lines: Line[], order: Terms): Line[] {
  if (order.trip_fee === null) return lines;
  const work = lines.filter(l => !l.trip);
  const total = work.reduce((sum, l) => sum + BigInt(l.unit_price) * BigInt(l.quantity), 0n);
  const free = order.trip_free_from !== null && total >= order.trip_free_from;
  const trips = order.return_home ? ['collect', 'return'] as const : ['collect'] as const;
  return [...work, ...trips.map(trip => ({
    id: lines.find(l => l.trip === trip)?.id ?? crypto.randomUUID(), kind: 'fee', description: NAMES[trip],
    product_id: null, unit_price: free ? 0 : Number(order.trip_fee), quantity: 1, trip,
  }))];
}

export const tripTotal = (lines: Line[]) => lines.filter(l => l.trip).reduce((sum, l) => sum + l.unit_price * l.quantity, 0);
export const money = (amount: number) => `${amount.toLocaleString('vi-VN')} đ`;
export const windowEnd = (from: Date) => new Date(from.getTime() + WINDOW_MINUTES * MINUTE);
export const windowText = (from: Date) => {
  const [end] = vietnamTime(windowEnd(from)).split(' ');
  return vietnamTime(from).replace(' ', ` đến ${end}, ngày `);
};

/** Windows of one day. The last one leaves time to inspect the device before closing. */
export function dayWindows(date: string, hours: ShopHours) {
  if (!isOpenOn(hours, date)) return [];
  const midnight = new Date(`${date}T00:00:00+07:00`).getTime();
  const starts: Date[] = [];
  for (let m = hours.open; m + WINDOW_MINUTES + INSPECTION <= hours.close; m += WINDOW_MINUTES) starts.push(new Date(midnight + m * MINUTE));
  return starts;
}

/** Windows with room for another trip, each with the technician who inspects the device afterwards. */
export async function freeWindows(tx: Tx, shop: { id: string; opening_hours: unknown }, date: string, exceptOrder?: string) {
  const hours = shopHours(shop.opening_hours);
  const starts = dayWindows(date, hours).filter(s => s.getTime() >= Date.now() + LEAD_MINUTES * MINUTE);
  if (!starts.length) return [];
  const closing = new Date(new Date(`${date}T00:00:00+07:00`).getTime() + hours.close * MINUTE);
  const technicians = await tx.provider_members.findMany({
    where: { provider_id: shop.id, active: true, technician_active: true }, select: { technician_id: true, user_id: true },
  });
  const other = exceptOrder ? { id: { not: exceptOrder } } : {};
  const busy = await tx.repair_orders.findMany({
    where: { ...other, technician_user_id: { in: technicians.map(t => t.user_id) }, visit_status: { in: ['scheduled', 'in_progress'] },
      start_at: { lt: closing }, end_at: { gt: starts[0] } },
    select: { technician_user_id: true, start_at: true, end_at: true },
  });
  const trips = await tx.repair_orders.findMany({
    where: { ...other, provider_id: shop.id, visit_status: 'scheduled', collect_from: { in: starts } }, select: { collect_from: true },
  });
  return starts.flatMap(from => {
    if (trips.filter(t => t.collect_from!.getTime() === from.getTime()).length >= TRIPS_PER_WINDOW) return [];
    for (let t = windowEnd(from).getTime(); t + INSPECTION * MINUTE <= closing.getTime(); t += INSPECTION * MINUTE) {
      const [startAt, endAt] = [new Date(t), new Date(t + INSPECTION * MINUTE)];
      const technician = technicians.find(m => !busy.some(b => b.technician_user_id === m.user_id && b.start_at < endAt && b.end_at > startAt));
      if (technician) return [{ from, startAt, endAt, technicianId: technician.technician_id!, technicianUserId: technician.user_id }];
    }
    return [];
  });
}

/** The caller holds `lockCounter`, so the window found here is still free when it is written. */
export async function takeWindow(tx: Tx, shop: { id: string; opening_hours: unknown }, from: Date, exceptOrder?: string) {
  if (Number.isNaN(from.getTime())) throw new BadRequestException('Khung giờ lấy máy không hợp lệ');
  if (from.getTime() > Date.now() + 90 * 86_400_000) throw new BadRequestException('Chỉ nhận lịch trong 90 ngày tới');
  const date = new Date(from.getTime() + 420 * MINUTE).toISOString().slice(0, 10);
  if (!dayWindows(date, shopHours(shop.opening_hours)).some(s => s.getTime() === from.getTime())) {
    throw new BadRequestException('Hãy chọn một khung giờ lấy máy của cửa hàng');
  }
  const found = (await freeWindows(tx, shop, date, exceptOrder)).find(w => w.from.getTime() === from.getTime());
  if (!found) throw new ConflictException('Khung giờ này vừa kín chỗ. Hãy chọn khung khác.');
  return found;
}
