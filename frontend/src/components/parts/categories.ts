import type { Category } from '@/types/domain'

/** PC parts, in the order the shop shows them. Other groups keep the name from the database. */
export const categoryLabels: Record<string, string> = {
  CPU: 'CPU', MAINBOARD: 'Mainboard', GPU: 'Card đồ họa', RAM: 'RAM', SSD: 'Ổ cứng SSD',
  HDD: 'Ổ cứng HDD', PSU: 'Nguồn PC', CASE: 'Vỏ case', FAN: 'Tản nhiệt',
}

const order = Object.keys(categoryLabels)
export const sortCategories = (list: Category[]) =>
  [...list].sort((a, b) => (order.indexOf(a.code) + 1 || 99) - (order.indexOf(b.code) + 1 || 99))
