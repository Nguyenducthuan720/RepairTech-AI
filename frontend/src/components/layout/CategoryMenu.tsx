import { useEffect, useRef, useState } from 'react'
import { LayoutGrid } from 'lucide-react'
import type { Category } from '@/types/domain'
import { categoryLabels, sortCategories } from '@/components/parts/categories'
import { PartImage } from '@/components/ui/PartImage'

/** Every part group one click away, from any page. */
export function CategoryMenu({ categories, onBrowse, onAll }: {
  categories: Category[]
  onBrowse: (code: string) => void
  onAll: () => void
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); trigger.current?.focus() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [open])

  const pick = (task: () => void) => { setOpen(false); task() }
  const groups = [
    { title: 'Linh kiện PC', items: categories.filter(c => c.count && c.code in categoryLabels) },
    { title: 'Laptop và phụ kiện', items: categories.filter(c => c.count && !(c.code in categoryLabels)) },
  ].filter(g => g.items.length)

  return (
    <div ref={box} className="shrink-0" onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}>
      <button ref={trigger} type="button" aria-expanded={open} aria-controls="category-menu" onClick={() => setOpen(!open)}
        className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-board-line bg-white/10 text-sm font-semibold whitespace-nowrap hover:bg-white/20 aria-expanded:bg-white aria-expanded:text-on-surface transition-colors focus-visible:outline-tag">
        <LayoutGrid size={17} aria-hidden="true" />Danh mục
      </button>
      {open && <div id="category-menu"
        className="absolute z-40 top-full inset-x-3 sm:inset-x-6 mt-1 max-h-[min(70vh,36rem)] overflow-y-auto rounded-2xl bg-white p-4 sm:p-6 text-on-surface shadow-xl border border-outline-variant">
        <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr] lg:gap-8">
          {groups.map((group, i) => <div key={group.title}>
            <p className="mb-2 font-bold">{group.title}</p>
            <ul className={'grid grid-cols-1 min-[420px]:grid-cols-2 gap-1 ' + (i ? '' : 'md:grid-cols-3')}>
              {sortCategories(group.items).map(c => <li key={c.code}>
                <button type="button" onClick={() => pick(() => onBrowse(c.code))}
                  className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-surface-container-low">
                  <PartImage imageUrl={c.imageUrl} categoryCode={c.code} alt="" className="size-10 shrink-0 object-contain" />
                  <span className="min-w-0"><span className="block font-medium leading-tight">{categoryLabels[c.code] ?? c.name}</span>
                    <span className="text-[13px] text-on-surface-variant tabular-nums">{c.count!.toLocaleString('vi-VN')} sản phẩm</span></span>
                </button>
              </li>)}
            </ul>
          </div>)}
        </div>
        <button type="button" onClick={() => pick(onAll)} className="mt-4 min-h-11 font-semibold text-primary hover:underline">Xem tất cả linh kiện</button>
      </div>}
    </div>
  )
}
