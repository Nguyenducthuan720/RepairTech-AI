import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { catalogApi, money } from '@/lib/shop-api'
import type { Category, DeviceModel, Product, ProductPage } from '@/types/domain'
import { ProductCard } from '@/components/parts/ProductCard'
import { CategorySidebar, categoryLabels } from '@/components/parts/CategorySidebar'
import { StoreFilterHeader, emptyFilters, specLabels } from '@/components/parts/StoreFilterHeader'
import { PartImage } from '@/components/ui/PartImage'

const sorts = { relevance: 'Phù hợp nhất', newest: 'Mới nhất', price_asc: 'Giá tăng dần', price_desc: 'Giá giảm dần', name: 'Tên A–Z' }
const pageSize = 20

export function PartsStorePage({
  models, categories, totalCatalogProducts, initialCategory = '', initialQuery = '', revision, onPlace,
  onSelectProduct, onQuickAdd, onOpenAi,
}: {
  models: DeviceModel[]
  categories: Category[]
  totalCatalogProducts: number
  initialCategory?: string
  initialQuery?: string
  onPlace: (category: string, query: string) => void
  revision: number
  onSelectProduct: (product: Product) => void
  onQuickAdd: (product: Product) => void
  onOpenAi: (question?: string) => void
}) {
  const [category, setCategory] = useState(initialCategory)
  const [filters, setFilters] = useState({ ...emptyFilters, q: initialQuery })
  const [sort, setSort] = useState(initialQuery ? 'relevance' : 'newest')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<ProductPage>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [chosen, setChosen] = useState<Product[]>([])
  const [comparison, setComparison] = useState<Awaited<ReturnType<typeof catalogApi.compare>>>()
  const [notice, setNotice] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const current = categories.find(c => c.code === category)
  const title = categoryLabels[category] || current?.name || 'Linh kiện máy tính'

  function chooseCategory(code: string) {
    setCategory(code)
    setFilters(emptyFilters)
    if (sort === 'relevance') setSort('newest')
    setPage(1)
  }

  useEffect(() => {
    let active = true
    setFailed(false)
    setData(undefined)
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), sort })
      const [minPrice, maxPrice] = filters.price.split(',')
      const [specName, specValue] = filters.spec ? JSON.parse(filters.spec) : []
      const fields = { categoryCode: category, q: filters.q.trim(), brand: filters.brand, minPrice, maxPrice,
        specName, specValue, inStock: filters.stock ? 'true' : '' }
      for (const [key, value] of Object.entries(fields)) if (value) params.set(key, value)
      catalogApi.products(params, filters.model || undefined)
        .then(res => { if (active) setData(res) })
        .catch(() => { if (active) setFailed(true) })
    }, 160)
    return () => { active = false; clearTimeout(timer) }
  }, [category, filters, sort, page, revision, retry])

  // Keep the address in step so refresh and Back return to the same list.
  useEffect(() => { onPlace(category, filters.q.trim()) }, [category, filters.q])

  const pageCount = Math.ceil((data?.total ?? 0) / pageSize)
  function go(next: number) {
    setPage(next)
    results.current?.scrollIntoView({ block: 'start' })
  }
  function toggle(p: Product) {
    setNotice('')
    if (chosen.some(c => c.id === p.id)) setChosen(chosen.filter(c => c.id !== p.id))
    else if (chosen.length === 4) setNotice('Chỉ so sánh tối đa 4 sản phẩm.')
    else setChosen([...chosen,p])
  }
  async function compare() {
    setNotice('')
    setComparison(undefined)
    dialog.current?.showModal()
    try {
      const response = await catalogApi.compare(chosen.map(p => p.id))
      setComparison(response)
    } catch {
      setNotice('Không tải được thông số. Vui lòng thử lại.')
      dialog.current?.close()
    }
  }

  return (
    <div className="mx-auto max-w-[1280px] px-4 sm:px-6 pt-5 pb-28">
      <CategorySidebar categories={categories} selected={category} onSelect={chooseCategory} />
      <section className="bg-white rounded-xl mt-3 border border-outline-variant overflow-hidden">
        <div className="p-4 space-y-4">
          <div className="flex flex-wrap items-baseline gap-2">
            <h1 className="shop-heading">{filters.q ? `Kết quả cho “${filters.q}”` : title}</h1>
            <span aria-live="polite" className="text-sm text-slate-600">{data ? data.total.toLocaleString('vi-VN') + ' sản phẩm' : ''}</span>
            {filters.q && <button className="py-1 text-sm font-semibold text-primary hover:underline" onClick={() => { setFilters({ ...filters, q: '' }); setSort('newest'); setPage(1) }}>Bỏ từ khóa</button>}
            <button onClick={() => onOpenAi()} className="ml-auto min-h-11 text-sm text-primary font-semibold hover:underline">Hỏi trợ lý</button>
          </div>
          {data?.correctedQuery && <p role="status" className="rounded-lg bg-tertiary-container text-on-tertiary-container px-4 py-3">
            Không có kết quả cho “{filters.q}”. Đang hiện kết quả gần đúng cho <strong>“{data.correctedQuery}”</strong>.</p>}
          <StoreFilterHeader category={category} filters={filters} models={models}
            onChange={next => { setFilters(next); setPage(1) }} />
          <div className="flex items-center gap-2 text-sm scroll-mt-32 overflow-x-auto [scrollbar-width:none] -mx-4 px-4" ref={results}>
            <span className="mr-1 shrink-0 text-slate-600">Sắp xếp theo</span>
            {Object.entries(sorts).filter(([code]) => filters.q || code !== 'relevance').map(([code,label]) =>
              <button key={code} aria-pressed={sort === code} onClick={() => { setSort(code); setPage(1) }}
                className="shrink-0 rounded-lg px-3 h-11 border border-outline-variant hover:text-primary aria-pressed:border-primary aria-pressed:text-primary aria-pressed:bg-secondary-container aria-pressed:font-semibold">{label}</button>)}
          </div>
        </div>
        {failed ? <div role="alert" className="p-10 text-center">Không tải được danh mục. <button className="text-primary" onClick={() => setRetry(n => n+1)}>Thử lại</button></div>
          : !data ? <div role="status" className="p-10 text-center">Đang tải linh kiện…</div>
          : data.items.length === 0 ? <div className="text-center py-14 px-4">
            <p>{filters.model ? 'Chưa có linh kiện được xác minh tương thích với máy này trong kết quả lọc.' : 'Không tìm thấy sản phẩm phù hợp.'}</p>
            {filters.q && <button className="mt-3 mx-3 min-h-11 text-primary font-semibold hover:underline" onClick={() => onOpenAi(filters.q)}>Hỏi trợ lý “{filters.q}”</button>}
            <button className="mt-3 min-h-11 text-primary font-semibold hover:underline" onClick={() => chooseCategory('')}>Xem tất cả {totalCatalogProducts.toLocaleString('vi-VN')} linh kiện</button>
          </div> :
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-px border-y border-slate-200 bg-slate-200">
            {data.items.map(p => <ProductCard key={p.id} product={p} onSelect={onSelectProduct} onQuickAdd={onQuickAdd}
              compared={chosen.some(c => c.id === p.id)} onCompare={toggle} />)}
          </div>}
        {pageCount > 1 && <nav aria-label="Phân trang" className="flex items-center gap-2 justify-center py-5 text-sm">
          <button disabled={page === 1} aria-label="Trang trước" onClick={() => go(page-1)} className="grid place-items-center size-11 disabled:opacity-40"><ChevronLeft size={18}/></button>
          {Array.from({ length: Math.min(pageCount,5) }, (_,i) => Math.max(1,Math.min(page-2,pageCount-4))+i).map(n =>
            <button key={n} aria-current={n === page ? 'page' : undefined} className="size-11 rounded-lg aria-[current=page]:bg-primary aria-[current=page]:text-white" onClick={() => go(n)}>{n}</button>)}
          <button disabled={page === pageCount} aria-label="Trang sau" onClick={() => go(page+1)} className="grid place-items-center size-11 disabled:opacity-40"><ChevronRight size={18}/></button>
        </nav>}
      </section>
      {!!chosen.length && <aside data-bottom-bar className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-300 bg-white shadow-lg p-3">
        <div className="flex items-center justify-center gap-2 sm:gap-4">
          {chosen.map(p => <button key={p.id} onClick={() => toggle(p)} aria-label={'Bỏ ' + p.name} className="min-w-0 flex items-center gap-1">
            <PartImage {...p} alt="" className="w-7 sm:w-12 h-10 object-contain min-w-0" />
            <span className="hidden md:block truncate max-w-28 text-xs">{p.name}</span><X size={14}/>
          </button>)}
          <button disabled={chosen.length < 2} onClick={compare} className="bg-primary disabled:bg-slate-500 text-white shrink-0 font-semibold text-sm rounded px-3 py-2">So sánh ({chosen.length})</button>
          <button onClick={() => { setChosen([]); setNotice('') }} className="text-xs shrink-0">Xóa hết</button>
        </div>
        {notice && <p role="alert" className="text-center text-error text-sm">{notice}</p>}
      </aside>}
      <dialog ref={dialog} aria-label="So sánh linh kiện" className="m-auto w-[min(96vw,1040px)] max-h-[85vh] rounded-lg backdrop:bg-black/40 p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold">So sánh linh kiện</h2>
          <button aria-label="Đóng" onClick={() => dialog.current?.close()}><X /></button>
        </div>
        {!comparison ? 'Đang tải…' : <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead><tr><th>Sản phẩm</th>{comparison.products.map(p => <th key={p.id} className="p-2 min-w-40">
              <PartImage {...p} alt="" className="h-24 w-full object-contain mb-2" />{p.name}
            </th>)}</tr></thead>
            <tbody>
              <tr><th>Giá</th>{comparison.products.map(p => <td key={p.id} className="p-2 font-bold text-on-surface">{p.price ? money(p.price) : 'Liên hệ'}</td>)}</tr>
              {comparison.specKeys.filter(k => specLabels[k]).map(k => <tr key={k} className="odd:bg-slate-50">
                <th className="pr-2">{specLabels[k]}</th>{comparison.products.map(p => <td key={p.id} className="p-2">{p.specifications[k] ?? '—'}</td>)}
              </tr>)}
            </tbody>
          </table>
        </div>}
      </dialog>
    </div>
  )
}
