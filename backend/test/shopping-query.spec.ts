import { parseShopping, requiresSafetyCheck } from '../src/modules/catalog/shopping-query';

describe('Shopping questions', () => {
  it.each([
    ['màn hình 4k giá bao nhiêu', { category: 'SCREEN', terms: ['4k'], max: Number.MAX_SAFE_INTEGER }],
    ['màn hình 2K dưới 10 triệu', { category: 'SCREEN', terms: ['qhd'], max: 9_999_999 }],
    ['cpu i5 13600k giá bao nhiêu', { category: 'CPU', terms: ['i5', '13600k'], max: Number.MAX_SAFE_INTEGER }],
    ['mua i7-13700K', { category: 'CPU', terms: ['i7-13700k'] }],
    ['cpu dưới 5000k', { category: 'CPU', max: 4_999_999 }],
    ['rtx 4060 giá bao nhiêu', { category: 'GPU', terms: ['rtx', '4060'] }],
    ['ssd 1tb hơn 2 triệu', { min: 2_000_001, capacityGB: 1000 }],
    ['ssd 1tb 2 triệu trở lên', { min: 2_000_000 }],
    ['ssd rẻ hơn 1 triệu', { max: 999_999 }],
    ['ssd khoảng 2 triệu', { min: 1_600_000, max: 2_400_000 }],
    ['ssd 1-2 triệu', { min: 1_000_000, max: 2_000_000 }],
    ['ram 16GB <1tr', { capacityGB: 16, max: 999_999 }],
    ['ram bao nhiêu tiền', { category: 'RAM', terms: [] }],
    ['mua ssd cho máy văn phòng', { category: 'SSD', terms: [] }],
    ['mua vỏ máy tính giá rẻ', { category: 'CASE', terms: [] }],
    ['mua tản nhiệt nước', { category: 'FAN', liquid: true }],
    ['thay pin giá bao nhiêu', { category: 'LAPTOP_BATTERY', service: true }],
    ['ram phù hợp với laptop dell giá bao nhiêu', { category: 'RAM', needsModel: true }],
  ])('%s', (text, expected) => expect(parseShopping(text)).toMatchObject(expected));

  it('asks which drive instead of guessing', () => {
    expect(parseShopping('mua ổ cứng 1tb')?.clarify).toContain('SSD hay HDD');
  });

  it.each(['laptop 20 triệu bàn phím liệt', 'laptop mua 15 triệu mà pin tụt nhanh', 'máy không khởi động mua nguồn mới',
    'sửa laptop không lên nguồn bao nhiêu tiền', 'màn hình bị vỡ giá thay bao nhiêu', 'cục sạc bị cháy giá mua mới bao nhiêu',
    'đổ nước vào máy, mua bàn phím', 'Giá thay màn hình lỗi?'])('leaves the fault report "%s" to diagnosis', text => {
    expect(parseShopping(text)).toBeNull();
  });

  it('separates harmless words from hazards', () => {
    for (const text of ['máy văn phòng', 'ram phù hợp', 'mua phụ kiện', 'máy không khởi động được', 'wifi chập chờn', 'lựa chọn ram']) {
      expect([text, requiresSafetyCheck(text)]).toEqual([text, false]);
    }
    for (const text of ['pin phồng', 'pin phinh', 'cháy nguồn', 'nguồn nổ', 'chập điện', 'đổ nước vào máy', 'bốc khói', 'mùi khét', 'swollen']) {
      expect([text, requiresSafetyCheck(text)]).toEqual([text, true]);
    }
  });
});
