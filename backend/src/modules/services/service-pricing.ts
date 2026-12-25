import { Prisma } from '@prisma/client';
import { asMoney } from '../../middleware/transaction.helper';

export interface ServiceRate {
  servicePriceId: string;
  serviceName: string;
  providerId: string;
  providerName: string;
  city: string;
  isDemo: boolean;
  min: number;
  max: number;
  fee: number;
  updatedAt: string;
}

export const ASSEMBLY_TERMS = ['build pc', 'pc build', 'ráp pc', 'ráp máy', 'lắp máy tính', 'lắp ráp bộ máy'];
const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();

export function supportsDevice(name: string, device?: string) {
  const label = fold(name);
  const laptop = /\b(laptop|notebook|macbook|may tinh xach tay)\b/.test(label);
  const desktop = /\b(pc|desktop|may ban|may tinh de ban)\b/.test(label);
  if (laptop === desktop) return true;
  return laptop ? device === 'laptop' : device === 'pc';
}

export const cityKey = (city: string) => fold(city).replace(/^(thanh pho|tp|tinh) /, '')
  .replace(/^(hcm|tphcm|sai gon)$/, 'ho chi minh').replace(/^hn$/, 'ha noi');

// Compare complete offers. Each service retains its own provider, bounds and inspection fee.
export async function serviceRates(db: Prisma.TransactionClient, options: {
  categories?: string[]; device?: string; city?: string; providerId?: string; assembly?: boolean;
}) {
  const rows = await db.service_prices.findMany({
    where: {
      approved_at: { not: null },
      service_profiles: { providers: { status: 'verified', id: options.providerId } },
      ...(options.assembly ? {
        OR: ASSEMBLY_TERMS.map(term => ({ service_name: { contains: term, mode: 'insensitive' as const } })),
      } : { categories: { code: { in: options.categories ?? [] } } }),
    },
    include: {
      categories: { select: { code: true } },
      service_profiles: { select: { providers: { select: { id: true, name: true, is_demo: true, city: true } } } },
    },
  });
  const city = options.city?.trim() ? cityKey(options.city) : '';
  const offers: Record<string, ServiceRate[]> = Object.create(null);
  for (const row of rows) {
    const provider = row.service_profiles.providers;
    if (city && cityKey(provider.city) !== city) continue;
    if (!supportsDevice(row.service_name, options.device)) continue;
    const code = options.assembly ? 'PC_BUILD' : row.categories?.code;
    if (!code || (!options.assembly && ASSEMBLY_TERMS.some(t => row.service_name.toLowerCase().includes(t)))) continue;
    (offers[code] ??= []).push({
      servicePriceId: row.id, serviceName: row.service_name, providerId: provider.id, providerName: provider.name,
      city: provider.city, isDemo: provider.is_demo, min: asMoney(row.labor_min)!,
      max: asMoney(row.labor_max)!, fee: asMoney(row.inspection_fee)!, updatedAt: row.updated_at.toISOString(),
    });
  }
  for (const [category, rates] of Object.entries(offers)) {
    rates.sort((a, b) => Number(a.isDemo) - Number(b.isDemo) || a.max + a.fee - b.max - b.fee ||
      a.min + a.fee - b.min - b.fee || a.servicePriceId.localeCompare(b.servicePriceId));
    const seen = new Set<string>();
    offers[category] = rates.filter(r => {
      if (seen.has(r.providerId)) return false;
      seen.add(r.providerId);
      return true;
    }).slice(0, 5);
  }
  return offers;
}

export async function assemblyRates(db: Prisma.TransactionClient, city?: string, providerId?: string) {
  const rates = await serviceRates(db, { city, providerId, assembly: true, device: 'pc' });
  return (rates.PC_BUILD ?? []).map(({ min, max, fee, ...service }) => ({
    ...service, laborMin: min, laborMax: max, inspectionFee: fee, totalMin: min + fee, totalMax: max + fee,
  }));
}
