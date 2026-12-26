import type { Category } from '@/types/domain'
import { PartImage } from '@/components/ui/PartImage'
import { categoryLabels } from '@/components/parts/CategorySidebar'

// Slots follow a real mainboard: CPU beside RAM, graphics card across, drives and power at the edge.
const SLOTS: [string, string][] = [
  ['CPU', 'col-span-3 row-span-2'], ['RAM', 'col-span-3 row-span-1'], ['FAN', 'col-span-3 row-span-1'],
  ['GPU', 'col-span-4 row-span-2'], ['SSD', 'col-span-2 row-span-1'], ['HDD', 'col-span-2 row-span-1'],
  ['MAINBOARD', 'col-span-2 row-span-1'], ['PSU', 'col-span-2 row-span-1'], ['CASE', 'col-span-2 row-span-1'],
]

export function PartsBoard({ categories, onBrowse }: { categories: Category[]; onBrowse: (code: string) => void }) {
  return (
    <nav aria-label="Nhóm linh kiện PC"
      className="board-traces -mx-4 sm:mx-0 px-4 py-5 sm:p-5 sm:rounded-2xl sm:border-2 border-board-line grid grid-cols-6 auto-rows-[88px] sm:auto-rows-[104px] gap-3">
      {SLOTS.map(([code, size]) => {
        const item = categories.find(c => c.code === code)
        return <button key={code} type="button" onClick={() => onBrowse(code)}
          className={'group relative overflow-hidden rounded-lg bg-white text-on-surface text-left focus-visible:outline-tag focus-visible:outline-3 ' + size}>
          {item && <PartImage imageUrl={item.imageUrl} categoryCode={code} alt="" loading="eager"
            className="absolute inset-x-2 top-1.5 h-[calc(100%-38px)] w-[calc(100%-16px)] object-contain motion-safe:transition-transform duration-200 group-hover:scale-105" />}
          <span className="absolute inset-x-0 bottom-0 flex items-baseline justify-between gap-2 px-2.5 pb-1.5 text-[13px] sm:text-sm font-semibold">
            <span className="truncate group-hover:text-primary">{categoryLabels[code]}</span>
            {item?.count != null && <span className="hidden sm:inline text-xs font-normal text-on-surface-variant tabular-nums">{item.count.toLocaleString('vi-VN')}</span>}
          </span>
        </button>
      })}
    </nav>
  )
}
