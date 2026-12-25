import { repairTechUrl } from '../src/prisma/connection';

const base = 'postgresql://repairtech_api:test@';
describe('RepairTech database isolation (no network)', () => {
  it.each([
    '127.0.0.1:5432/repairtech_ai',
    'localhost:5432/repairtech_ai',
    '127.0.0.1/repairtech_ai',
    'db:5432/repairtech_ai',
    '127.0.0.1:5433/postgres',
    '127.0.0.1:5433/repairtech_ai?port=5432',
  ])('blocks %s before connecting', target => {
    expect(() => repairTechUrl(base + target, false)).toThrow();
  });

  it('accepts the dedicated cluster and private Compose service', () => {
    const native = base + '127.0.0.1:5433/repairtech_ai';
    const compose = base + 'db:5432/repairtech_ai';
    expect(repairTechUrl(native, false)).toBe(native);
    expect(() => repairTechUrl(native, false, true)).toThrow();
    const testDb = native.replace('/repairtech_ai', '/repairtech_test');
    expect(repairTechUrl(testDb, false, true)).toBe(testDb);
    expect(() => repairTechUrl(testDb, false)).toThrow();
    const isolated = testDb.replace(':5433/', ':55433/');
    expect(repairTechUrl(isolated, false, true)).toBe(isolated);
    expect(() => repairTechUrl(isolated, false)).toThrow();
    expect(() => repairTechUrl(isolated.replace(':55433/', ':5432/'), false, true)).toThrow();
    expect(repairTechUrl(compose, true)).toBe(compose);
    expect(() => repairTechUrl(native.replace('repairtech_api', 'postgres'), false)).toThrow();
  });
});
