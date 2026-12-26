import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Search } from 'lucide-react'
import { catalogApi, money } from '@/lib/shop-api'
import type { Product, ProductPage } from '@/types/domain'
import { PartImage } from '@/components/ui/PartImage'
import { cn } from '@/lib/utils'

export function SearchBox({ query, className, onSearch, onSelectProduct }: {
  query: string
  className?: string
  onSearch: (text: string) => void
  onSelectProduct: (product: Product) => void
}) {
  const [text, setText] = useState(query)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [found, setFound] = useState<{ term: string; page: ProductPage }>()
  const box = useRef<HTMLFormElement>(null)
  const listId = useId()
  const term = text.trim()
  // Results for an earlier spelling must not be offered under the new one.
  const page = found?.term === term ? found.page : undefined
  const items = page?.items ?? []
  const visible = open && term.length > 1 && Boolean(page)

  useEffect(() => { setText(query); setOpen(false) }, [query])

  useEffect(() => {
    setActive(-1)
    if (!open || term.length < 2) return
    let current = true
    const timer = setTimeout(() => {
      catalogApi.products(new URLSearchParams({ q: term, sort: 'relevance', page: '1', pageSize: '6' }))
        .then(next => { if (current) setFound({ term, page: next }) })
        .catch(() => {})
    }, 200)
    return () => { current = false; clearTimeout(timer) }
  }, [term, open])

  useEffect(() => {
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])

  function choose(product: Product) {
    setOpen(false)
    onSelectProduct(product)
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    setOpen(false)
    if (visible && items[active]) choose(items[active])
    else onSearch(term)
  }

  function onKeyDown(e: KeyboardEvent) {
    // Vietnamese input methods use Enter and arrows while composing a word.
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape' && open) { e.preventDefault(); setOpen(false) }
    if (!visible || !items.length || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
    e.preventDefault()
    const count = items.length + 1 // -1 is the text box itself
    setActive(n => (n + 1 + (e.key === 'ArrowDown' ? 1 : count - 1)) % count - 1)
  }

  return (
    <form ref={box} role="search" onSubmit={submit} className={cn('relative', className)}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}>
      <Search size={18} className="absolute left-3.5 top-0 h-11 text-on-surface-variant pointer-events-none" aria-hidden="true" />
      <input type="search" role="combobox" aria-label="Tìm linh kiện" aria-expanded={visible} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={visible && active >= 0 ? `${listId}-${active}` : undefined} autoComplete="off" maxLength={150}
        value={text} onChange={e => { setText(e.target.value); setOpen(true) }} onKeyDown={onKeyDown}
        placeholder="Tìm linh kiện theo tên, hãng hoặc mã"
        className="w-full h-11 rounded-lg bg-white pl-10 pr-24 text-[15px] text-on-surface placeholder:text-on-surface-variant focus:outline-3 focus:outline-tag" />
      <button className="absolute right-1 top-1 h-9 px-4 rounded-md bg-surface-container-low text-primary text-sm font-semibold hover:bg-surface-container">Tìm</button>

      {visible && page && <div className="absolute inset-x-0 top-[calc(100%+8px)] z-40 rounded-xl bg-white text-on-surface shadow-xl border border-outline-variant overflow-hidden">
        {page.correctedQuery && <p className="px-4 pt-3 text-sm text-on-surface-variant">Kết quả gần đúng cho <strong className="text-on-surface">{page.correctedQuery}</strong></p>}
        <ul id={listId} role="listbox" aria-label="Sản phẩm gợi ý" className="max-h-[60vh] overflow-auto py-1.5">
          {items.map((p, i) => <li key={p.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}
            onPointerDown={e => e.preventDefault()} onClick={() => choose(p)} onPointerMove={() => setActive(i)}
            className="flex items-center gap-3 px-4 py-2 cursor-pointer aria-selected:bg-surface-container-low">
            <PartImage imageUrl={p.imageUrl} categoryCode={p.categoryCode} alt="" loading="eager" className="size-11 shrink-0 object-contain" />
            <span className="min-w-0 flex-1"><span className="line-clamp-2 sm:line-clamp-1 text-[15px] font-medium">{p.name}</span>
              <span className={'text-[13px] ' + (p.available > 0 ? 'text-primary' : 'text-error')}>{p.available > 0 ? 'Còn hàng' : 'Hết hàng'}</span></span>
            <strong className="shrink-0 text-[15px]">{p.price ? money(p.price) : 'Cần báo giá'}</strong>
          </li>)}
        </ul>
        {!items.length ? <p role="status" className="px-4 pb-4 pt-1 text-on-surface-variant">Không tìm thấy linh kiện phù hợp.</p>
          : <button className="w-full min-h-11 border-t border-outline-variant text-sm font-semibold text-primary hover:bg-surface-container-low" onClick={() => setActive(-1)} onPointerDown={() => setActive(-1)}>
            Xem tất cả {page.total.toLocaleString('vi-VN')} kết quả</button>}
      </div>}
    </form>
  )
}
