import { distanceKm, planOnSite } from '../src/modules/repair/on-site';

const at = (latitude: number, longitude: number) => ({ latitude, longitude });
const centre = at(10.7769, 106.7009);
const near = { id: 'near', ...at(10.8, 106.7) };
const far = { id: 'far', ...at(11.2, 106.7) };
const unknown = { id: 'unknown', latitude: null, longitude: null };

describe('Home visits (BR-079)', () => {
  it('measures the distance between two cities', () => {
    expect(distanceKm(centre, at(21.0278, 105.8342))).toBeGreaterThan(1100);
    expect(distanceKm(centre, at(21.0278, 105.8342))).toBeLessThan(1200);
    expect(distanceKm(centre, centre)).toBe(0);
  });
  it('sends the request only to shops within 20 km', () => {
    expect(planOnSite('TP.HCM', [near, far, unknown], centre)).toEqual({ ids: ['near'], distanceKm: 2.6, needsConsult: false });
  });
  it('asks staff to consult when out of range, without a position, or in another city', () => {
    expect(planOnSite('Hà Nội', [far], centre)).toMatchObject({ ids: ['far'], needsConsult: true });
    expect(planOnSite('Đà Nẵng', [near, unknown])).toEqual({ ids: ['near', 'unknown'], distanceKm: null, needsConsult: true });
    expect(planOnSite('Cần Thơ', [near], centre)).toMatchObject({ ids: ['near'], needsConsult: true });
    expect(planOnSite('Hà Nội', [unknown], centre)).toMatchObject({ distanceKm: null, needsConsult: true });
  });
});
