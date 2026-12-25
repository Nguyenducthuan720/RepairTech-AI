import { ArrowRight } from 'lucide-react'
import type { Product } from '@/types/domain'
import { ProductCard } from '@/components/parts/ProductCard'

export function FeaturedPartsSection({
  products,
  onSelectProduct,
  onQuickAdd,
  onViewAll,
}: {
  products: Product[]
  onSelectProduct: (product: Product) => void
  onQuickAdd: (product: Product) => void
  onViewAll: () => void
}) {
  return (
    <section className="max-w-[1280px] mx-auto px-6 pt-4 pb-12 flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-headline text-2xl sm:text-3xl font-bold tracking-[-0.02em] text-on-surface">
            Linh kiện đang mở bán
          </h2>
          <p className="text-sm text-on-surface-variant">
            Giá niêm yết minh bạch và tình trạng tồn kho cập nhật theo thời gian thực.
          </p>
        </div>
        <button
          type="button"
          onClick={onViewAll}
          className="inline-flex items-center gap-1.5 font-label text-sm font-semibold text-primary hover:underline"
        >
          <span>Mở cửa hàng đầy đủ</span>
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>

      {!products.length ? (
        <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-8 text-center text-sm text-on-surface-variant">
          Hiện chưa có linh kiện nào được công bố trong danh mục. Khi nhà bán xác minh và duyệt sản phẩm, danh sách sẽ hiển thị tại đây.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
          {products.map(p => (
            <ProductCard
              key={p.id}
              product={p}
              onSelect={onSelectProduct}
              onQuickAdd={onQuickAdd}
            />
          ))}
        </div>
      )}
    </section>
  )
}
