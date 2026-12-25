export interface ShoppingQuery {
  category?: string;
  sku?: string;
  device?: 'laptop' | 'pc';
  min: number;
  max: number;
  terms: string[];
  capacityGB?: number;
  needsModel: boolean;
  clarify?: string;
  service?: boolean;
  liquid?: boolean;
}

const categories: Record<string, RegExp> = {
  SCREEN: /\b(?:man hinh(?: roi)?|monitor|lcd)\b/,
  LAPTOP_BATTERY: /\bpin\b/, CHARGER: /\b(?:cu sac|bo sac|sac|adapter)\b/,
  KEYBOARD: /\b(?:ban phim|keyboard)\b/, FAN: /\b(?:quat|tan nhiet|fan)(?: cpu)?\b/,
  RAM: /\b(?:ram|bo nho ram)\b/, SSD: /\b(?:o (?:cung )?)?ssd\b/, HDD: /\b(?:o (?:cung )?)?hdd\b/,
  GPU: /\b(?:gpu|vga|card (?:do hoa|man hinh))\b/,
  CPU: /\b(?:cpu|vi xu ly)\b/, PSU: /\b(?:psu|(?:bo )?nguon)\b/,
  MAINBOARD: /\b(?:mainboard|main|bo mach chu)\b/, CASE: /\b(?:case|vo may)\b/,
};

const symptom = /\b(?:tra loi|ma loi|loi|hong|bi|sua|thay|chay|khet|khoi|lua|nong|phong|phu|no|nuoc|giat|dien giat|liet|gay|rach|xuoc|ket|rit|o vang|diem chet|tut|soc|chap|nhay|vo|nut|den thui|khong len|khong nhan|mat tin hieu|sap nguon|treo|cham|lag|tat|chan doan|build|lap may|hu|chai|kem|mui|ro ri)\b/;
const buying = /\b(?:shop|mua|ban khong|tim|gia|bao nhieu|con hang|het hang|ton kho|duoi|ngan sach|toi da|dat hang|co ban|sku|(?:duoi|tren|tu|den) \d+ ?(?:k|tr)|\d+(?:[.,]\d+)? ?(?:trieu|tr\d{0,3}|nghin|ngan))\b/;
export const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')
  .replace(/\s+/g, ' ').trim();

// Accents separate harmless words from hazards or symptoms that look the same once folded:
// phòng/phồng, phụ/phù, lựa/lửa, nó/nổ, vỏ/vỡ.
const harmless = /(?<!\p{L})(?:(?:văn )?phòng(?: làm việc)?|phù hợp|phụ(?: kiện)?|lựa(?: chọn)?|khối|nó|van phong|phu hop|phu kien|lua chon|du phong|chập chờn|chap chon)(?!\p{L})/gu;
const plain = (text: string) => text.toLowerCase().normalize('NFC').replace(harmless, ' ');

// Conservative routing only. FastAPI handles negations and the actual safety warning.
export function requiresSafetyCheck(text: string) {
  const raw = plain(text).replace(/(?<!\p{L})(?:khởi|khỏi|khoi dong)(?!\p{L})/gu, ' ');
  return /(?<!\p{L})(?:cháy|nổ|ướt|chập|hở điện|nhiễm điện)(?!\p{L})/u.test(raw)
    || /\b(?:khet|khoi|lua|phong|phu|phinh|sung|phat no|phat hoa|mui chay|bi chay|ro dien|ro ri|dien giat|giat dien|xet dien|chap (?:dien|mach|chay)|te tay|bong tay|(?:cham|so) .{0,24}giat|nong chay|chay nhua|(?:do|dinh|vao|vo|ngam|roi|rot|tham|tran|ngap|hat|xuong|phai|coc|ly) (?:nuoc|ca phe|cafe|coffee|tra sua|bia|chat long|ho boi)|smoke|smoking|burning|fire|sparks?|swollen|swelling|bulging|leaking|spill(?:ed|t)?|(?:water|liquid) damage|electric shock)\b/
      .test(fold(raw).replace(/[_‐‑–—-]/g, ' '));
}
const money = /\b(khong qua|toi da|duoi|tren|hon|tu|toi thieu|it nhat|khoang|tam|den|toi)?\s*(\d+(?:[.,]\d+)*)(?:\s*(trieu|tr|k|nghin|ngan)(\d{1,3}| ruoi)?)?\s*(?:vnd|d|dong)?\b/g;

export function parseShopping(text: string): ShoppingQuery | null {
  let input = fold(plain(text)).replace(/\bvo may(?: tinh)?\b/g, 'case').replace(/\btan (?:nhiet )?nuoc\b/g, 'tan nhiet long')
    .replace(/</g, ' duoi ').replace(/>/g, ' tren ').replace(/\s+/g, ' ').trim();
  // "Thay pin bao nhiêu" asks for a price. It is not a fault report by itself.
  const service = /\b(?:cong|phi|thay|sua|lap(?! vua| may)|nang cap)\b/.test(input)
    && /\b(?:gia|bao nhieu|chi phi|phi|tien)\b/.test(input);
  const report = service ? input.replace(/\b(?:thay(?: the)?|sua(?: chua)?)\b/g, ' ') : input;
  // Mixed fault or safety reports must still reach the diagnostic service.
  const availability = /^(?:shop |ben minh )?(?:co|con) .+ (?:khong|ko|k)(?: (?:a|vay))?[?.!]*$/.test(input)
    || (/(?<!\p{L})bán(?!\p{L})/u.test(text.toLowerCase().normalize('NFC')) && /\b(?:khong|ko|k)[?.!]*$/.test(input));
  if (requiresSafetyCheck(text) || symptom.test(report) || (!buying.test(input) && !availability && !service)
      || /\b(?:(?:ko|k|khong) (?:sac|hoat dong|hien thi|vao|bat|ket noi)|bsod|man hinh (?:xanh|den)|tu khoi dong|keu to|tut pin|ngat|soc ngang|nhap nhay)\b/.test(input)) return null;
  const sku = input.match(/\bsku\s*[:#]?\s*([a-z0-9][a-z0-9._-]*)\b/)?.[1];
  if (sku) input = input.replace(/\bsku\s*[:#]?\s*[a-z0-9._-]+/, ' ');
  input = input.replace(/card man hinh/g, 'gpu').replace(/\b(\d+)\s*pin\b/g, '$1pin')
    .replace(/\b(\d+)\s*inch\b/g, '$1 inch').replace(/\bddr\s+([2345])\b/g, 'ddr$1');
  const matches = Object.keys(categories).filter(key => categories[key].test(input));
  if (!matches.length && /\b(?:rtx|gtx|rx) ?\d{3,4}/.test(input)) matches.push('GPU');
  else if (!matches.length && /\b(?:i[3579][ -]?\d{4,5}|ryzen|core ultra)/.test(input)) matches.push('CPU');
  if (!sku && !matches.length) {
    return /\bo cung\b/.test(input) ? { min: 1, max: Number.MAX_SAFE_INTEGER, terms: [], needsModel: false,
      clarify: 'Bạn muốn tìm SSD hay HDD? SSD nhanh hơn, HDD rẻ hơn với dung lượng lớn.' } : null;
  }
  const category = matches[0];
  const query: ShoppingQuery = {
    category, sku, min: 1, max: Number.MAX_SAFE_INTEGER, terms: [],
    needsModel: /\b(tuong thich|lap vua|may (?:toi|minh))\b/.test(input)
      || /\bphu hop (?:voi |cho )?(?:may|laptop|macbook|dell|hp|asus|acer|lenovo|msi|thinkpad)\b/.test(fold(text)),
    service, liquid: /tan nhiet long/.test(input),
    device: /\b(laptop|may tinh xach tay)\b/.test(input) ? 'laptop' : /\b(pc|may ban|desktop)\b/.test(input) ? 'pc' : undefined,
  };
  if (matches.length > 1 && !(category === 'FAN' && matches.length === 2 && matches.includes('CPU'))) {
    return { ...query, clarify: 'Bạn muốn tìm loại linh kiện nào trước? Hãy hỏi từng loại để lọc đúng giá.' };
  }
  if (category) input = input.replace(categories[category], ' ').replace(/\blong\b/, ' ');
  // Resolutions and processor models end in "k" too. They are not thousands of đồng.
  if (category === 'SCREEN') input = input.replace(/\b2k\b/g, 'qhd').replace(/\b([458])k\b/g, 'zz$1k');
  if (category === 'CPU') input = input.replace(/(?<!\b(?:gia|duoi|tren|hon|tu|den|toi|da|qua) )\b(\d{4,5}k)\b/g, 'zz$1');
  input = input.replace(/\b(?:re|thap|it) hon\b/g, 'duoi').replace(/\b(?:cao|dat|nhieu) hon\b/g, 'tren')
    .replace(/(\d+(?:[.,]\d+)?) *(trieu|tr|k|nghin|ngan)?((?:\d{1,3}| ruoi)?) (tro len|tro xuong|do lai)\b/g,
      (_, n, unit = '', tail, way) => (way === 'tro len' ? 'tu ' : 'toi da ') + n + unit + tail);
  input = input.replace(/\b(tu )?(\d+)\s*(?:den|toi|-)\s*(\d+)\s*(trieu|tr|k|nghin|ngan)\b/g, 'tu $2$4 den $3$4');
  input = input.replace(money, (raw, bound, digits, unit, tail) => {
    if (!unit && !/^\d{6,}$|^\d{1,3}([.,]\d{3})+$/.test(digits) && !(bound && /^\d{5}$/.test(digits))) return raw;
    const amount = unit ? Number(digits.replace(',', '.')) : Number(digits.replace(/[.,]/g, ''));
    const fraction = tail === ' ruoi' ? 0.5 : tail ? Number('0.' + tail) : 0;
    const price = Math.round((amount + fraction) * (unit?.startsWith('tr') ? 1e6 : unit ? 1000 : 1));
    if (!Number.isSafeInteger(price) || price < 1) query.clarify = 'Hãy nhập lại ngân sách bằng đồng Việt Nam.';
    if (['tu', 'tren', 'hon', 'toi thieu', 'it nhat'].includes(bound)) {
      query.min = Math.max(query.min, price + Number(bound === 'tren' || bound === 'hon'));
    } else if (bound === 'khoang' || bound === 'tam') {
      query.min = Math.max(query.min, Math.round(price * 0.8));
      query.max = Math.min(query.max, Math.round(price * 1.2));
    }
    else query.max = Math.min(query.max, price - Number(bound === 'duoi'));
    return ' ';
  });
  if (query.min > query.max) query.clarify = 'Hãy kiểm tra lại mức giá thấp nhất và cao nhất.';
  input = input.replace(/\b(\d{1,5})\s*(gb|tb)\b/, (_, value, unit) => {
    query.capacityGB = Number(value) * (unit === 'tb' ? 1000 : 1);
    return ' ';
  });
  query.terms = input.replace(/\bzz/g, '').replace(/\b\d thanh\b/g, ' ').replace(/\b(?:tuong thich|lap vua|may (?:toi|minh)|may tinh xach tay|may ban|con hang|het hang|ton kho|bao nhieu|ngan sach|dat hang|re nhat|loai nao|bao gia|nang cap|chinh hang|chi phi|tien cong|gia re)\b/g, ' ')
    .replace(/\b(?:shop|ben|ban|minh|toi|em|anh|chi|cho|hoi|xin|co|mua|muon|can|tim|con|gia|khong|nao|gi|voi|nhe|a|ha|ko|k|laptop|pc|desktop|inch|inches|hang|tam|la|duoc|hien|tai|vay|may|dung|tien|re|chiec|cai|cay|thanh|bo|loai|cong|phi|thay|the|sua|chua|lap|dat|het|moi|tot|nhat|phu|hop|tim|di|giup|mot|nhung|cac|thi|oi|ah|nhieu|bao)\b/g, ' ')
    .replace(/(\d),(\d)/g, '$1.$2').match(/[a-z0-9]+(?:[.-][a-z0-9]+)*/g) ?? [];
  if (query.terms.length > 10) query.clarify = 'Hãy rút gọn yêu cầu còn loại linh kiện, thông số và ngân sách.';
  return query;
}
