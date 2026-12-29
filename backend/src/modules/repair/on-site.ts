import { cityKey } from '../services/service-pricing';

/** Home visits are offered in these cities, up to this far from the nearest shop (BR-079). */
export const ON_SITE_KM = 20;
const ON_SITE_CITIES = ['ho chi minh', 'da nang', 'ha noi'];
export const servesOnSite = (city: string) => ON_SITE_CITIES.some(name => cityKey(city).includes(name));

type Point = { latitude: number; longitude: number };

/** Straight-line distance in kilometres. */
export function distanceKm(a: Point, b: Point) {
  const rad = (deg: number) => deg * Math.PI / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2
    + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Which shops hear about a home visit. Shops in range take it directly. Outside the range, outside the cities
 * or without a position, every shop still receives it, marked so that staff agree on a plan with the customer first.
 */
export function planOnSite<T extends { id: string; latitude: number | null; longitude: number | null }>(
  city: string, shops: T[], at?: Point,
): { ids: string[]; distanceKm: number | null; needsConsult: boolean } {
  const measured = at ? shops.filter(s => s.latitude !== null && s.longitude !== null)
    .map(s => ({ id: s.id, km: distanceKm(at, { latitude: s.latitude!, longitude: s.longitude! }) })) : [];
  const nearest = measured.length ? Math.round(Math.min(...measured.map(m => m.km)) * 10) / 10 : null;
  const near = servesOnSite(city) ? measured.filter(m => m.km <= ON_SITE_KM).map(m => m.id) : [];
  return near.length ? { ids: near, distanceKm: nearest, needsConsult: false }
    : { ids: shops.map(s => s.id), distanceKm: nearest, needsConsult: true };
}
