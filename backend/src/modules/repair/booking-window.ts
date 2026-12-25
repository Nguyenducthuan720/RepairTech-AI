import { BadRequestException } from '@nestjs/common';

const MINUTE = 60_000;
const DAY = 1440;
const VIETNAM_OFFSET = 420;
const OPEN = 8 * 60;
const CLOSE = 18 * 60;
const MAX_DAYS_AHEAD = 90;

// Matches the window offered by GET /providers/:id/slots (08:00-18:00, Asia/Ho_Chi_Minh).
// Pass the quoted duration for a repair visit. Bundles have no quote yet, so any slot length offered there is valid.
export function assertBookableSlot(startAt: Date, endAt: Date, quotedMinutes?: number, now = new Date()) {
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
  const opensAt = (startAt.getTime() / MINUTE + VIETNAM_OFFSET) % DAY;
  // Jobs longer than a working day may run past closing time, but still start during opening hours.
  const lastStart = minutes > CLOSE - OPEN ? CLOSE - 1 : CLOSE - minutes;
  if (opensAt < OPEN || opensAt > lastStart) {
    throw new BadRequestException('Giờ hẹn phải nằm trong khung 08:00–18:00 (giờ Việt Nam)');
  }
}
