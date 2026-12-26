import { buildIndex, correctTypos, searchIndex } from '../src/modules/catalog/product-search';

const item = (id: string, categoryCode: string, category: string, name: string, specs = '', size = '', brand = 'Acme') =>
  ({ id, categoryCode, category, name, brand, sku: 'SKU-' + id, specs, size });
const index = buildIndex([
  item('ram16', 'RAM', 'RAM', 'Corsair Vengeance 16 GB (2 x 8 GB) DDR5-4800 Memory', '16 GB DDR5 DIMM', '16 GB', 'Corsair'),
  item('ram32', 'RAM', 'RAM', 'Corsair Dominator 32 GB (2 x 16 GB) DDR5-6000 Memory', '32 GB DDR5 DIMM', '32 GB', 'Corsair'),
  item('sodimm', 'RAM', 'RAM', 'Kingston 16 GB (1 x 16 GB) DDR4 SODIMM', '16 GB DDR4 SO-DIMM', '16 GB'),
  item('ssd', 'SSD', 'Ổ SSD', 'ADATA 1 TB M.2 NVME', '1000 GB', '1000 GB'),
  item('hdd', 'HDD', 'Ổ HDD', 'Seagate Exos 1000 GB', '1000 GB', '1000 GB'),
  item('gpu', 'GPU', 'Card màn hình', 'Asus GeForce RTX 4060 Ti 16 GB Video Card', '16', '16 GB'),
  item('cpu', 'CPU', 'Bộ vi xử lý', 'AMD Ryzen 5 7600X Processor', 'AM5', '', 'AMD'),
  item('psu', 'PSU', 'Bộ nguồn', 'Acme 650 W Power Supply', '650 W 80+ Gold'),
  item('screen', 'SCREEN', 'Màn hình', 'Màn hình ThinkPad 14″ · 30 pin', 'Laptop'),
  item('battery', 'LAPTOP_BATTERY', 'Pin laptop', 'Pin ngoài ThinkPad T480'),
  item('keyboard', 'KEYBOARD', 'Bàn phím', 'Bàn phím ThinkPad T480'),
  item('liquid', 'FAN', 'Quạt', 'Acme 240 CPU Cooler', 'liquid'),
  item('air', 'FAN', 'Quạt', 'Acme A500 CPU Cooler', 'air'),
]);
const find = (text: string) => searchIndex(index, text).map(h => h.id).sort();

describe('product search', () => {
  it.each([
    ['ddr5 ram', ['ram16', 'ram32']],
    ['ram 16gb', ['ram16', 'sodimm']],
    ['RAM 16 GB', ['ram16', 'sodimm']],
    ['ram laptop', ['sodimm']],
    ['màn hình', ['screen']], ['man hinh', ['screen']], ['30 pin', ['screen']],
    ['pin', ['battery']], ['pin thinkpad', ['battery']],
    ['ổ cứng', ['hdd', 'ssd']], ['ổ cứng ssd 1tb', ['ssd']], ['o cung 1 tb', ['hdd', 'ssd']],
    ['card đồ họa', ['gpu']], ['card màn hình rtx4060', ['gpu']], ['vga 16gb', ['gpu']],
    ['nguồn 650w', ['psu']], ['nguon 65w', []], ['ryzen 7600', ['cpu']], ['ryzen 760', []],
    ['tản nhiệt nước', ['liquid']], ['quạt cpu', ['air', 'liquid']],
    ['sku-cpu', ['cpu']], ['corsair', ['ram16', 'ram32']], ['???', []], ['(.*', []],
  ])('finds %s', (text, ids) => { expect(find(text)).toEqual(ids); });

  it.each([
    ['corsiar ddr5', 'corsair ddr5'], ['ryzn 7600', 'ryzen 7600'], ['bàn phin', 'ban phim'], ['mainbord', 'mainboard'],
  ])('corrects %s', (typed, fixed) => { expect(correctTypos(typed, index)).toBe(fixed); });

  it('never guesses a model number or an unrelated word', () => {
    expect(correctTypos('rtx 4061', index)).toBeNull();
    expect(correctTypos('t481', index)).toBeNull();
    expect(correctTypos('xyzabc', index)).toBeNull();
  });
});
