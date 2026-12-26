import { LayoutGrid } from 'lucide-react'
import { PartImage } from '@/components/ui/PartImage'
import type { Category } from '@/types/domain'

export const categoryLabels: Record<string, string> = {
  CPU: 'CPU', MAINBOARD: 'Mainboard', GPU: 'Card đồ họa', RAM: 'RAM', SSD: 'Ổ cứng SSD',
  HDD: 'Ổ cứng HDD', PSU: 'Nguồn PC', CASE: 'Vỏ case', FAN: 'Tản nhiệt',
}

export function CategorySidebar({ categories, selected, onSelect }: {
  categories: Category[]
  selected: string
  onSelect: (code: string) => void
}) {
  const order = Object.keys(categoryLabels)
  const visible = categories.filter(c => c.count !== 0 || c.code === selected)
    .sort((a,b) => (order.indexOf(a.code) + 1 || 99) - (order.indexOf(b.code) + 1 || 99))
  return (
    <nav aria-label="Nhóm linh kiện" className="flex gap-2 overflow-x-auto pb-2 [scrollbar-width:thin]">
      {[{ code: '', name: 'Tất cả', imageUrl: null }, ...visible].map(c => (
        <button key={c.code} aria-pressed={selected === c.code} onClick={() => onSelect(c.code)}
          className="flex flex-1 min-w-[88px] flex-col items-center gap-1.5 bg-white py-2.5 px-1 text-[13px] leading-tight font-medium rounded-lg border border-outline-variant hover:border-primary aria-pressed:border-primary aria-pressed:text-primary aria-pressed:bg-secondary-container">
          {c.code ? <PartImage alt="" categoryCode={c.code} imageUrl={c.imageUrl} className="size-12 object-contain mix-blend-multiply" loading="eager" /> : <LayoutGrid className="size-12 p-2.5" />}
          {categoryLabels[c.code] || c.name}
        </button>
      ))}
    </nav>
  )
}
