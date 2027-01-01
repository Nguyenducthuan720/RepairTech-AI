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
    <article className="group relative flex h-full min-w-0 flex-col rounded-xl border border-outline-variant bg-white p-2.5 sm:p-3.5 transition-colors hover:border-primary">
      <FavoriteButton product={p} className="absolute top-1 right-1 z-10" />
      <button type="button" onClick={() => onSelect(p)} className="flex-1 text-left rounded-md">
        <PartImage imageUrl={p.imageUrl} categoryCode={p.categoryCode} alt=""
          className="w-full aspect-[5/4] object-contain p-1 mb-2.5 motion-safe:transition-transform duration-200 group-hover:scale-[1.03]" />
        <h3 title={p.name} className="font-medium text-sm sm:text-[15px] leading-snug min-h-[2.75em] line-clamp-2 break-words group-hover:text-primary">{name}</h3>
        <p className="mt-1.5 text-[13px] leading-snug text-on-surface-variant truncate">
          {(p.highlights?.length ? p.highlights.map(specText) : [p.brand, p.category]).join(' · ')}
        </p>
        <strong className="mt-2.5 block text-base sm:text-lg leading-tight tracking-tight tabular-nums">{p.price ? money(p.price) : 'Cần báo giá'}</strong>
        <span className={'mt-1 inline-flex items-center gap-1.5 text-[13px] ' + (inStock ? 'text-primary' : 'text-error')}>
          <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />{inStock ? 'Còn hàng' : 'Hết hàng'}</span>
      </button>
      <div className="mt-2.5">
        {onQuickAdd && <button type="button" disabled={!canBuy} aria-label={canBuy ? 'Thêm vào giỏ hàng ' + name : undefined} onClick={() => onQuickAdd(p)}
          className="flex w-full min-h-11 items-center justify-center gap-2 rounded-lg bg-secondary-container px-1 text-sm font-semibold text-primary enabled:hover:bg-primary enabled:hover:text-white transition-colors">
          {canBuy ? <><ShoppingCart size={17} aria-hidden="true" />Thêm vào giỏ</> : inStock ? 'Chờ báo giá' : 'Tạm hết hàng'}</button>}
        {onCompare && <button type="button" aria-pressed={compared} onClick={() => onCompare(p)}
          className="flex w-full min-h-10 -mb-1.5 items-center justify-center gap-1.5 text-[13px] text-on-surface-variant hover:text-primary aria-pressed:text-primary aria-pressed:font-semibold">
          {compared ? <CheckCircle2 size={16} aria-hidden="true" /> : <PlusCircle size={16} aria-hidden="true" />}{compared ? 'Bỏ so sánh' : 'So sánh'}
        </button>}
      </div>
    </article>
  )
}
