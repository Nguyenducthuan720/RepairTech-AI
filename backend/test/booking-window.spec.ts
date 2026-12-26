import { assertBookableSlot, shopHours } from '../src/modules/repair/booking-window';
import { warrantyPeriod } from '../src/modules/repair/repair.service';

describe('Booking window (no database)', () => {
  const now = new Date('2026-12-25T03:00:00Z');
  const check = (start: string, end: string, quoted?: number) =>
    () => assertBookableSlot(new Date(start), new Date(end), quoted, now);

  it('accepts the first and last slot of the Vietnamese working day', () => {
    expect(check('2026-12-26T08:00:00+07:00', '2026-12-26T09:00:00+07:00', 60)).not.toThrow();
    expect(check('2026-12-26T17:00:00+07:00', '2026-12-26T18:00:00+07:00', 60)).not.toThrow();
    expect(check('2026-12-26T08:00:00+07:00', '2026-12-27T08:00:00+07:00', 1440)).not.toThrow();
  });

  it.each([
    ['past', '2020-01-01T09:00:00+07:00', '2020-01-01T10:00:00+07:00', 60],
    ['years long', '2026-12-26T09:00:00+07:00', '2035-01-01T09:00:00+07:00', 60],
    ['shorter than quoted', '2026-12-26T09:00:00+07:00', '2026-12-26T09:30:00+07:00', 60],
    ['too far ahead', '2027-06-01T09:00:00+07:00', '2027-06-01T10:00:00+07:00', 60],
    ['before opening', '2026-12-26T07:30:00+07:00', '2026-12-26T08:30:00+07:00', 60],
    ['past closing', '2026-12-26T17:30:00+07:00', '2026-12-26T18:30:00+07:00', 60],
    ['bundle over 8 hours', '2026-12-26T08:00:00+07:00', '2026-12-26T17:00:00+07:00', undefined],
  ])('rejects a slot that is %s', (_, start, end, quoted) => {
    expect(check(start, end, quoted)).toThrow();
  });
});

describe('Shop opening hours', () => {
  const now = new Date('2026-12-25T03:00:00Z');
  const at = (hours: unknown, start: string, end: string) => () =>
    assertBookableSlot(new Date(start + '+07:00'), new Date(end + '+07:00'), 60, now, shopHours(hours));
  const shop = { start: '08:30', end: '19:00', days: 'T2-T7' };

  it('follows the hours and weekdays each shop declares', () => {
    expect(at(shop, '2026-12-28T18:00:00', '2026-12-28T19:00:00')).not.toThrow();
    expect(at(shop, '2026-12-28T08:00:00', '2026-12-28T09:00:00')).toThrow('08:30–19:00');
    expect(at(shop, '2026-12-27T09:00:00', '2026-12-27T10:00:00')).toThrow('nghỉ');
    expect(at({ ...shop, days: 'T2-CN' }, '2026-12-27T09:00:00', '2026-12-27T10:00:00')).not.toThrow();
    expect([...shopHours({ days: 'T3,T7-CN' }).days].sort()).toEqual([0, 2, 6]);
  });

  it('falls back to every day 08:00-18:00 when the profile is empty or unreadable', () => {
    for (const value of [null, {}, { start: '19:00', end: '08:00' }, { start: 'sáng', days: 'mọi ngày' }]) {
      expect(shopHours(value)).toEqual({ open: 480, close: 1080, days: new Set([0, 1, 2, 3, 4, 5, 6]) });
    }
  });
});

describe('Repair warranty period', () => {
  it.each([
    ['6 tháng', false, { unit: 'month', count: 6 }],
    ['Bảo hành 1 năm cho pin, 3 tháng tiền công', false, { unit: 'month', count: 12 }],
    ['Bảo hành 7 ngày', false, { unit: 'day', count: 7 }],
    ['Theo chính sách cửa hàng', false, { unit: 'month', count: 3 }],
    ['Không bảo hành', false, null],
    ['Bảo hành linh kiện 36 tháng; bảo hành lắp đặt 3 tháng.', true, { unit: 'month', count: 3 }],
  ])('reads "%s"', (terms, installOnly, expected) => {
    expect(warrantyPeriod(terms, installOnly)).toEqual(expected);
  });
});
