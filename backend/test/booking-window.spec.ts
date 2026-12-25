import { assertBookableSlot } from '../src/modules/repair/booking-window';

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
