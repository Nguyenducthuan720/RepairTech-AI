import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

/** One line of a quote or a repair, stored in the `items` column of either table. */
export interface Line {
  id: string;
  kind: string;
  description: string;
  product_id: string | null;
  unit_price: number;
  quantity: number;
  /** Approved extra-work quote the line came from. */
  change_id?: string | null;
  /** Order line of a part bought together with the visit, charged there and not again here. */
  purchased_item_id?: string | null;
  /** The shop fetched the device or brings it back. Worked out by `withTrips`, never typed. */
  trip?: 'collect' | 'return';
}

export const linesOf = (items: Prisma.JsonValue) => items as unknown as Line[];
export const toLines = (lines: (Omit<Line, 'id'> & { id?: string })[]) =>
  lines.map(l => ({ ...l, id: l.id ?? randomUUID() })) as unknown as Prisma.InputJsonValue;
export const linesTotal = (items: Prisma.JsonValue) =>
  linesOf(items).reduce((sum, l) => sum + BigInt(l.unit_price) * BigInt(l.quantity), 0n);

/** One repair option of an AI analysis. Price, stock and compatibility are filled in by the database, never by the AI. */
export interface Recommendation {
  id: string;
  option_no: number;
  priority: string | null;
  fault_id: string | null;
  category_id: string | null;
  product_id: string | null;
  device_model_id: string | null;
  compatibility_status: string;
  quantity: number;
  unit_price: number | null;
  labor_min: number | null;
  labor_max: number | null;
  fees: number | null;
  price_as_of: string | null;
  available_stock: number | null;
  advice: string;
}
export const recommendationsOf = (analysis: { recommendations: Prisma.JsonValue }) =>
  analysis.recommendations as unknown as Recommendation[];
