import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react'
import { catalogApi } from '@/lib/shop-api'
import type { Product } from '@/types/domain'
import { ProductCard } from '@/components/parts/ProductCard'

const arrow = 'grid place-items-center size-10 rounded-full border border-outline-variant bg-white text-primary hover:border-primary disabled:opacity-35'

/** One row of parts from a group. It loads when the reader gets near it, so a long page opens fast. */
export function ProductShelf({ title, category, total, withBrands, without, revision, onSelectProduct, onQuickAdd, onBrowse }: {
  title: string
  category: string
  total?: number
  withBrands?: boolean
  /** A product to leave out, such as the one being viewed. */
  without?: string
  revision?: number
  onSelectProduct: (product: Product) => void
  onQuickAdd: (product: Product) => void
  onBrowse: (category: string, brand?: string) => void
}) {
  const [near, setNear] = useState(false)
  const [items, setItems] = useState<Product[]>()
  const [brands, setBrands] = useState<string[]>([])
  const [edge, setEdge] = useState({ start: true, end: true })
  const section = useRef<HTMLElement>(null)
  const row = useRef<HTMLUListElement>(null)

  useEffect(() => {
    const watcher = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setNear(true); watcher.disconnect() } }, { rootMargin: '500px' })
    if (section.current) watcher.observe(section.current)
    return () => watcher.disconnect()
  }, [])

  useEffect(() => {
    if (!near) return
    let active = true
    catalogApi.products(new URLSearchParams({ page: '1', pageSize: '11', inStock: 'true', sort: 'newest', categoryCode: category }))
      .then(page => { if (active) setItems(page.items.filter(p => p.id !== without).slice(0, 10)) })
      .catch(() => { if (active) setItems(old => old ?? []) })
    if (withBrands) catalogApi.filters(category).then(f => { if (active) setBrands(f.brands.slice(0, 5).map(b => b.brand)) }).catch(() => {})
    return () => { active = false }
  }, [near, category, without, withBrands, revision])

  const measure = () => {
    const el = row.current
    if (el) setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 })
  }
  useEffect(() => {
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [items])
  const slide = (way: number) => row.current?.scrollBy({ left: way * row.current.clientWidth * 0.8, behavior: 'smooth' })

  if (items && !items.length) return null
  return (
    <section ref={section} aria-label={title} className="min-w-0 rounded-2xl bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="shop-heading">{title}</h2>
        {brands.length > 0 && <div className="order-last sm:order-none flex w-full sm:w-auto sm:flex-1 min-w-0 gap-1.5 overflow-x-auto [scrollbar-width:none]">
          {brands.map(b => <button key={b} type="button" onClick={() => onBrowse(category, b)}
            className="shrink-0 min-h-9 rounded-lg bg-surface-container-low px-3 text-sm hover:bg-secondary-container hover:text-primary">{b}</button>)}
        </div>}
        <button type="button" onClick={() => onBrowse(category)} className="ml-auto inline-flex min-h-10 items-center gap-1.5 font-semibold text-primary hover:underline">
          Xem {total ? total.toLocaleString('vi-VN') + ' sản phẩm' : 'tất cả'}<ArrowRight size={17} aria-hidden="true" />
        </button>
        {!(edge.start && edge.end) && <div className="hidden md:flex gap-2">
          <button type="button" className={arrow} aria-label={'Lùi dãy ' + title} disabled={edge.start} onClick={() => slide(-1)}><ChevronLeft size={19} /></button>
          <button type="button" className={arrow} aria-label={'Tiến dãy ' + title} disabled={edge.end} onClick={() => slide(1)}><ChevronRight size={19} /></button>
        </div>}
      </div>
      {!items ? <div role="status" className="mt-4 grid h-[400px] place-items-center text-on-surface-variant">Đang tải linh kiện…</div>
        : <ul ref={row} onScroll={measure} className="mt-4 -mx-4 sm:-mx-5 px-4 sm:px-5 scroll-px-4 sm:scroll-px-5 flex gap-3 overflow-x-auto snap-x pb-1 [scrollbar-width:none]">
          {items.map(p => <li key={p.id} className="w-[168px] sm:w-[218px] shrink-0 snap-start"><ProductCard product={p} onSelect={onSelectProduct} onQuickAdd={onQuickAdd} /></li>)}
        </ul>}
    </section>
  )
}
