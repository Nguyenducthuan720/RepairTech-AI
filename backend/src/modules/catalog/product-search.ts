import { fold } from './shopping-query';

export interface ProductSearch {
  /** Category codes named in the text, such as "ổ cứng" for both SSD and HDD. */
  categories: string[];
  terms: RegExp[];
  /** Total kit capacity. It is checked apart so "16GB" does not match "32 GB (2 x 16 GB)". */
  capacities: RegExp[];
}

// Order matters: "card màn hình" must be read before "màn hình", "quạt cpu" before "cpu".
const SYNONYMS: [string, string[]][] = [
  ['card man hinh|card do hoa|card roi|video card|graphics card|vga|gpu', ['GPU']],
  ['quat tan nhiet|(?:quat|tan nhiet|tan|cooler)(?: cpu)?|cpu cooler|fan', ['FAN']],
  ['(?:o (?:cung )?)?(?:ssd|the ran)|solid state drive', ['SSD']],
  ['(?:o (?:cung )?)?hdd|hard drive', ['HDD']],
  ['o cung|o dia', ['SSD', 'HDD']],
  ['bo mach chu|mainboard|motherboard|main', ['MAINBOARD']],
  ['bo vi xu ly|vi xu ly|bo xu ly|cpu|processor|chip', ['CPU']],
  ['bo nguon|nguon|psu|power supply', ['PSU']],
  ['thung may|vo may(?: tinh)?|vo case|case', ['CASE']],
  ['bo nho(?: trong)?|ram|memory', ['RAM']],
  ['man hinh|monitor|lcd', ['SCREEN']],
  ['ban phim|keyboard', ['KEYBOARD']],
  ['bo sac|cu sac|sac|adapter|charger', ['CHARGER']],
  ['pin|battery', ['LAPTOP_BATTERY']],
];
const FILLER = /(?<![a-z0-9])(?:may tinh|chinh hang|gia re|pc|cho|mua|can|tim|loai|hang|cai|chiec|cua|inch)(?![a-z0-9])/g;
const phrase = (source: string) => new RegExp(`(?<![a-z0-9._-])(?:${source})(?![a-z0-9._-])`);

/** Applied to both the typed text and the product text, so "16 GB" and "16gb" are the same. */
export const normalize = (text: string) => fold(text)
  .replace(/(\d),(\d)/g, '$1.$2')
  .replace(/(\d) ?(gb|tb|w|mhz|ghz|hz)(?![a-z0-9])/g, '$1$2')
  .replace(/(?<![a-z0-9])(ddr) (\d)(?!\d)/g, '$1$2')
  .replace(/(?<![a-z0-9])(rtx|gtx|rx|ryzen)(\d)/g, '$1 $2')
  // "30 pin" is a screen connector, not a battery.
  .replace(/(\d) pin(?![a-z0-9])/g, '$1pin');

export function parseSearch(text: string): ProductSearch {
  let input = normalize(text)
    .replace(/(?<![a-z0-9])tan (?:nhiet )?nuoc(?![a-z0-9])/g, 'tan nhiet liquid')
    .replace(/(?<![a-z0-9])tan (?:nhiet )?khi(?![a-z0-9])/g, 'tan nhiet air');
  let categories: string[] = [];
  for (const [source, codes] of SYNONYMS) {
    if (!phrase(source).test(input)) continue;
    // "RAM cho mainboard ..." names two groups. The first one read stays, the rest is ordinary text.
    if (categories.length) continue;
    categories = codes;
    input = input.replace(phrase(source), ' ');
  }
  const words = input.replace(FILLER, ' ').match(/[a-z0-9]+(?:[._-][a-z0-9]+)*/g)
    ?? (categories.length ? [] : input.match(/[a-z0-9]+/g) ?? []);
  const terms: RegExp[] = [], capacities: RegExp[] = [];
  for (const word of new Set(words)) {
    const size = word.match(/^(\d+(?:\.\d+)?)(gb|tb)$/);
    if (size) {
      const n = Number(size[1]);
      const same = size[2] === 'tb' ? [`${n}tb`, `${n * 1000}gb`, `${n * 1024}gb`]
        : [`${n}gb`, ...(n % 1000 ? [] : [`${n / 1000}tb`]), ...(n % 1024 ? [] : [`${n / 1024}tb`])];
      capacities.push(new RegExp(`(?<![0-9.])(?:${same.join('|').replace(/\./g, '\\.')})(?![a-z0-9])`));
    } else if (word === 'laptop') {
      terms.push(/(?<![a-z0-9])(?:laptop|so-?dimm)/);
    } else {
      // Prefix match while typing, but "16" must not match "1600".
      terms.push(new RegExp('(?<![a-z0-9])' + word.replace(/\./g, '\\.') + (/\d$/.test(word) ? '(?!\\d)' : '')));
    }
  }
  return { categories, terms, capacities };
}

export type SearchSource = {
  id: string; name: string; sku: string; brand: string; category: string; categoryCode: string
  specs: string | null; size: string | null
};
export type SearchEntry = ReturnType<typeof buildIndex>[number];

export function buildIndex(rows: SearchSource[]) {
  return rows.map(p => {
    const title = normalize(p.name);
    return {
      id: p.id, categoryCode: p.categoryCode, title, sku: p.sku.toLowerCase(), brand: normalize(p.brand),
      body: normalize([p.name, p.brand, p.sku, p.category, p.specs ?? ''].join(' ')),
      size: normalize(p.name.split('(')[0] + ' ' + (p.size ?? '')),
      words: title.match(/[a-z]+/g) ?? [],
    };
  });
}

/** Rank 0: the typed text is the SKU or part of the name. 1: every word is in the name. 2: other matches. */
export function searchIndex(index: SearchEntry[], text: string) {
  const { categories, terms, capacities } = parseSearch(text);
  const typed = normalize(text), sku = text.trim().toLowerCase();
  const empty = !categories.length && !terms.length && !capacities.length;
  const hits: { id: string; rank: number }[] = [];
  for (const p of index) {
    const literal = typed !== '' && p.title.includes(typed);
    // Once a group is named, "pin" must not also bring up screens with a "30 pin" connector.
    const partial = !categories.length && (literal || p.sku.includes(sku) || p.brand.includes(typed));
    const words = !empty && (!categories.length || categories.includes(p.categoryCode))
      && terms.every(t => t.test(p.body)) && capacities.every(t => t.test(p.size));
    if (!words && !partial && p.sku !== sku) continue;
    hits.push({ id: p.id, rank: literal || p.sku === sku ? 0 : terms.every(t => t.test(p.title)) ? 1 : 2 });
  }
  return hits;
}

/** Edits needed between two words. Swapped neighbours count as one. */
function distance(a: string, b: string) {
  const rows = [Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    rows[i] = [i];
    for (let j = 1; j <= b.length; j++) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

/**
 * Replaces misspelled words with the closest word used in the catalog.
 * Words with digits are left alone: a guessed model number would show the wrong part.
 */
export function correctTypos(text: string, index: SearchEntry[]): string | null {
  const counts = new Map<string, number>();
  const add = (words: string[]) => { for (const w of words) if (w.length > 2) counts.set(w, (counts.get(w) ?? 0) + 1); };
  for (const entry of index) { add(entry.words); add(entry.brand.match(/[a-z]+/g) ?? []); }
  const groupWords = new Set(SYNONYMS.flatMap(([source]) => source.match(/[a-z]+/g) ?? []));
  add([...groupWords]);
  let changed = false;
  const result = normalize(text).replace(/(?<![a-z0-9._-])[a-z]{4,}(?![a-z0-9._-])/g, word => {
    if (counts.has(word)) return word;
    const limit = word.length < 7 ? 1 : 2;
    // Fewest edits first, then the same length, a group word, and the more common word.
    const [best] = [...counts].filter(([w]) => Math.abs(w.length - word.length) <= limit)
      .map(([w, count]) => ({ w, edits: distance(word, w), gap: Math.abs(w.length - word.length), count }))
      .filter(c => c.edits <= limit)
      .sort((a, b) => a.edits - b.edits || a.gap - b.gap
        || Number(groupWords.has(b.w)) - Number(groupWords.has(a.w)) || b.count - a.count);
    if (!best) return word;
    changed = true;
    return best.w;
  });
  return changed ? result : null;
}
