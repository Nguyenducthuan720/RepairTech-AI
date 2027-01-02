import { GAME_4K, type BuildNeeds } from './build-request';
import type { PcBuildPurpose } from './services.dto';

/** Joins live stock into whole PCs (BR-110, BR-111). Pure functions: no database, no AI. */
export interface Part {
  id: string; name: string; categoryCode: string; price: number; warrantyMonths: number; specs: Record<string, string>;
}
export interface PcBuild {
  cpu: Part; board: Part; ram: Part; gpu: Part | null; ssd: Part; psu: Part; pcCase: Part; cooler: Part;
  total: number; score: number; psuWatts: number;
}
export interface BuildRules {
  purpose: PcBuildPurpose; needs: BuildNeeds; memoryType?: string; psuForm: 'ATX' | 'SFX'; modernOnly?: boolean;
}

const KEEP = 20;
const number = (value?: string) => Number(value?.match(/\d+(?:\.\d+)?/)?.[0] ?? 0);

/** Evenly spaced picks from a list sorted by price, always with the cheapest and the dearest. */
export function spread<T>(items: T[], count: number) {
  return items.length <= count ? items
    : Array.from({ length: count }, (_, i) => items[Math.round(i * (items.length - 1) / (count - 1))]);
}
/** Drops a part when another one costs no more and is at least as good. */
function bestValue<T extends { part: Part }>(items: T[], worth: (item: T) => number) {
  const kept: T[] = [];
  for (const item of [...items].sort((a, b) => a.part.price - b.part.price || worth(b) - worth(a))) {
    if (!kept.length || worth(item) > worth(kept[kept.length - 1])) kept.push(item);
  }
  return kept;
}

const WORDS: Record<string, number> = { dual: 2, quad: 4 };
/** Speed by chip name. The imported core counts and watts are partly wrong, so the name wins. */
export function readCpu(name: string, specs: Record<string, string> = {}) {
  const named = name.match(/\b(\d{1,2}|Dual|Quad)-Core\b/i)?.[1].toLowerCase();
  const cores = named ? WORDS[named] ?? Number(named) : number(specs.coreCount);
  const intel = name.match(/\bi([3579])-(1[2-4])\d{3}([A-Z]*)/i);
  const ultra = name.match(/\bCore Ultra ([579])\s+2\d{2}([A-Z]*)/i);
  const ryzen = name.match(/\bRyzen [3579] (?:PRO )?([5789])\d{3}([A-Z0-9]*)/i);
  if (!cores || !(intel || ultra || ryzen)) return null;
  const suffix = ((intel?.[3] ?? ultra?.[2] ?? ryzen?.[2]) || '').toUpperCase();
  const perCore = intel ? { 12: 100, 13: 107, 14: 109 }[intel[2]]! : ultra ? 112 : { 5: 93, 7: 108, 8: 100, 9: 118 }[ryzen![1]]!;
  // Intel chips mix fast cores with small ones worth about half.
  const fast = ryzen ? cores : Math.min(cores, { 3: 4, 5: 6, 7: 8, 9: 8 }[(intel ?? ultra)![1]]!);
  return {
    cores,
    game: perCore * (cores <= 4 ? 0.78 : cores <= 6 ? 0.94 : 1) * (suffix.startsWith('X3D') ? 1.2 : suffix.startsWith('K') ? 1.04 : 1),
    multi: perCore * (fast + 0.55 * (cores - fast)),
    // Boost draw, not the rated figure. The imported watts are only usable for Ryzen.
    watts: Math.max(cores >= 16 ? 250 : cores >= 12 ? 200 : cores >= 6 ? 150 : 90, ryzen ? number(specs.power) * 1.35 : 0),
    graphics: !suffix.includes('F') && (ryzen ? +ryzen[1] >= 7 || suffix.startsWith('G') : true),
    modern: ryzen?.[1] === '9',
  };
}

// Rounded 1440p speed (RTX 3060 = 100) and board power. Longer names first: the first match wins.
const GPUS: [RegExp, number, number][] = [
  [/RTX 5090/, 400, 575], [/RTX 5080/, 305, 360], [/RTX 5070 Ti/, 279, 300], [/RTX 5070/, 230, 250], [/RTX 5060 Ti/, 160, 180], [/RTX 5060/, 138, 145], [/RTX 5050/, 90, 130],
  [/RTX 4090/, 343, 450], [/RTX 4080/, 290, 320], [/RTX 4070 Ti/, 235, 285], [/RTX 4070 SUPER/, 222, 220], [/RTX 4070/, 195, 200], [/RTX 4060 Ti/, 142, 165], [/RTX 4060/, 115, 115],
  [/RTX 3090/, 220, 350], [/RTX 3080 Ti/, 215, 350], [/RTX 3080/, 190, 320], [/RTX 3070 Ti/, 158, 290], [/RTX 3070/, 148, 220], [/RTX 3060 Ti/, 130, 200], [/RTX 3060/, 100, 170], [/RTX 3050/, 72, 130],
  [/RX 9070 XT/, 279, 304], [/RX 9070/, 248, 220], [/RX 9060 XT/, 160, 160],
  [/RX 7900 XTX/, 300, 355], [/RX 7900 XT/, 250, 315], [/RX 7900 GRE/, 215, 260], [/RX 7800 XT/, 200, 263], [/RX 7700 XT/, 170, 245], [/RX 7600/, 112, 165],
  [/RX 6800 XT/, 195, 300], [/RX 6800/, 170, 250], [/RX 6750 XT|RX 6700 XT/, 135, 250], [/RX 6650 XT|RX 6600 XT/, 108, 180], [/RX 6600/, 92, 132], [/RX 6500 XT/, 45, 107], [/RX 6400/, 33, 53],
];
export function readGpu(name: string, specs: Record<string, string> = {}) {
  const found = GPUS.find(([pattern]) => new RegExp(pattern.source + '\\b', 'i').test(name));
  const vram = number(specs.VRAM) || number(name.match(/\b\d{1,2} ?GB\b/i)?.[0]);
  return found && vram ? { speed: found[1], watts: found[2], vram, psu: number(specs['Minimum PSU']), nvidia: /RTX/i.test(name) } : null;
}

/** What a card is good for in games. Fast is not enough: 4K also needs the memory. */
export const gpuUse = ({ speed, vram }: { speed: number; vram: number }) =>
  speed >= GAME_4K.gpuSpeed && vram >= GAME_4K.vramGb ? 'hợp chơi game 4K' : speed >= 190 && vram >= 12 ? 'hợp chơi game 1440p mức cao'
  : speed >= 130 ? 'hợp chơi game 1440p mức vừa' : speed >= 90 ? 'hợp chơi game 1080p' : 'game nhẹ, 1080p mức thấp';

const capacity = (p: Part) => {
  const m = (p.specs.Capacity || p.name).match(/(\d+(?:\.\d+)?)\s*(GB|TB)\b/i);
  return m ? Number(m[1]) * (m[2].toUpperCase() === 'TB' ? 1000 : 1) : 0;
};
const boardSize = (p: Part) => /micro ?-?atx/i.test(p.name + p.specs.size) ? 2 : /mini ?-?itx|\bITX\b/i.test(p.name + p.specs.size) ? 1 : 3;
const MAKERS = /^(?:Corsair|G\.?Skill|Kingston|Crucial|Samsung|Western Digital|WD|TEAMGROUP|ADATA|Lexar|Seasonic|MSI|be quiet!|Cooler Master|Thermaltake|Deepcool|EVGA|Gigabyte|Asus|FSP|Silverstone|NZXT|Super Flower|Montech)\b/i;
/** The cheapest first. Most imported parts share a price, so quality then decides. */
const cheapest = (quality: (p: Part) => number) => (a: Part, b: Part) =>
  a.price - b.price || +MAKERS.test(b.name) - +MAKERS.test(a.name) || quality(b) - quality(a) || b.warrantyMonths - a.warrantyMonths || a.id.localeCompare(b.id);
// The stock data lists no sockets for coolers. These families fit AM4, AM5 and LGA 1700; others need a socket entry.
const COOLERS: [RegExp, number][] = [
  [/Liquid Freezer II{1,2} (?:360|420)/i, 300], [/Peerless Assassin 120|Peerless Assassin 66|Phantom Spirit 120|AK620/i, 210],
  [/A40PRO|AK400|Hyper 212 (?:Halo|Spectrum V3)/i, 150],
];

const coolerWatts = (p: Part, socket: string) => {
  const known = COOLERS.find(([family]) => family.test(p.name))?.[1];
  return known ?? (p.specs.socket?.includes(socket) ? 150 : 0);
};

// What each part is, and null when its fit cannot be confirmed (BR-111). Suggesting and swapping share these.
type Cpu = NonNullable<ReturnType<typeof readCpu>>;
type Gpu = NonNullable<ReturnType<typeof readGpu>>;
function readBoard(part: Part) {
  const named = part.name.match(/\bDDR[45]\b/i)?.[0].toUpperCase() ?? (/\bD4\b/.test(part.name) ? 'DDR4' : undefined);
  const ddr = named ?? part.specs['Memory Type'];
  const { socket } = part.specs;
  // LGA 1700 boards exist in both kinds and the DDR4 ones say so in their name.
  return !socket || !ddr || (socket === 'LGA 1700' && ddr === 'DDR4' && !named) ? null : { part, socket, ddr, size: boardSize(part) };
}
const ramSpeed = (p: Part) => number(p.name.match(/DDR[45]-(\d+)/i)?.[1]);
function readRam(part: Part) {
  const ddr = part.specs['Memory Type'] ?? part.name.match(/DDR[45]/i)?.[0].toUpperCase();
  const speed = ramSpeed(part);
  const ok = /\(2 x /i.test(part.name) && !/so-?\s?dimm|laptop|notebook|registered|\bECC\b/i.test(part.name + ' ' + part.specs['Form Factor'])
    && (ddr === 'DDR4' ? speed >= 3000 && speed <= 3600 : ddr === 'DDR5' && speed >= 5200 && speed <= 6000);
  return ok ? { part, ddr: ddr!, gb: capacity(part) } : null;
}
function readSsd(part: Part) {
  const gen = number(part.name.match(/PCIe ([345])\./i)?.[1]);
  return gen && /M\.2-2280/i.test(part.name) && /NVME/i.test(part.name) && !/heat ?sink/i.test(part.name) ? { part, gb: capacity(part), gen } : null;
}
const isGold = (p: Part) => /\b(?:Gold|Platinum|Titanium)\b/i.test(p.name);
function readPsu(part: Part) {
  const watts = number((part.specs.Wattage || part.name).match(/(\d{3,4})\s*W\b/i)?.[1]);
  return !/\b(?:Flex|TFX)\b/i.test(part.name) && /\b(?:Bronze|Silver|Gold|Platinum|Titanium)\b/i.test(part.name)
    ? { part, watts, gold: isGold(part), form: part.specs['Form Factor'] ?? part.name.match(/\b(ATX|SFX)\b/i)?.[0] } : null;
}
const readCase = (part: Part) => /Power Supply/i.test(part.name) ? null : { part, size: boardSize(part), full: /Full Tower|XL/i.test(part.name) };
const psuNeed = (cpu: Cpu, gpu: Gpu | null) => ({
  watts: Math.max(450, gpu?.psu ?? 0, Math.ceil((cpu.watts + (gpu?.watts ?? 0) + 100) / 0.75 / 50) * 50), gold: !!gpu && gpu.watts >= 200,
});
const caseFits = (box: { size: number; full: boolean }, board: number, liquid: boolean, gpu: Gpu | null) =>
  box.size >= board && (!liquid || box.full) && (!gpu || gpu.watts < 200 || box.size === 3);

type Slots = Pick<PcBuild, 'cpu' | 'board' | 'ram' | 'gpu' | 'ssd' | 'psu' | 'pcCase' | 'cooler'>;
/** The power supply a whole machine needs, or null when one part does not fit the others. */
export function checkFit(pc: Slots): { psuWatts: number } | null {
  const cpu = readCpu(pc.cpu.name, pc.cpu.specs), board = readBoard(pc.board), ram = readRam(pc.ram), psu = readPsu(pc.psu), box = readCase(pc.pcCase);
  const gpu = pc.gpu && readGpu(pc.gpu.name, pc.gpu.specs);
  if (!cpu || !board || !ram || !psu || !box || !readSsd(pc.ssd) || (pc.gpu ? !gpu : !cpu.graphics)) return null;
  const need = psuNeed(cpu, gpu);
  const cooling = coolerWatts(pc.cooler, board.socket);
  return pc.cpu.specs.socket === board.socket && ram.ddr === board.ddr && psu.watts >= need.watts && (psu.gold || !need.gold)
    && cooling >= cpu.watts && caseFits(box, board.size, cooling === 300, gpu) ? { psuWatts: need.watts } : null;
}
// "32 GB" is one word, so it does not match a 3200 MHz kit of 8 GB.
const wordsOf = (text: string) => text.toLowerCase().replace(/(\d)\s+(?=(?:gb|tb|w)\b)/g, '$1').split(/[^\p{L}\p{N}.]+/u).filter(Boolean);
/** Whether every typed word starts a word of the text. */
export function matchesWords(text: string, query = '') {
  const words = wordsOf(text);
  return wordsOf(query).every(q => words.some(w => w.startsWith(q)));
}
const SLOT: Record<string, keyof Slots> = { CPU: 'cpu', MAINBOARD: 'board', RAM: 'ram', GPU: 'gpu', SSD: 'ssd', PSU: 'psu', CASE: 'pcCase', FAN: 'cooler' };
/** Parts that can replace one part while all the others stay (BR-113), cheapest first. */
export function swapOptions(stock: Part[], current: Part[], code: string) {
  const pc = Object.fromEntries(Object.entries(SLOT).map(([c, slot]) => [slot, current.find(p => p.categoryCode === c) ?? null])) as unknown as Slots;
  if (!SLOT[code] || !pc[SLOT[code]] || Object.entries(pc).some(([slot, part]) => !part && slot !== 'gpu')) return [];
  const form = readPsu(pc.psu)?.form;
  return stock.filter(p => p.categoryCode === code && p.id !== pc[SLOT[code]]!.id && (code !== 'PSU' || readPsu(p)?.form === form))
    .flatMap(part => { const fit = checkFit({ ...pc, [SLOT[code]]: part }); return fit ? [{ part, ...fit }] : []; })
    .sort((a, b) => cheapest(() => 0)(a.part, b.part));
}

const RAM_GAIN: Record<PcBuildPurpose, Record<number, number>> = {
  gaming: { 16: 1, 32: 1.05, 64: 1.05 }, office: { 16: 1, 32: 1.06 },
  coding: { 16: 1, 32: 1.25, 64: 1.35 }, workstation: { 32: 1, 64: 1.15 },
};

export function createBuilder(stock: Part[], rules: BuildRules) {
  const { purpose, needs, psuForm, modernOnly, memoryType = 'any' } = rules;
  const discrete = purpose === 'gaming' || purpose === 'workstation' || needs.vramGb > 0 || needs.gpuSpeed > 0 || needs.nvidia;
  const parts = (code: string) => stock.filter(p => p.categoryCode === code);
  // Real work stops gaining from more cores, so spare money is left with the customer.
  const cpuWorth = (c: Cpu) => purpose === 'gaming' ? c.game : Math.min(c.multi, purpose === 'office' ? 700 : 2000);

  // Step 2: per group, keep the best value at every price level.
  const readCpus = parts('CPU').flatMap(part => {
    const info = readCpu(part.name, part.specs);
    return info && part.specs.socket && (discrete || info.graphics) && (!modernOnly || info.modern) ? [{ part, ...info, socket: part.specs.socket }] : [];
  });
  const sockets = [...new Set(readCpus.map(c => c.socket))];
  const cpus = sockets.flatMap(socket => spread(bestValue(readCpus.filter(c => c.socket === socket), cpuWorth), Math.ceil(KEEP / sockets.length)));

  const readBoards = parts('MAINBOARD').flatMap(part => {
    const board = readBoard(part);
    // A Mini ITX board has two RAM slots and one expansion slot: only for small machines.
    return board && (board.size > 1 || psuForm === 'SFX') && (memoryType === 'any' || memoryType === board.ddr) ? [board] : [];
  }).sort((a, b) => a.part.price - b.part.price);
  const boards = new Map(sockets.map(s => [s, spread(readBoards.filter(b => b.socket === s), Math.ceil(KEEP / sockets.length))]));

  const kits = parts('RAM').flatMap(p => readRam(p) ?? []);
  const rams = ['DDR4', 'DDR5'].flatMap(ddr => [16, 32, 64].flatMap(gb => {
    if (gb < needs.ramGb || !RAM_GAIN[purpose][gb]) return [];
    const part = kits.filter(k => k.ddr === ddr && k.gb === gb).map(k => k.part).sort(cheapest(ramSpeed))[0];
    return part ? [{ part, ddr, gb, gain: RAM_GAIN[purpose][gb] }] : [];
  }));

  const gpus = !discrete ? [null] : spread(bestValue(parts('GPU').flatMap(part => {
    const info = readGpu(part.name, part.specs);
    return info && info.vram >= Math.max(needs.vramGb, purpose === 'workstation' ? 16 : 0) && info.speed >= needs.gpuSpeed
      && (!needs.nvidia || info.nvidia) && (!modernOnly || /RTX 50\d\d/i.test(part.name)) ? [{ part, ...info }] : [];
  }), g => g.speed), KEEP);

  const drives = parts('SSD').flatMap(p => readSsd(p) ?? []);
  const ssds = bestValue([500, 1000, 2000].flatMap(gb => {
    if (gb < needs.ssdGb || (purpose === 'workstation' && gb < 1000) || (purpose === 'office' && gb > 1000 && needs.ssdGb < 2000)) return [];
    return [3, 4, 5].flatMap(gen => {
      const part = drives.filter(d => d.gb === gb && d.gen === gen).map(d => d.part).sort(cheapest(() => 0))[0];
      return part ? [{ part, gain: { 500: 1, 1000: 1.06, 2000: 1.09 }[gb]! * { 3: 0.985, 4: 1, 5: purpose === 'workstation' ? 1.005 : 1 }[gen]! }] : [];
    });
  }), s => s.gain);

  const quality = cheapest(p => +isGold(p) * 2 + +/Fully Modular/i.test(p.name));
  const psus = parts('PSU').flatMap(p => readPsu(p) ?? []).filter(p => p.form === psuForm).sort((a, b) => quality(a.part, b.part));

  const readCases = parts('CASE').flatMap(p => readCase(p) ?? []).sort((a, b) => a.part.price - b.part.price);
  const cases = [readCases.filter(c => c.size < 3), readCases.filter(c => c.size === 3 && !c.full), readCases.filter(c => c.full)]
    .flatMap(group => spread(group, Math.floor(KEEP / 3)));
  const coolers = parts('FAN').filter(p => p.specs.socket || COOLERS.some(([family]) => family.test(p.name)))
    .sort(cheapest(() => 0)).map(part => ({ part }));

  // The least that the steps still to come can cost; a partial build above it can stop at once.
  const least = (items: ({ part: Part } | null)[]) => Math.min(...items.map(i => i?.part.price ?? 0));
  const after = { psu: least(cases), ssd: 0, gpu: 0, ram: 0 };
  after.ssd = after.psu + least(psus) + least(coolers);
  after.gpu = after.ssd + least(ssds);
  after.ram = after.gpu + least(gpus);

  /** Steps 3 and 4: join part by part, drop what does not fit or costs too much, keep the best by `worth`. */
  function search(budget: number, worth: (score: number, total: number) => number): PcBuild | null {
    let best: PcBuild | null = null;
    const topSsd = Math.max(...ssds.map(s => s.gain));
    const psuFor = new Map<string, Part | undefined>();
    let bestWorth = -Infinity;
    for (const cpu of cpus) {
      const cooling = coolers.find(c => coolerWatts(c.part, cpu.socket) >= cpu.watts);
      if (!cooling) continue;
      const liquid = coolerWatts(cooling.part, cpu.socket) === 300;
      for (const board of boards.get(cpu.socket) ?? []) {
        // Board prices follow their power stages: a dear CPU on the cheapest board throttles.
        if (board.part.price < cpu.part.price / 3) continue;
        const boardGain = Math.min(board.part.price, cpu.part.price * 0.8) ** 0.03;
        for (const ram of rams) {
          const withRam = cpu.part.price + board.part.price + ram.part.price;
          if (ram.ddr !== board.ddr || withRam + after.ram > budget) continue;
          for (const gpu of gpus) {
            const withGpu = withRam + (gpu?.part.price ?? 0);
            // A card far faster than the CPU waits for it in games.
            if (withGpu + after.gpu > budget || (gpu && purpose === 'gaming' && gpu.speed > (cpu.game - 50) * 5.5)) continue;
            const need = psuNeed(cpu, gpu);
            const psuWatts = need.watts;
            const key = psuWatts + ':' + need.gold;
            if (!psuFor.has(key)) psuFor.set(key, psus.find(p => p.watts >= psuWatts && (p.gold || !need.gold))?.part);
            const psu = psuFor.get(key);
            if (!psu) continue;
            const base = gpu ? purpose === 'gaming' ? gpu.speed ** 0.62 * cpuWorth(cpu) ** 0.38 : gpu.speed ** 0.45 * cpuWorth(cpu) ** 0.55 : cpuWorth(cpu) ** 0.8;
            const before = base * ram.gain * boardGain;
            const caseCap = gpu ? Math.max(2_200_000, cpu.part.price * 0.35) : 1_300_000;
            // Nothing below this point can beat the best build so far.
            if (worth(before * topSsd * caseCap ** 0.02, withGpu + after.gpu) < bestWorth) continue;
            for (const ssd of ssds) {
              const withPsu = withGpu + ssd.part.price + psu.price + cooling.part.price;
              if (withPsu + after.psu > budget || worth(before * ssd.gain * caseCap ** 0.02, withPsu + after.psu) < bestWorth) continue;
              for (const box of cases) {
                const total = withPsu + box.part.price;
                if (total > budget) continue;
                if (!caseFits(box, board.size, liquid, gpu)) continue;
                const score = before * ssd.gain * Math.min(box.part.price, caseCap) ** 0.02;
                const value = worth(score, total);
                if (value < bestWorth || (value === bestWorth && best && total >= best.total)) continue;
                bestWorth = value;
                best = { cpu: cpu.part, board: board.part, ram: ram.part, gpu: gpu?.part ?? null, ssd: ssd.part, psu, pcCase: box.part,
                  cooler: cooling.part, total, score, psuWatts };
              }
            }
          }
        }
      }
    }
    return best;
  }
  return {
    best: (budget: number) => search(budget, score => score),
    cheapest: () => search(Infinity, (_, total) => -total),
  };
}

/** Step 5: fastest within the budget, then at most 90% and 75% of its price. */
export function threeBuilds(builder: ReturnType<typeof createBuilder>, budget: number) {
  const fastest = builder.best(budget);
  if (!fastest) return { fastest };
  const balanced = builder.best(fastest.total * 0.9);
  const saver = balanced ? builder.best(Math.min(fastest.total * 0.75, balanced.total * 0.9)) : null;
  const low = builder.cheapest()!;
  const above = balanced ?? fastest;
  return { fastest, balanced, saver: saver ?? (low.total < above.total ? low : null) };
}
