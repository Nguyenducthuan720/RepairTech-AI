import { fold, parseShopping } from '../catalog/shopping-query';
import type { PcBuildPurpose } from './services.dto';

export interface BuildNeeds {
  ramGb: number;
  ssdGb: number;
  vramGb: number;
  gpuSpeed: number;
  nvidia: boolean;
  labels: string[];
}

export interface BuildRequest {
  purpose?: PcBuildPurpose;
  budgetVnd?: number;
  task: string;
}

/** Reviews call 12 GB cards such as the RTX 5070 too small for 4K, whatever their speed. */
export const GAME_4K = { gpuSpeed: 245, vramGb: 16 };

/** Read concrete needs from the customer's own words. Works without Gemini. */
export function buildNeeds(task = '', purpose?: PcBuildPurpose): BuildNeeds {
  const text = fold(task).replace(/\b(?:khong|ko) (?:can|dung|choi|chay|lam)(?: [a-z0-9]+){1,2}/g, ' ');
  const needs: BuildNeeds = { ramGb: 0, ssdGb: 0, vramGb: 0, gpuSpeed: 0, nvidia: false, labels: [] };
  const add = (label: string, change: Partial<Omit<BuildNeeds, 'labels' | 'nvidia'>>) => {
    for (const [key, value] of Object.entries(change) as [keyof typeof change, number][]) {
      needs[key] = Math.max(needs[key], value);
    }
    needs.labels.push(label);
  };
  const vram = text.match(/\b(?:vram (?:tu )?(\d{1,2})(?: ?gb)?|(\d{1,2}) ?gb vram)\b/);
  const rest = vram ? text.replace(vram[0], ' ') : text;
  const ram = rest.match(/\b(?:ram (?:tu |toi thieu )?(16|32|64)(?: ?gb)?|(16|32|64) ?gb ram)\b/);
  const ssd = rest.match(/\b(1|2) ?tb\b/);
  if (vram) add(`VRAM từ ${vram[1] ?? vram[2]} GB`, { vramGb: Number(vram[1] ?? vram[2]) });
  if (/\b(?:llm|stable diffusion|comfyui|deep learning|machine learning|ai cuc bo|train model|chay ai|cuda)\b/.test(text)) {
    // Common local AI tools depend on CUDA.
    needs.nvidia = true;
    if (vram) needs.labels.push('GPU NVIDIA cho AI cục bộ');
    else add('AI cục bộ với GPU NVIDIA, VRAM từ 16 GB', { vramGb: 16, ramGb: 32 });
  }
  if (ram) add(`RAM từ ${ram[1] ?? ram[2]} GB`, { ramGb: Number(ram[1] ?? ram[2]) });
  else if (/\b(?:docker|may ao|virtual|kubernetes|android studio|premiere|after effects|davinci|blender|3ds ?max|render|autocad|revit)\b/.test(text)) {
    add('RAM từ 32 GB cho phần mềm nặng', { ramGb: 32 });
  }
  if (ssd) add(`SSD từ ${ssd[1]} TB`, { ssdGb: Number(ssd[1]) * 1000 });
  if (purpose === 'gaming' || /\b(?:choi|game|gaming)\b/.test(text)) {
    if (/\b(?:4k|2160p)\b/.test(text)) add('Chơi game 4K', GAME_4K);
    else if (/\b(?:2k|1440p|qhd)\b/.test(text)) add('Chơi game 1440p', { gpuSpeed: 130 });
  }
  return needs;
}

const PURPOSES: [PcBuildPurpose, RegExp][] = [
  ['workstation', /\b(?:do hoa|render|thiet ke|dung phim|(?:edit|sua) (?:video|anh|phim)|photoshop|premiere|blender|3ds ?max|autocad|revit|workstation|stable diffusion|llm|chay ai|ai cuc bo|deep learning)\b/],
  ['gaming', /\b(?:game|gaming|choi|esports?|valorant|lol|pubg|gta|cs2)\b/],
  ['coding', /\b(?:lap trinh|code|coding|dev|docker|may ao)\b/],
  ['office', /\b(?:van phong|hoc tap|hoc online|hoc|word|excel|ke toan|co ban)\b/],
];

const DESKTOP = '(?:pc|may tinh ban|may ban|desktop|bo may|dan may)';
const WANTS = new RegExp(`\\b(?:build|rap|cau hinh|lap(?: rap)?|tu van|goi y|mua|can) (?:\\w+ ){0,3}${DESKTOP}\\b`
  + `|\\b${DESKTOP} (?:\\w+ ){0,4}\\d+(?:[.,]\\d+)? ?(?:tr|trieu|cu)|\\bpc build\\b`);
// "Mua RAM cho PC 2 triệu" is one part, not a whole desktop.
const PART_FOR_PC = new RegExp(`\\b(?:ram|ssd|hdd|o cung|gpu|vga|card|cpu|psu|nguon|main|mainboard|case|vo|man hinh|quat|tan nhiet|ban phim|chuot|loa|tai nghe)\\b.{0,20}\\b${DESKTOP}\\b`);
const OTHER = /\b(?:loi|hong|hu|khong (?:len|nhan|chay|vao|bat)|treo|do|lag|cham|sua|thay|nang cap|tat|man hinh (?:xanh|den)|laptop|macbook|(?:cong|phi|tien) (?:lap|rap))\b/;

/** A request for a whole desktop. Returns null for repairs, single parts and laptops.
 * `earlier` holds what the customer already said when the assistant is waiting for purpose or budget. */
export function parseBuildRequest(input: string, earlier = ''): BuildRequest | null {
  const text = fold(input);
  // Folding makes đồ họa, sửa video and "không lag" look like the symptoms đơ, sửa and lag.
  const complaints = text.replace(/\bdo hoa\b|\bsua (?:video|anh|phim)\b|\b(?:khong|ko) (?:bi )?(?:lag|treo|do|cham)\b/g, ' ');
  if (OTHER.test(complaints)) return null;
  const purpose = PURPOSES.find(([, words]) => words.test(text))?.[0];
  // "15-20 triệu" is a range. The upper end is the limit.
  const amounts = [...text.matchAll(/\b(\d+(?:[.,]\d+)?) ?(?:trieu|tr|cu)(\d| ruoi)?\b/g)]
    .map(m => Number(m[1].replace(',', '.')) + (m[2] === ' ruoi' ? 0.5 : m[2] ? Number('0.' + m[2]) : 0))
    .concat([...text.matchAll(/\b(\d{1,3}(?:[.,]\d{3}){2,3})(?!\d)/g)].map(m => Number(m[1].replace(/[.,]/g, '')) / 1e6));
  const budgetVnd = amounts.length ? Math.round(Math.max(...amounts) * 1e6) : undefined;
  if (earlier) {
    // An unrelated follow-up must not be trapped in the build questions.
    if (!purpose && !budgetVnd) return WANTS.test(text) ? parseBuildRequest(earlier) : null;
    if (!purpose && parseShopping(input)?.category) return null;
    const before = parseBuildRequest(earlier);
    return { purpose: purpose ?? before?.purpose, budgetVnd: budgetVnd ?? before?.budgetVnd,
      task: `${earlier.trim()} ${input.trim()}`.slice(-350) };
  }
  if (!WANTS.test(text) || (PART_FOR_PC.test(text) && !/\b(?:build|rap)\b/.test(text))) return null;
  return { purpose, budgetVnd, task: input.trim().slice(0, 350) };
}
