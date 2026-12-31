import { assertBookableSlot, holdUntil, nextOpening, openMinutesBetween, shopHours } from '../src/modules/repair/booking-window';
import { warrantyPeriod } from '../src/modules/repair/repair.service';
import { careOnly } from '../src/modules/repair/care';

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

describe('Orders outside opening hours (BR-062, BR-063)', () => {
  const vn = (text: string) => new Date(text + ':00+07:00');
  const weekdays = shopHours({ start: '08:00', end: '18:00', days: 'T2-T7' }); // 2026-12-27 is a Sunday
  const daily = shopHours(null);

  it('finds the next opening', () => {
    expect(nextOpening(vn('2026-12-29T00:10'), daily)).toEqual(vn('2026-12-29T08:00'));
    expect(nextOpening(vn('2026-12-29T09:15'), daily)).toEqual(vn('2026-12-29T09:15'));
    expect(nextOpening(vn('2026-12-29T18:00'), daily)).toEqual(vn('2026-12-30T08:00'));
    expect(nextOpening(vn('2026-12-26T20:00'), weekdays)).toEqual(vn('2026-12-28T08:00'));
  });

  it('counts only opening minutes', () => {
    expect(openMinutesBetween(vn('2026-12-28T23:59'), vn('2026-12-29T08:20'), daily)).toBe(20);
    expect(openMinutesBetween(vn('2026-12-26T17:30'), vn('2026-12-28T08:30'), weekdays)).toBe(60);
    expect(openMinutesBetween(vn('2026-12-27T01:00'), vn('2026-12-27T23:00'), weekdays)).toBe(0);
  });

  it('holds stock for 24 hours, and for at least four opening hours', () => {
    expect(holdUntil(vn('2026-12-29T00:00'), daily)).toEqual(vn('2026-12-30T00:00'));
    expect(holdUntil(vn('2026-12-26T17:55'), weekdays)).toEqual(vn('2026-12-28T11:55'));
    expect(holdUntil(vn('2026-12-26T23:00'), weekdays)).toEqual(vn('2026-12-28T12:00'));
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

describe('Cleaning without a warranty (BR-100)', () => {
  const labor = (description: string, kind = 'labor') => ({ kind, description, product_id: null });
  it.each([
    [['Vệ sinh máy'], true], [['ve sinh laptop'], true], [['Tháo lắp, vệ sinh quạt'], true],
    [['Bảo dưỡng định kỳ', 'Thay keo tản nhiệt'], true], [['Tra keo tản nhiệt'], true],
    [['Vệ sinh máy', 'Thay quạt'], false], [['Vệ sinh và thay quạt tản nhiệt'], false], [['Nâng cấp RAM & vệ sinh tản nhiệt'], false],
    [['Vệ sinh máy, cài lại Windows'], false], [['Lắp SSD và vệ sinh'], false], [['Sửa chữa'], false], [[], false],
  ])('reads %j as %s', (descriptions, expected) => {
    expect(careOnly((descriptions as string[]).map(d => labor(d)))).toBe(expected);
  });

  it('ignores the inspection fee, and covers a part sold with the cleaning', () => {
    expect(careOnly([labor('Phí kiểm tra', 'fee')])).toBe(false);
    expect(careOnly([labor('Phí kiểm tra', 'fee'), labor('Vệ sinh máy')])).toBe(true);
    expect(careOnly([{ kind: 'part', description: 'Keo tản nhiệt', product_id: 'x' }])).toBe(false);
  });
});
