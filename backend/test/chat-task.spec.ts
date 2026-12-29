import { parseTask } from '../src/modules/ai/chat-task';

const kind = (text: string) => parseTask(text)?.kind ?? null;

describe('parseTask (BR-084)', () => {
  it.each([
    ['đặt hàng giúp tôi', 'order'], ['tôi muốn đặt hàng', 'order'], ['mua giúp tôi ram 16gb', 'order'], ['mua hộ mình SSD 1TB dưới 2 triệu', 'order'],
    ['dat giup toi ram 8gb', 'order'], ['không biết cách mua, mua giúp tôi với', 'order'], ['đặt mua RTX 4060', 'order'], ['đặt mua hộ tôi con chuột', 'order'],
    ['đặt lịch giúp tôi', 'book'], ['tôi muốn đặt lịch sửa laptop ngày mai', 'book'], ['đặt lịch giúp tôi, máy không lên nguồn', 'book'],
    ['đặt giúp tôi lịch sửa máy', 'book'], ['muốn đặt lịch sửa máy', 'book'], ['không biết cách đặt lịch, đặt hộ tôi', 'book'],
    ['lười quá đặt hộ đi', 'choose'], ['đặt giúp mình với', 'choose'],
  ])('%s -> %s', (text, expected) => expect(kind(text)).toBe(expected));

  it.each([
    'Quy trình đặt hàng như thế nào?', 'làm sao để đặt lịch sửa chữa', 'tôi không biết cách đặt hàng', 'đặt lịch có mất phí không',
    'hủy đơn giúp tôi', 'hủy lịch đã đặt giúp tôi', 'mua hàng có được trả góp không', 'đơn hàng của tôi tới đâu rồi',
    'laptop mới mua bị treo, giúp tôi', 'máy tôi mới mua giúp tôi xem lỗi', 'RAM DDR5 32GB dưới 5 triệu', 'laptop không nhận sạc',
    'giúp tôi sửa máy bị chậm', 'giúp tôi đặt hàng đã bị lỗi', 'shop hỗ trợ đặt cọc không', 'SSD 1TB giá bao nhiêu', 'tra cứu bảo hành giúp tôi',
  ])('leaves "%s" to the other branches', text => expect(kind(text)).toBeNull());

  it('keeps what the customer already said', () => {
    expect(parseTask('Đặt lịch giúp tôi, laptop không lên nguồn, tận nơi ở Hà Nội ngày mai')).toEqual({ kind: 'book', prefill: {
      symptoms: 'laptop không lên nguồn, tận nơi ở Hà Nội ngày mai', mode: 'on_site', city: 'Hà Nội', time: 'Ngày mai' } });
    expect(parseTask('mua giúp tôi SSD 1TB dưới 2 triệu')).toMatchObject({ shopping: { category: 'SSD', capacityGB: 1000, max: 1_999_999, terms: [] } });
    expect(parseTask('lười quá mua hộ ram 16gb đi nhé')).toMatchObject({ shopping: { category: 'RAM', capacityGB: 16, terms: [] } });
  });
});
