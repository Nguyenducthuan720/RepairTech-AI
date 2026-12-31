import type { QuoteItem } from '@/types/domain'
import { fold } from '@/lib/chat-task'

export const NO_CARE_WARRANTY = 'Không bảo hành phần vệ sinh, bảo dưỡng'
const CARE = /\b(?:ve sinh|bao duong|bao tri|lam sach|hut bui|thoi bui|tra keo|keo tan nhiet)\b/
const REPAIR = /\b(?:sua|doi|nang cap|cai|han|khac phuc|phuc hoi|cuu)\b|(?<!\bthao )\blap\b|\bthay\b(?! (?:moi )?(?:keo|mieng tan nhiet)\b)/

/** Cleaning carries no warranty (BR-100). The API applies the same rule, in `modules/repair/care.ts`. */
export function careOnly(items: Pick<QuoteItem, 'kind' | 'description'>[]) {
  const work = items.filter(i => i.kind !== 'fee')
  return work.length > 0 && work.every(i => CARE.test(fold(i.description)) && !REPAIR.test(fold(i.description)))
}
