import { fold } from '../catalog/shopping-query';

export type HelpTopic = 'order' | 'payment' | 'shipping' | 'cancel' | 'return' | 'warranty' | 'repair' | 'status';
/** A button under the answer. `route` and `tab` are the web app's own page names; `task` starts a guided order or booking in the chat. */
export interface HelpAction { label: string; route: string; tab?: string; task?: 'order' | 'book' }
export interface HelpAnswer { summary: string; actions: HelpAction[] }

/** Marks these turns in the history, so they never reach the diagnosis. */
export const HELP_PREFIX = 'Hỗ trợ mua hàng · ';

const ASKS = String.raw`(?:quy trinh|cac buoc|cach|huong dan|lam sao|thu tuc|the nao de)`;
// Tested in this order: a question about one's own order comes before the general rules.
const TOPICS: [HelpTopic, RegExp][] = [
  ['status', new RegExp([
    String.raw`\b(?:dh|sc)-[0-9a-f]{8}\b`,
    String.raw`\b(?:kiem tra|xem|theo doi|tra cuu|tinh trang|trang thai)\b.{0,15}\bdon(?: hang| sua| cua| toi| minh)?\b`,
    String.raw`\bdon(?: hang| sua)?(?: cua)? (?:toi|minh|em)\b.{0,30}\b(?:dau|chua|roi|the nao|sao)\b`,
    String.raw`\b(?:may|laptop|pc)(?: cua)? (?:toi|minh|em) (?:da )?sua (?:xong|chua|den dau|toi dau|the nao)`,
    String.raw`\bsua xong chua\b`,
    String.raw`\bchua nhan (?:duoc )?hang\b`,
  ].join('|'))],
  ['cancel', /\bhuy (?:don|dat|mua|lich)\b/],
  ['return', /\b(?:doi tra|tra (?:lai )?hang|hoan (?:tien|tra)|doi (?:hang|san pham))\b/],
  ['warranty', /\bbao hanh\b/],
  ['payment', /\b(?:thanh toan|tra gop|(?<!choi )cod|vnpay|chuyen khoan|quet qr|tra tien)\b/],
  ['shipping', /\b(?:giao hang|van chuyen|phi giao|(?:phi|tien|free) ?ship|ship (?:hang|cod|toi|ve|bao)|thoi gian giao|bao lau (?:thi )?nhan)\b/],
  ['repair', new RegExp([
    String.raw`\b(?:quy trinh|cac buoc|thu tuc)\b.{0,20}\bsua(?: chua)?\b`,
    String.raw`\b${ASKS}\b.{0,20}\b(?:dat lich|gui may|mang may)\b`,
    String.raw`\bdat lich (?:sua|hen|the nao|nhu the nao|ra sao)\b`,
    String.raw`^(?:toi |minh |em )?(?:muon |can )?dat lich[?.! ]*$`,
  ].join('|'))],
  ['order', new RegExp([
    String.raw`\b${ASKS}\b.{0,20}\b(?:dat (?:hang|mua|don)|mua (?:hang|linh kien|san pham|do)|order)\b`,
    String.raw`\b(?:dat hang|mua hang|dat mua) (?:nhu the nao|the nao|ra sao|sao|o dau|online)\b`,
  ].join('|'))],
];

// "Máy còn bảo hành mà bật không lên" is a fault report. Returns and orders may still mention the fault.
export const FAULT = /\b(?:khong (?:len|nhan|vao|chay|bat|mo|sac|hien|hoat dong|ket noi)|hong|loi|treo|lag|giat|cham|nong|soc|keu|liet|sap|tut|man hinh (?:xanh|den)|tu (?:tat|khoi dong))\b/;
const PRICED = /\b(?:duoi|tren|tam|khoang|toi da|gia)\b.{0,12}\d|\d ?(?:trieu|tr|k)\b/;

export function parseHelp(message: string): HelpTopic | null {
  const text = fold(message);
  if (text.length > 300) return null;
  const topic = TOPICS.find(([, pattern]) => pattern.test(text))?.[0];
  if (!topic) return null;
  if (!['return', 'status', 'cancel'].includes(topic) && (FAULT.test(text) || PRICED.test(text))) return null;
  return topic;
}

export const TASK_ACTIONS: Record<'order' | 'book', HelpAction> = {
  order: { label: 'Mua giúp tôi tại đây', route: 'ai', task: 'order' },
  book: { label: 'Đặt lịch giúp tôi tại đây', route: 'ai', task: 'book' },
};
const page = (label: string, route: string, tab?: string): HelpAction => ({ label, route, tab });

/** Fixed answers that state the rules the system really applies. Order status is read from the database instead. */
export const HELP: Record<Exclude<HelpTopic, 'status'>, HelpAnswer> = {
  order: {
    summary: 'Đặt linh kiện gồm 5 bước:\n1. Tìm linh kiện, xem thông số và chọn đúng dòng máy.\n2. Bấm Thêm vào giỏ. Có thể mua từ nhiều cửa hàng trong một lần.\n'
      + '3. Mở giỏ hàng, đăng nhập, nhập người nhận, số điện thoại và địa chỉ.\n4. Chọn trả khi nhận hàng hoặc VNPAY rồi bấm đặt hàng.\n'
      + '5. Cửa hàng xác nhận, đóng gói và giao. Giao thành công thì đơn tự hoàn tất và phiếu bảo hành được cấp ngay.\nHàng được giữ cho bạn trong lúc chờ xác nhận.',
    actions: [TASK_ACTIONS.order, page('Xem linh kiện', 'store'), page('Mở giỏ hàng', 'cart')],
  },
  payment: {
    summary: 'Có hai cách thanh toán:\n1. Trả tiền mặt khi nhận hàng (COD).\n2. Trực tuyến qua VNPAY, hiện chạy ở chế độ thử nghiệm nên không trừ tiền thật.\n'
      + 'Tiền sửa máy trả khi bạn nhận máy, bằng tiền mặt hoặc qua VNPAY. Hệ thống chưa hỗ trợ trả góp.',
    actions: [page('Mở giỏ hàng', 'cart')],
  },
  shipping: {
    summary: 'Hiện đơn linh kiện được miễn phí giao hàng. Bạn đặt được vào bất kỳ giờ nào, kể cả ban đêm. Cửa hàng xác nhận, đóng gói rồi giao, nên thời gian nhận tùy cửa hàng và khu vực.\n'
      + 'Mỗi lần đơn đổi trạng thái, bạn nhận được thông báo trên web.',
    actions: [page('Theo dõi đơn hàng', 'tracking', 'orders')],
  },
  cancel: {
    summary: 'Bạn tự hủy được đơn linh kiện khi đơn còn chờ xác nhận. Đơn đã trả tiền trực tuyến cần được hoàn tiền trước khi hủy, hãy liên hệ cửa hàng.\n'
      + 'Lịch sửa hủy được trước khi cửa hàng nhận máy.',
    actions: [page('Đơn linh kiện', 'tracking', 'orders'), page('Lịch sửa chữa', 'tracking', 'repairs')],
  },
  return: {
    summary: 'Khi đơn đã giao, bạn có 7 ngày để kiểm tra hàng. Nếu có vấn đề:\n1. Mở đơn hàng, bấm Xem chi tiết.\n2. Chọn trả hàng và ghi lý do.\n'
      + '3. Cửa hàng nhận lại hàng hoặc trả lời lý do từ chối. Tiền được hoàn sau khi cửa hàng lập phiếu và quản trị viên xác nhận.\n'
      + 'Quá 7 ngày thì dùng phiếu bảo hành.',
    actions: [page('Mở đơn hàng', 'tracking', 'orders')],
  },
  warranty: {
    summary: 'Phiếu bảo hành điện tử được cấp tự động khi linh kiện giao thành công, hoặc khi đơn sửa hoàn tất. Thời hạn linh kiện ghi ở trang sản phẩm, thời hạn sửa chữa ghi trong báo giá. Vệ sinh, bảo dưỡng máy không kèm bảo hành.\n'
      + 'Để tra cứu, chỉ cần nhập số điện thoại đã dùng khi mua hoặc sửa, hoặc số sê-ri, IMEI.\nĐể yêu cầu bảo hành, đăng nhập, mở phiếu và mô tả sự cố. Cửa hàng sẽ hẹn ngày trả.',
    actions: [page('Tra cứu bằng số điện thoại', 'lookup'), page('Phiếu của tôi', 'tracking', 'warranties')],
  },
  repair: {
    summary: 'Sửa máy gồm 5 bước:\n1. Đặt lịch: chọn cửa hàng, giờ và nhận mã hẹn. Không đặt trước vẫn mang máy tới được.\n2. Nhận máy: bạn mang máy tới, hoặc nhờ cửa hàng tới lấy ở khu vực có phục vụ (có phí mỗi lượt, báo trước khi đặt). Máy luôn được sửa tại cửa hàng.\n'
      + '3. Kiểm tra, báo giá: cửa hàng gọi báo lỗi, giá và giờ trả máy, bạn đồng ý mới sửa. Không sửa thì được miễn phí kiểm tra.\n4. Sửa chữa: có phát sinh thì phải được bạn duyệt. Sửa xong, kỹ thuật viên chạy thử và ghi kết quả.\n'
      + '5. Trả máy: bạn kiểm tra, thanh toán, nhận máy và phiếu bảo hành (vệ sinh máy không kèm bảo hành).\nHãy sao lưu dữ liệu trước khi giao máy.',
    actions: [TASK_ACTIONS.book, page('Đặt lịch sửa', 'repair'), page('Lịch sửa của tôi', 'tracking', 'repairs')],
  },
};
