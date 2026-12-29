import { fold, parseShopping, type ShoppingQuery } from '../catalog/shopping-query';
import { FAULT, parseHelp } from './sales-help';

/** What the customer asked the chat to do for them (BR-084). The web app collects the answers and the customer confirms. */
export type ChatTask = { kind: 'choose' } | { kind: 'order'; shopping: ShoppingQuery | null } | { kind: 'book'; prefill: BookPrefill };
export interface BookPrefill { symptoms?: string; mode?: 'on_site'; city?: string; time?: string }

const HELPER = '(?:giup|gium|dum|ho(?! tro| chi| so))';
const ME = '(?:toi|minh|em|anh|chi|to)';
const DELEGATED = new RegExp(String.raw`\b(?<!(?:moi|da|vua) )(?:dat|mua)(?: (?:hang|don|lich|linh kien))?(?: (?:sua(?: chua)?|hen))? ${HELPER}\b|\b${HELPER} (?:${ME} )?(?:dat|mua)\b`);
const WISH = String.raw`^(?:(?:${ME}|shop|oi|a|cho|dang|muon|can|xin|hay|bay gio|gio) )*`;
const BOOKING = /\bdat(?: \w+){0,2} lich\b|\blich (?:sua|hen)\b/;
const BOOK_WISH = new RegExp(WISH + String.raw`(?:dat|hen) lich\b`);
const ORDER_WISH = new RegExp(WISH + String.raw`(?:dat hang|dat mua|mua hang|mua linh kien|dat linh kien)\b`);
const EXPLAIN = /\b(?:quy trinh|cac buoc|cach|huong dan|lam sao|thu tuc|the nao|ra sao|o dau|mat phi|phi|bao nhieu|bao lau|may gio)\b|\bkhong[?.! ]*$/;
const NEVER = /\b(?:huy|doi lich|doi tra|bao hanh)\b/;

const CITIES: [RegExp, string][] = [
  [/\b(?:ho chi minh|hcm|sai gon|sg)\b/, 'TP. Hồ Chí Minh'], [/\b(?:ha noi|hn)\b/, 'Hà Nội'],
  [/\bda nang\b/, 'Đà Nẵng'], [/\bcan tho\b/, 'Cần Thơ'],
];
const TIMES: [RegExp, string][] = [
  [/\bhom nay\b/, 'Hôm nay'], [/\bngay mai\b|\bsang mai\b|\bchieu mai\b/, 'Ngày mai'], [/\bcuoi tuan\b/, 'Cuối tuần'],
];
const pick = (list: [RegExp, string][], text: string) => list.find(([pattern]) => pattern.test(text))?.[1];

// Request words that say nothing about the part. They would be searched for in product names.
const FILLER = new Set(['giup', 'gium', 'dum', 'ho', 'dat', 'mua', 'luoi', 'qua', 'voi', 'di', 'nhe', 'nha', 'order', 'nhanh', 'ngay', 'luon', 'don']);
const withoutFiller = (message: string) => message.split(/\s+/)
  .filter(word => !FILLER.has(fold(word).replace(/[^a-z0-9]/g, ''))).join(' ');

export function parseTask(message: string): ChatTask | null {
  const text = fold(message).replace(/[,;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length > 300 || NEVER.test(text)) return null;
  const topic = parseHelp(message);
  if (topic && !['order', 'repair'].includes(topic)) return null;
  const delegated = DELEGATED.test(text);
  if (!delegated && EXPLAIN.test(text.replace(FAULT, ' '))) return null;

  if (BOOK_WISH.test(text) || delegated && BOOKING.test(text)) {
    return { kind: 'book', prefill: {
      // "Đặt lịch giúp tôi, máy không lên nguồn": only the second part describes the fault.
      symptoms: FAULT.test(text) ? message.trim().replace(/^[^,.;:]*l[ịi]ch[^,.;:]*[,.;:]\s*/iu, '') : undefined,
      mode: /\b(?:tan noi|tan nha|tai nha|den nha)\b/.test(text) ? 'on_site' : undefined,
      city: pick(CITIES, text), time: pick(TIMES, text),
    } };
  }
  if (FAULT.test(text) || !delegated && !ORDER_WISH.test(text)) return null;
  const shopping = parseShopping('mua ' + withoutFiller(message));
  if (shopping || /\b(?:mua|hang|linh kien)\b/.test(text)) return { kind: 'order', shopping };
  return { kind: 'choose' };
}

export const TASK_ASK: Record<ChatTask['kind'], string> = {
  choose: 'Bạn muốn mình đặt giúp việc nào?',
  book: 'Mình sẽ hỏi vài câu ngắn để lập yêu cầu sửa. Bạn xem lại rồi mới gửi.',
  order: 'Bạn cần mua linh kiện nào? Ví dụ: RAM 16GB, SSD 1TB dưới 2 triệu, RTX 4060.',
};
