import { buildNeeds } from '../src/modules/services/build-request';
import { checkFit, createBuilder, gpuUse, matchesWords, readCpu, readGpu, swapOptions, threeBuilds, type BuildRules, type Part } from '../src/modules/services/pc-builder';

const part = (categoryCode: string, name: string, price: number, specs: Record<string, string> = {}): Part =>
  ({ id: name, categoryCode, name, price: price * 1e6, specs, warrantyMonths: 12 });
const stock = [
  part('CPU', 'Intel Core i5-12400F 2.5 GHz 6-Core Processor', 3, { socket: 'LGA 1700' }),
  part('CPU', 'Intel Core i5-12400 2.5 GHz 6-Core Processor', 3.6, { socket: 'LGA 1700' }),
  part('CPU', 'AMD Ryzen 7 7800X3D 4.2 GHz 8-Core Processor', 10.5, { socket: 'AM5' }),
  part('MAINBOARD', 'Gigabyte B660M D2H DDR4 Micro ATX LGA1700 Motherboard', 2.7, { socket: 'LGA 1700', 'Memory Type': 'DDR4' }),
  // Sold as DDR4 by the import, but this board takes DDR5.
  part('MAINBOARD', 'Asus PRIME Z690-P ATX LGA1700 Motherboard', 1, { socket: 'LGA 1700', 'Memory Type': 'DDR4' }),
  part('MAINBOARD', 'MSI MAG B650 TOMAHAWK WIFI ATX AM5 Motherboard', 5.2, { socket: 'AM5', 'Memory Type': 'DDR5' }),
  part('RAM', 'Kingston 16 GB (2 x 8 GB) DDR4-3200 SO-DIMM Memory', 0.1),
  part('RAM', 'Kingston 16 GB (2 x 8 GB) DDR4-3200 CL16 Memory', 1),
  part('RAM', 'Kingston 32 GB (2 x 16 GB) DDR4-3200 CL16 Memory', 1.8),
  part('RAM', 'Kingston 32 GB (2 x 16 GB) DDR5-6000 CL36 Memory', 2.9),
  part('GPU', 'PNY GeForce RTX 3060 12GB 12 GB Video Card', 7.5, { VRAM: '12' }),
  part('GPU', 'Asus GeForce RTX 3060 Ti 8 GB Video Card', 8.5, { VRAM: '8' }),
  part('GPU', 'Inno3D GeForce RTX 4090 24 GB Video Card', 50, { VRAM: '24' }),
  part('SSD', 'Lexar NM710 500 GB M.2-2280 PCIe 4.0 X4 NVME', 1.2),
  part('SSD', 'Crucial P5 1 TB M.2-2280 PCIe 4.0 X4 NVME', 2),
  part('SSD', 'Crucial MX500 1 TB 2.5" Solid State Drive', 0.5),
  part('PSU', 'Silverstone DA700 700 W ATX Power Supply', 0.1),
  part('PSU', 'Corsair CX450 450 W 80+ Bronze Certified ATX Power Supply', 1),
  part('PSU', 'Corsair RM650 650 W 80+ Gold Certified ATX Power Supply', 2.2),
  part('PSU', 'Corsair RM1200 1200 W 80+ Gold Certified ATX Power Supply', 5),
  part('CASE', 'GameMax Expedition MicroATX Mini Tower Case', 0.9),
  part('CASE', 'BitFenix Nova Mesh SE ATX Mid Tower Case', 1.2),
  part('FAN', 'Unknown cooler 50 CFM CPU Cooler', 0.1),
  part('FAN', 'Deepcool AK400 66.47 CFM CPU Cooler', 0.6),
];
const builder = (rules: Partial<BuildRules> = {}, parts = stock) =>
  createBuilder(parts, { purpose: 'gaming', needs: buildNeeds(), psuForm: 'ATX', ...rules });

describe('pc builder', () => {
  it('trusts the name over wrong imported figures', () => {
    expect(readCpu('AMD Ryzen 9 5900X 3.7 GHz 12-Core Processor', { coreCount: '8' })).toMatchObject({ cores: 12, graphics: false });
    expect(readCpu('Intel Core i3-12100 3.3 GHz Quad-Core Processor')).toMatchObject({ cores: 4, graphics: true });
    expect(readCpu('Intel Core i5-12400F 2.5 GHz 6-Core Processor')?.graphics).toBe(false);
    expect(readCpu('Một con chip lạ 8-Core')).toBeNull();
    const speed = (name: string) => readGpu(name, { VRAM: '8' })!.speed;
    expect(speed('GeForce RTX 3060 Ti')).toBeGreaterThan(speed('GeForce RTX 3060'));
    expect(speed('GeForce RTX 4070 Ti')).toBeGreaterThan(speed('GeForce RTX 4070'));
  });

  it('finds the cheapest working PC and nothing below its price', () => {
    const low = builder().cheapest()!;
    // 12400F + B660M + 16 GB + RTX 3060 + 500 GB + 650 W + small case + AK400
    expect(Math.round(low.total / 1e5)).toBe(191);
    expect(threeBuilds(builder(), low.total - 1).fastest).toBeNull();
    expect(threeBuilds(builder(), low.total).fastest?.total).toBe(low.total);
  });

  it.each([19.1, 20, 21, 25, 30, 90])('joins only parts that fit at %s million', millions => {
    const { fastest, balanced, saver } = threeBuilds(builder(), millions * 1e6);
    const builds = [fastest, balanced, saver].flatMap(b => b ?? []);
    expect(builds.length).toBeGreaterThan(0);
    builds.forEach((b, i) => {
      const parts = [b.cpu, b.board, b.ram, b.gpu!, b.ssd, b.psu, b.pcCase, b.cooler];
      expect(parts.reduce((sum, p) => sum + p.price, 0)).toBe(b.total);
      expect(b.total).toBeLessThanOrEqual(millions * 1e6);
      if (i) expect(b.total).toBeLessThan(builds[i - 1].total);
      expect(b.board.specs.socket).toBe(b.cpu.specs.socket);
      expect(b.ram.name).toContain(b.board.specs['Memory Type']);
      expect(parts.map(p => p.name).join()).not.toMatch(/Z690-P|SO-DIMM|MX500|DA700|Unknown/);
      expect(Number(b.psu.name.match(/(\d+) W/)![1])).toBeGreaterThanOrEqual(b.psuWatts);
      if (/RTX 4090|3060 Ti/.test(b.gpu!.name)) expect(b.pcCase.name).not.toContain('MicroATX');
      if (b.gpu!.name.includes('4090')) expect(b.cpu.name).toContain('7800X3D');
    });
  });

  it('picks up a part the shop has just added', () => {
    const added = part('GPU', 'MSI GeForce RTX 5060 Ti 8 GB Video Card', 8, { VRAM: '8' });
    expect(builder().best(20e6)!.gpu!.name).not.toBe(added.name);
    expect(builder({}, [...stock, added]).best(20e6)!.gpu!.name).toBe(added.name);
  });

  it('follows the stated needs and skips the card for office work', () => {
    const office = builder({ purpose: 'office' }).best(15e6)!;
    expect(office.gpu).toBeNull();
    expect(office.cpu.name).not.toContain('12400F');
    expect(builder({ needs: buildNeeds('RAM 32GB, SSD 1TB') }).cheapest()).toMatchObject({
      ram: { name: expect.stringContaining('32 GB') }, ssd: { name: expect.stringContaining('1 TB') } });
    expect(builder({ memoryType: 'DDR5' }).cheapest()!.cpu.specs.socket).toBe('AM5');
    expect(builder({ modernOnly: true }).cheapest()).toBeNull();
  });

  it('suggests only machines that pass the same check as a swapped part', () => {
    for (const purpose of ['gaming', 'office', 'coding', 'workstation'] as const) {
      for (const budget of [12, 20, 30, 80, 150]) {
        const pc = builder({ purpose }).best(budget * 1e6);
        if (pc) expect(checkFit(pc)).toEqual({ psuWatts: pc.psuWatts });
      }
    }
  });

  it('calls a card fit for 4K only when it has the speed and the memory (BR-114)', () => {
    const use = (name: string, vram: string) => gpuUse(readGpu(name, { VRAM: vram })!);
    for (const [name, vram, text] of [['RTX 5070', '12', '1440p mức cao'], ['RTX 4070 Ti', '12', '1440p mức cao'], ['RTX 3080', '10', '1440p mức vừa'],
      ['RTX 4060 Ti', '16', '1440p mức vừa'], ['RTX 3060', '12', '1080p'], ['RTX 5070 Ti', '16', '4K'], ['RX 7900 XT', '20', '4K'], ['RTX 5090', '32', '4K']]) {
      expect(use(name, vram)).toBe('hợp chơi game ' + text);
    }
  });

  it('keeps Mini ITX boards for small machines', () => {
    const itx = part('MAINBOARD', 'Gigabyte B660I AORUS PRO DDR4 Mini ITX LGA1700 Motherboard', 1.5, { socket: 'LGA 1700', 'Memory Type': 'DDR4' });
    expect(builder({}, [...stock, itx]).cheapest()!.board.name).toContain('B660M');
  });

  it('searches swap options by whole words', () => {
    const kit = 'G.Skill Ripjaws V 16 GB (2 x 8 GB) DDR4-3200 CL16 Memory';
    for (const q of ['', '16 GB', '16gb g.skill', 'ripjaws ddr4', 'DDR4-3200']) expect(matchesWords(kit, q)).toBe(true);
    for (const q of ['32 GB', '6GB', 'corsair', 'ddr5']) expect(matchesWords(kit, q)).toBe(false);
    expect(matchesWords('Nguồn PC 650W 80+ Gold', 'nguồn 650 w')).toBe(true);
  });

  it('offers only parts that fit the rest of the machine (BR-113)', () => {
    const pc = builder().cheapest()!; // 12400F, B660M DDR4, RTX 3060, 650 W Gold, Micro ATX case, AK400
    const current = [pc.cpu, pc.board, pc.ram, pc.gpu!, pc.ssd, pc.psu, pc.pcCase, pc.cooler];
    const offered = (code: string, from = current) => swapOptions(stock, from, code).map(o => o.part.name);
    expect(offered('CPU')).toEqual(['Intel Core i5-12400 2.5 GHz 6-Core Processor']); // no AM5
    expect(offered('MAINBOARD')).toEqual([]); // the Z690-P is unconfirmed, the B650 has another socket
    expect(offered('RAM')).toEqual(['Kingston 32 GB (2 x 16 GB) DDR4-3200 CL16 Memory']);
    expect(offered('PSU')).toEqual(['Corsair RM1200 1200 W 80+ Gold Certified ATX Power Supply']); // 450 W is too weak, 700 W has no rating
    expect(offered('FAN')).toEqual([]);
    expect(offered('GPU')).toEqual([]); // 200 W cards need the larger case
    const roomy = current.map(p => p.categoryCode === 'CASE' ? stock.find(s => /Nova Mesh/.test(s.name))! : p);
    expect(offered('GPU', roomy)).toEqual(['Asus GeForce RTX 3060 Ti 8 GB Video Card']); // the 4090 needs more watts
    const strong = roomy.map(p => p.categoryCode === 'PSU' ? stock.find(s => /RM1200/.test(s.name))! : p);
    expect(offered('GPU', strong)).toHaveLength(2);
    expect(offered('CASE', strong)).toHaveLength(1);
    expect(offered('CPU', current.slice(1))).toEqual([]);
    // Without a card the CPU must have its own graphics.
    const office = builder({ purpose: 'office' }).cheapest()!;
    expect(swapOptions(stock, [office.cpu, office.board, office.ram, office.ssd, office.psu, office.pcCase, office.cooler], 'CPU')).toEqual([]);
  });
});
