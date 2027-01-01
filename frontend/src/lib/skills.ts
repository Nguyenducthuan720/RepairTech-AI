/** Sample shops were imported with codes; people type words. Both read as words. */
const WORDS: Record<string, string> = {
  laptop_repair: 'Sửa laptop', screen_replacement: 'Thay màn hình', pc_build: 'Ráp PC', thermal_maintenance: 'Vệ sinh, tản nhiệt',
  data_recovery: 'Cứu dữ liệu', thinkpad_service: 'ThinkPad', pre_purchase_inspection: 'Kiểm tra máy cũ', mainboard_diagnostics: 'Sửa bo mạch',
  software_os: 'Cài phần mềm', upgrade: 'Nâng cấp',
}
export const skillText = (skills: string[]) => skills.map(s => WORDS[s] ?? s).join(', ')
