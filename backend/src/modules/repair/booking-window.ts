import { BadRequestException } from '@nestjs/common';

const MINUTE = 60_000;
const DAY = 1440;
const VIETNAM_OFFSET = 420;
const MAX_DAYS_AHEAD = 90;
/** Bookable hours start every half hour from opening time. */
export const SLOT_STEP_MINUTES = 30;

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

/** Opening periods from a moment onwards, as millisecond pairs. Endless: the caller stops. */
function* openSpans(from: Date, hours: ShopHours) {
  const today = Math.floor((from.getTime() / MINUTE + VIETNAM_OFFSET) / DAY);
  for (let day = today; ; day++) {
    if (!hours.days.has((day + 4) % 7)) continue; // 1970-01-01 was a Thursday
    const start = (day * DAY + hours.open - VIETNAM_OFFSET) * MINUTE;
    const end = (day * DAY + hours.close - VIETNAM_OFFSET) * MINUTE;
    if (end > from.getTime()) yield [Math.max(start, from.getTime()), end];
  }
}

/** The moment itself while the shop is open, otherwise when it opens again. */
export const nextOpening = (at: Date, hours: ShopHours) => new Date(openSpans(at, hours).next().value![0]);

/** When the shop shuts on the day of a visit. */
export const closingAfter = (at: Date, hours: ShopHours) => new Date(openSpans(at, hours).next().value![1]);

export function openMinutesBetween(from: Date, to: Date, hours: ShopHours) {
  let total = 0;
  for (const [start, end] of openSpans(from, hours)) {
    if (start >= to.getTime()) break;
    total += Math.min(end, to.getTime()) - start;
  }
  return total / MINUTE;
}

/** An hour that GET /providers/:id/slots never offers, such as 08:07, would block two slots. */
export function assertOnSlotStep(startAt: Date, hours: ShopHours) {
  if (((startAt.getTime() / MINUTE + VIETNAM_OFFSET) % DAY - hours.open) % SLOT_STEP_MINUTES) {
    throw new BadRequestException('Hãy chọn một giờ trong danh sách giờ trống');
  }
}

const HOLD_MINUTES = DAY;
const HOLD_OPEN_MINUTES = 240;

/** How long stock waits for the shop: 24 hours, and at least four of its opening hours (BR-062). */
export function holdUntil(from: Date, hours: ShopHours) {
  const day = from.getTime() + HOLD_MINUTES * MINUTE;
  let left = HOLD_OPEN_MINUTES * MINUTE;
  for (const [start, end] of openSpans(from, hours)) {
    if (end - start >= left) return new Date(Math.max(day, start + left));
    left -= end - start;
  }
  return new Date(day);
}

export const vietnamTime = (at: Date) => at.toLocaleString('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric',
});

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
