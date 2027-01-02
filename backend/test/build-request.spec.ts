import { buildNeeds, parseBuildRequest } from '../src/modules/services/build-request';

describe('PC build requests in the customer\'s own words', () => {
  it.each([
    ['build PC 20 triệu chơi game', 'gaming', 20_000_000],
    ['Tư vấn bộ PC 15-20 triệu làm đồ họa', 'workstation', 20_000_000],
    ['ráp máy bàn văn phòng 8tr5', 'office', 8_500_000],
    ['lắp pc lập trình 12,5 triệu', 'coding', 12_500_000],
    ['build pc 25.000.000đ chơi game không lag', 'gaming', 25_000_000],
    ['build pc sửa video 30 củ', 'workstation', 30_000_000],
    ['PC chơi game khoảng 18 triệu rưỡi', 'gaming', 18_500_000],
    ['muốn build pc', undefined, undefined],
    ['PC build RAM 32GB giá rẻ', undefined, undefined],
  ])('%s', (text, purpose, budgetVnd) => {
    expect(parseBuildRequest(text)).toMatchObject({ purpose, budgetVnd });
  });

  it.each([
    'PC chơi game 20 triệu bị treo', 'pc bị đơ khi chơi game', 'mua RAM cho PC 2 triệu', 'mua laptop 20 triệu chơi game',
    'case PC dưới 1 triệu', 'nâng cấp PC 5 triệu', 'công lắp PC bao nhiêu', 'máy bàn không lên hình', 'RAM 16GB giá bao nhiêu',
  ])('leaves "%s" to other flows', text => expect(parseBuildRequest(text)).toBeNull());

  it('joins the answer to the earlier request and lets the customer change topic', () => {
    expect(parseBuildRequest('20 triệu', 'build pc chơi game 2K')).toMatchObject({ purpose: 'gaming', budgetVnd: 20_000_000, task: 'build pc chơi game 2K 20 triệu' });
    expect(parseBuildRequest('chơi game', 'build pc 20 triệu')).toMatchObject({ purpose: 'gaming', budgetVnd: 20_000_000 });
    expect(parseBuildRequest('máy tôi không lên nguồn', 'build pc')).toBeNull();
    expect(parseBuildRequest('mua RAM 16GB dưới 2 triệu', 'build pc')).toBeNull();
    expect(parseBuildRequest('cảm ơn', 'build pc')).toBeNull();
  });

  it.each([
    ['Docker và máy ảo', { ramGb: 32 }], ['chơi game 1440p', { gpuSpeed: 130 }], ['chơi game 4K', { gpuSpeed: 245, vramGb: 16 }],
    ['edit video 4K bằng Premiere', { gpuSpeed: 0, ramGb: 32 }], ['chạy Stable Diffusion', { vramGb: 16, ramGb: 32, nvidia: true }],
    ['RAM 64GB, SSD 2TB', { ramGb: 64, ssdGb: 2000 }], ['12GB VRAM', { vramGb: 12, ramGb: 0 }],
    ['không cần docker', { ramGb: 0 }], ['', { ramGb: 0, labels: [] }],
  ])('needs: %s', (task, needs) => expect(buildNeeds(task)).toMatchObject(needs));

  it('reads a bare resolution through the chosen purpose', () => {
    expect(buildNeeds('4K', 'gaming').gpuSpeed).toBe(245);
    expect(buildNeeds('4K', 'workstation').gpuSpeed).toBe(0);
  });
});
