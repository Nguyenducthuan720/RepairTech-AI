import { CheckCircle2, PlusCircle, ShoppingCart } from 'lucide-react'
import { money } from '@/lib/shop-api'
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
  const canBuy = p.available > 0 && p.price != null && p.price > 0
  return (
    <article className="group relative flex h-full min-w-0 flex-col bg-white p-3 sm:p-4">
      <FavoriteButton product={p} className="absolute top-1.5 right-1.5 z-10" />
      <button type="button" onClick={() => onSelect(p)} className="text-left rounded-md">
        <PartImage imageUrl={p.imageUrl} categoryCode={p.categoryCode} alt=""
          className="w-full aspect-[5/4] object-contain p-1 mb-3 motion-safe:transition-transform duration-200 group-hover:scale-[1.03]" />
        <h3 title={p.name} className="font-medium text-sm sm:text-[15px] leading-snug min-h-[3.9em] line-clamp-3 break-words group-hover:text-primary">{name}</h3>
      </button>
      <p className="mt-2 text-[13px] leading-snug text-on-surface-variant line-clamp-2">
        {(p.highlights?.length ? p.highlights : [p.brand, p.category]).join(' · ')}
      </p>
      <div className="mt-auto pt-3">
        <div className="flex flex-wrap items-end justify-between gap-x-1 gap-y-2">
          <div className="min-w-0">
            <strong className="block text-[15px] sm:text-lg leading-tight tracking-tight whitespace-nowrap">{p.price ? money(p.price) : 'Cần báo giá'}</strong>
            <span className={'text-[13px] ' + (p.available > 0 ? 'text-primary' : 'text-error')}>{p.available > 0 ? 'Còn hàng' : 'Hết hàng'}</span>
          </div>
          {onQuickAdd && canBuy && <button type="button" aria-label={'Thêm vào giỏ hàng ' + name} onClick={() => onQuickAdd(p)}
            className="grid place-items-center size-10 sm:size-11 shrink-0 rounded-lg bg-secondary-container text-primary hover:bg-primary hover:text-white transition-colors"><ShoppingCart size={19} /></button>}
        </div>
        {onCompare && <button type="button" aria-pressed={compared} onClick={() => onCompare(p)}
          className="inline-flex items-center gap-1.5 text-[13px] text-on-surface-variant mt-1 min-h-11 hover:text-primary aria-pressed:text-primary aria-pressed:font-semibold">
          {compared ? <CheckCircle2 size={16} /> : <PlusCircle size={16} />}{compared ? 'Bỏ so sánh' : 'So sánh'}
        </button>}
      </div>
    </article>
  )
}
