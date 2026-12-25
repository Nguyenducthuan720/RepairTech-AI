// A bookable slot at the given Vietnam hour, whatever time the suite runs.
export function vietnamSlot(daysAhead: number, minutes = 60, hour = 9) {
  const day = new Date(Date.now() + 7 * 3600_000 + daysAhead * 86_400_000).toISOString().slice(0, 10);
  const startAt = new Date(`${day}T${String(hour).padStart(2, '0')}:00:00+07:00`);
  return { startAt, endAt: new Date(startAt.getTime() + minutes * 60_000) };
}
