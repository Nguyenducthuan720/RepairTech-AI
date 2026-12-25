import { CheckCircle2, PlusCircle, ShoppingCart } from 'lucide-react'
import { money } from '@/lib/shop-api'
import type { Product } from '@/types/domain'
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
    <article className="group flex h-full min-w-0 flex-col bg-white p-3 sm:p-4 hover:shadow-md hover:z-10">
      <button onClick={() => onSelect(p)} className="text-left">
        <PartImage imageUrl={p.imageUrl} categoryCode={p.categoryCode} alt=""
          className="w-full aspect-[5/4] object-contain p-2 mb-3" />
        <h3 title={p.name} className="font-semibold text-sm sm:text-base leading-5 min-h-15 line-clamp-3 break-words group-hover:text-primary">{name}</h3>
      </button>
      <div className="mt-2 mb-3 flex flex-wrap gap-x-2 gap-y-1 rounded bg-slate-100 px-2 py-1.5 text-xs text-slate-700">
        {(p.highlights?.length ? p.highlights : [p.brand, p.category]).map((s,i) => <span key={i}>{s}</span>)}
      </div>
      <div className="mt-auto">
        <p className="text-xs text-slate-600">{p.available > 0 ? 'Còn hàng' : 'Hết hàng'}</p>
        <div className="flex flex-wrap items-center justify-between gap-1">
          <strong className="text-base sm:text-lg text-red-700 tabular-nums">{p.price ? money(p.price) : 'Liên hệ'}</strong>
          {onQuickAdd && canBuy && <button aria-label={'Thêm vào giỏ hàng ' + name} onClick={() => onQuickAdd(p)}
            className="p-2 text-red-700 rounded-md border border-red-200 hover:bg-red-50"><ShoppingCart size={17} /></button>}
        </div>
        {onCompare && <button aria-pressed={compared} onClick={() => onCompare(p)}
          className="inline-flex items-center gap-1.5 text-xs sm:text-sm text-blue-700 pt-3 pb-1 hover:underline">
          {compared ? <CheckCircle2 size={16} /> : <PlusCircle size={16} />}
          {compared ? 'Bỏ so sánh' : 'Thêm vào so sánh'}
        </button>}
      </div>
    </article>
  )
}
