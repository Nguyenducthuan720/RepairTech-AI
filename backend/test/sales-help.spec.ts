import { HELP, parseHelp } from '../src/modules/ai/sales-help';

describe('parseHelp', () => {
  it.each([
    ['Quy trình đặt hàng như thế nào?', 'order'],
    ['cách mua hàng trên web', 'order'],
    ['làm sao để đặt mua linh kiện', 'order'],
    ['đặt hàng thế nào shop', 'order'],
    ['có những cách thanh toán nào', 'payment'],
    ['shop có trả góp không', 'payment'],
    ['phí ship ổ cứng bao nhiêu', 'shipping'],
    ['bao lâu thì nhận được hàng', 'shipping'],
    ['tôi muốn hủy đơn', 'cancel'],
    ['hủy lịch sửa được không', 'cancel'],
    ['hàng bị lỗi thì đổi trả thế nào', 'return'],
    ['trả lại hàng đã mua', 'return'],
    ['SSD này bảo hành bao lâu', 'warranty'],
    ['tra cứu bảo hành bằng số điện thoại', 'warranty'],
    ['quy trình sửa chữa laptop', 'repair'],
    ['muốn đặt lịch sửa máy', 'repair'],
    ['đơn hàng của tôi tới đâu rồi', 'status'],
    ['kiểm tra đơn hàng', 'status'],
    ['DH-1A2B3C4D giao chưa', 'status'],
    ['laptop của tôi sửa xong chưa', 'status'],
  ])('%s -> %s', (text, topic) => expect(parseHelp(text)).toBe(topic));

  it.each([
    'Laptop còn bảo hành mà bật không lên',
    'cách sửa laptop không nhận sạc',
    'máy chạy chậm, có cần mang bảo hành không',
    'RAM DDR5 32GB dưới 5 triệu',
    'SSD 1TB dưới 2 triệu bảo hành 3 năm',
    'muốn đặt hàng RAM 16GB',
    'máy chơi COD bị giật',
    'quạt kêu to và nóng',
    'thay pin laptop giá bao nhiêu',
  ])('leaves "%s" to the other branches', text => expect(parseHelp(text)).toBeNull());

  it('gives every answer at least one button', () => {
    for (const answer of Object.values(HELP)) expect(answer.actions.length).toBeGreaterThan(0);
  });
});
