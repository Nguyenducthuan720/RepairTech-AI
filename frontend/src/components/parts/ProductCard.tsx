import { CheckCircle2, PlusCircle, ShoppingCart } from 'lucide-react'
import { money } from '@/lib/shop-api'
import { specText } from '@/lib/spec-text'
import type { Product } from '@/types/domain'
import { FavoriteButton } from '@/hooks/useFavorites'
import { PartImage } from '@/components/ui/PartImage'

export function ProductCard({ product: p, onSelect, onQuickAdd, compared, onCompare }: {
  product: Product
  onSelect: (product: Product) => void
  onQuickAdd?: (product: Product) => void
  compared?: boolean
  onCompare?: (product: Product) => void
}) {
  const name = p.name.replace(/\s+\([^()]+\)$/, '')
  const inStock = p.available > 0
  const canBuy = inStock && p.price != null && p.price > 0
  return (
    <article className="group relative flex h-full min-w-0 flex-col bg-white p-3 sm:p-4 hover:z-10 hover:outline-primary">
      <FavoriteButton product={p} className="absolute top-1 right-1 z-10" />
      <button type="button" onClick={() => onSelect(p)} className="flex-1 text-left">
        <PartImage imageUrl={p.imageUrl} categoryCode={p.categoryCode} alt="" className="w-full aspect-[5/4] object-contain p-1 mb-3" />
        <h3 title={p.name} className="font-medium text-sm sm:text-[15px] leading-snug min-h-[2.75em] line-clamp-2 break-words group-hover:text-primary">{name}</h3>
        <p className="mt-1.5 text-[13px] leading-snug text-on-surface-variant truncate">
          {(p.highlights?.length ? p.highlights.map(specText) : [p.brand, p.category]).join(', ')}
        </p>
      </button>
      <div className="mt-3">
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <div><strong className="block font-display text-lg sm:text-[22px] leading-tight font-bold tabular-nums">{p.price ? money(p.price) : 'Cần báo giá'}</strong>
            {!inStock && <span className="text-[13px] text-error">Hết hàng</span>}</div>
          {onQuickAdd && canBuy && <button type="button" aria-label={'Thêm vào giỏ hàng ' + name} title="Thêm vào giỏ hàng" onClick={() => onQuickAdd(p)}
            className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary text-white hover:bg-primary-container transition-colors"><ShoppingCart size={19} aria-hidden="true" /></button>}
        </div>
        {onCompare && <button type="button" aria-pressed={compared} onClick={() => onCompare(p)}
          className="flex w-full min-h-10 -mb-1.5 items-center justify-center gap-1.5 text-[13px] text-on-surface-variant hover:text-primary aria-pressed:text-primary aria-pressed:font-semibold">
          {compared ? <CheckCircle2 size={16} aria-hidden="true" /> : <PlusCircle size={16} aria-hidden="true" />}{compared ? 'Bỏ so sánh' : 'So sánh'}
        </button>}
      </div>
    </article>
  )
}
