import { Line } from '../../middleware/lines';
import { fold } from '../catalog/shopping-query';

/** Stored as the warranty terms of a quote for cleaning only (BR-100). */
export const NO_CARE_WARRANTY = 'Không bảo hành phần vệ sinh, bảo dưỡng';

const CARE = /\b(?:ve sinh|bao duong|bao tri|lam sach|hut bui|thoi bui|tra keo|keo tan nhiet)\b/;
// "Tháo lắp" and fresh thermal paste are part of cleaning. Anything else replaced, fixed or fitted is a repair.
const REPAIR = /\b(?:sua|doi|nang cap|cai|han|khac phuc|phuc hoi|cuu)\b|(?<!\bthao )\blap\b|\bthay\b(?! (?:moi )?(?:keo|mieng tan nhiet)\b)/;

/** Whether the work was only cleaning, judged by what the shop charged for and not by what was booked. Same rule in `lib/repair-care.ts`. */
export function careOnly(lines: Pick<Line, 'kind' | 'description' | 'product_id'>[]) {
  const work = lines.filter(l => l.kind !== 'fee');
  return work.length > 0 && work.every(l => {
    const text = fold(l.description);
    return !l.product_id && CARE.test(text) && !REPAIR.test(text);
  });
}
