import { NotFoundException } from '@nestjs/common';

// Fixed geometry only. No query or seller content is interpolated into SVG.
const shapes: Record<string, string> = {
  LAPTOP_SCREEN: '<rect x="24" y="36" width="272" height="160" rx="6" fill="#c9d5e3"/>' +
    '<rect x="33" y="44" width="254" height="142" rx="2" fill="#163b54"/>' +
    '<path d="M36 167l78-64 40 29 75-65 55 53v63H36z" fill="#239f9a" stroke="none"/>' +
    '<path d="M36 176l100-45 36 15 57-38 55 40v35H36z" fill="#7bd9d2" stroke="none"/>' +
    '<rect x="59" y="196" width="69" height="12" fill="#deab42"/>' +
    '<path d="M213 196h53v11h-53z" fill="#839bb4"/>',
  RAM: '<rect x="30" y="88" width="260" height="66" rx="6"/><path d="M44 160h108m16 0h108" stroke="#dfaa34"/>' +
    [47, 87, 127, 167, 207, 247].map(x => `<rect x="${x}" y="100" width="25" height="35" rx="2" fill="#153046"/>`).join(''),
  SSD: '<rect x="46" y="64" width="228" height="124" rx="12"/><rect x="74" y="84" width="172" height="84" fill="#153046"/><path d="M100 108h120m-120 18h80" stroke="white"/>',
  HDD: '<rect x="78" y="28" width="164" height="188" rx="14"/><circle cx="160" cy="107" r="61" fill="#dce8f2"/><circle cx="160" cy="107" r="16"/><path d="M206 182l-28-66 44 55z" fill="#153046"/>',
  FAN: '<rect x="72" y="32" width="176" height="176" rx="16"/><circle cx="160" cy="120" r="76" fill="#153046"/>' +
    Array.from({ length: 7 }, (_, i) => `<path transform="rotate(${i * 360 / 7} 160 120)" d="M160 120Q117 70 154 56Q190 58 160 120Z" fill="#dce8f2"/>`).join('') + '<circle cx="160" cy="120" r="15"/>',
  PSU: '<rect x="48" y="53" width="224" height="134" rx="8"/><g fill="#153046"><circle cx="129" cy="120" r="53"/><rect x="202" y="86" width="46" height="30" rx="5"/><rect x="214" y="136" width="22" height="24"/></g><path stroke="#96deda" d="M92 95h74m-81 16h88m-88 16h88m-80 16h72"/>',
  LAPTOP_BATTERY: '<rect x="44" y="76" width="220" height="88" rx="10"/><rect x="264" y="102" width="16" height="36" rx="4" fill="#153046"/><rect x="64" y="96" width="52" height="48" rx="4" fill="#153046"/><rect x="128" y="96" width="52" height="48" rx="4" fill="#153046"/><rect x="192" y="96" width="52" height="48" rx="4" fill="#dce8f2"/>',
  CHARGER: '<rect x="92" y="64" width="136" height="104" rx="12"/><rect x="116" y="88" width="88" height="56" rx="6" fill="#153046"/><path d="M160 168v34m-32-138v-22m64 22v-22" stroke="#153046" stroke-width="6" stroke-linecap="round"/><path d="M156 102l-10 18h14l-6 18 16-22h-14z" fill="#dfaa34" stroke="none"/>',
  SCREEN: '<rect x="42" y="42" width="236" height="142" rx="10"/><rect x="56" y="56" width="208" height="114" rx="4" fill="#153046"/><path d="M126 184h68l10 18h-88z" fill="#26988e"/><path d="M76 82l48 0m-48 16l88 0" stroke="#96deda" stroke-width="4" stroke-linecap="round"/>',
  KEYBOARD: '<rect x="34" y="72" width="252" height="96" rx="10"/>' +
    [52, 82, 112, 142, 172, 202, 232].map(x => `<rect x="${x}" y="88" width="20" height="18" rx="3" fill="#153046"/>`).join('') +
    [60, 90, 120, 150, 180, 210, 240].map(x => `<rect x="${x}" y="114" width="20" height="18" rx="3" fill="#153046"/>`).join('') +
    '<rect x="96" y="140" width="128" height="14" rx="3" fill="#dce8f2"/>',
  CPU: '<rect x="86" y="46" width="148" height="148" rx="12"/><rect x="114" y="74" width="92" height="92" rx="8" fill="#153046"/><rect x="134" y="94" width="52" height="52" rx="4" fill="#7bd9d2"/>' +
    [106, 130, 154, 178, 202].map(x => `<path d="M${x} 30v16M${x} 194v16" stroke="#153046"/>`).join('') +
    [66, 90, 114, 138, 162].map(y => `<path d="M70 ${y}h16M234 ${y}h16" stroke="#153046"/>`).join(''),
  GPU: '<rect x="36" y="74" width="248" height="96" rx="10"/><circle cx="102" cy="122" r="32" fill="#153046"/><circle cx="182" cy="122" r="32" fill="#153046"/><rect x="232" y="92" width="34" height="60" rx="4" fill="#153046"/><path d="M84 170h116" stroke="#dfaa34" stroke-width="6"/>',
  MAINBOARD: '<rect x="64" y="32" width="192" height="176" rx="10"/><rect x="90" y="54" width="60" height="60" rx="6" fill="#153046"/><rect x="174" y="54" width="14" height="72" rx="2" fill="#dce8f2"/><rect x="196" y="54" width="14" height="72" rx="2" fill="#dce8f2"/><rect x="218" y="54" width="14" height="72" rx="2" fill="#dce8f2"/><rect x="90" y="142" width="128" height="14" rx="2" fill="#153046"/><rect x="90" y="168" width="100" height="14" rx="2" fill="#153046"/>',
  CASE: '<rect x="92" y="28" width="136" height="184" rx="10"/><rect x="110" y="48" width="100" height="104" rx="6" fill="#153046"/><circle cx="160" cy="84" r="18" fill="#7bd9d2"/><circle cx="160" cy="126" r="18" fill="#7bd9d2"/><path d="M114 176h92" stroke="#dce8f2" stroke-width="6" stroke-linecap="round"/>',
  OTHER: '<rect x="64" y="48" width="192" height="144" rx="14"/><rect x="96" y="80" width="128" height="80" rx="8" fill="#153046"/><circle cx="160" cy="120" r="22" fill="#dce8f2"/>',
};

export function partIllustration(category: string) {
  const key = category.toUpperCase();
  if (!Object.hasOwn(shapes, key)) throw new NotFoundException();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240" width="320" height="240"><title>${key} • Minh họa</title><rect width="320" height="240" fill="#f1f6fa"/><g fill="#26988e" stroke="#153046" stroke-width="4">${shapes[key]}</g></svg>`;
}
