import { ArrowRight } from 'lucide-react'
import type { Product } from '@/types/domain'
import { ProductCard } from '@/components/parts/ProductCard'

export function FeaturedPartsSection({ products, total, onSelectProduct, onQuickAdd, onViewAll }: {
  products: Product[]
  total: number
  onSelectProduct: (product: Product) => void
  onQuickAdd: (product: Product) => void
  onViewAll: () => void
}) {
  if (!products.length) return null
  return (
    <section className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-14">
      <div className="flex flex-wrap items-baseline justify-between gap-3 mb-5">
        <h2 className="shop-heading">Linh kiện còn hàng</h2>
        <button type="button" onClick={onViewAll} className="inline-flex items-center gap-1.5 min-h-10 font-semibold text-primary hover:underline">
          Xem {total.toLocaleString('vi-VN')} linh kiện<ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-px rounded-xl overflow-hidden bg-outline-variant border border-outline-variant">
        {products.map(p => <ProductCard key={p.id} product={p} onSelect={onSelectProduct} onQuickAdd={onQuickAdd} />)}
      </div>
    </section>
  )
}
