import { BadRequestException } from '@nestjs/common';

const MINUTE = 60_000;
const DAY = 1440;
const VIETNAM_OFFSET = 420;
const MAX_DAYS_AHEAD = 90;

/** Opening time and closing time in minutes after midnight, and the open weekdays (0 = Sunday), Vietnam time. */
export type ShopHours = { open: number; close: number; days: Set<number> };

const weekday = (label: string) => /^CN$/i.test(label) ? 7 : /^T[2-7]$/i.test(label) ? Number(label[1]) - 1 : NaN;

/** Reads service_profiles.opening_hours, e.g. {"start":"08:00","end":"19:00","days":"T2-T7"}. Gaps fall back to 08:00-18:00 daily. */
export function shopHours(value: unknown): ShopHours {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const clock = (text: unknown) => {
    const m = typeof text === 'string' && /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  };
  const open = clock(raw.start);
  const close = clock(raw.end);
  const days = new Set<number>();
  for (const part of typeof raw.days === 'string' ? raw.days.split(',') : []) {
    const [from, to = from] = part.split('-').map(s => weekday(s.trim()));
    for (let d = from; d <= to; d++) days.add(d % 7);
  }
  return {
    ...(close > open ? { open, close } : { open: 8 * 60, close: 18 * 60 }),
    days: days.size ? days : new Set([0, 1, 2, 3, 4, 5, 6]),
  };
}

export const isOpenOn = (hours: ShopHours, date: string) => hours.days.has(new Date(date + 'T00:00:00Z').getUTCDay());

const label = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

// Matches the slots offered by GET /providers/:id/slots, which use the shop's own hours (BR-047).
// Pass the quoted duration for a repair visit. Bundles have no quote yet, so any slot length offered there is valid.
export function assertBookableSlot(startAt: Date, endAt: Date, quotedMinutes?: number, now = new Date(), hours = shopHours(null)) {
  const minutes = (endAt.getTime() - startAt.getTime()) / MINUTE;
  if (startAt <= now) throw new BadRequestException('Giờ hẹn phải ở tương lai');
  if (startAt.getTime() > now.getTime() + MAX_DAYS_AHEAD * DAY * MINUTE) {
    throw new BadRequestException(`Chỉ nhận lịch hẹn trong ${MAX_DAYS_AHEAD} ngày tới`);
  }
  if (quotedMinutes !== undefined ? minutes !== quotedMinutes : minutes < 15 || minutes > 480) {
    throw new BadRequestException(quotedMinutes !== undefined
      ? `Lịch hẹn phải dài đúng ${quotedMinutes} phút theo báo giá`
      : 'Lịch lắp đặt phải dài từ 15 đến 480 phút');
  }
  const local = new Date(startAt.getTime() + VIETNAM_OFFSET * MINUTE);
  if (!isOpenOn(hours, local.toISOString().slice(0, 10))) throw new BadRequestException('Cửa hàng nghỉ vào ngày này');
  const opensAt = (startAt.getTime() / MINUTE + VIETNAM_OFFSET) % DAY;
  // Jobs longer than a working day may run past closing time, but still start during opening hours.
  const lastStart = minutes > hours.close - hours.open ? hours.close - 1 : hours.close - minutes;
  if (opensAt < hours.open || opensAt > lastStart) {
    throw new BadRequestException(`Giờ hẹn phải nằm trong giờ mở cửa ${label(hours.open)}–${label(hours.close)} (giờ Việt Nam)`);
  }
}
