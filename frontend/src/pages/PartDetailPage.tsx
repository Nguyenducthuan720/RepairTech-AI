import { useEffect, useState } from 'react'
import { catalogApi, servicesApi } from '@/lib/shop-api'
import type {
  DeviceModel,
  PageRoute,
  Product,
  ProductCompatibility,
  ServiceItem,
} from '@/types/domain'
import type { ShopController } from '@/hooks/useShop'
import { InstallBooking } from '@/components/part-detail/InstallBooking'
import { CompatCheck } from '@/components/part-detail/CompatCheck'
import { ProductReviews } from '@/components/part-detail/ProductReviews'
import { PartPurchasePanel, type BuyMode } from '@/components/part-detail/PartPurchasePanel'
import { ProductShelf } from '@/components/parts/ProductShelf'
import { categoryLabels } from '@/components/parts/categories'
import { specText } from '@/lib/spec-text'
import { specLabels } from '@/components/parts/FilterPanel'
import { Breadcrumbs } from '@/components/ui/Breadcrumbs'
import { PartImage } from '@/components/ui/PartImage'

interface PartDetailPageProps {
  product: Product
  models: DeviceModel[]
  ready: boolean
  shop: ShopController
  onNavigate: (route: PageRoute, tab?: string) => void
  onAddToCart: (product: Product, quantity: number, buyNow: boolean) => void
  onQuickAdd: (product: Product) => void
  onSelectProduct: (product: Product) => void
  onBrowse: (category: string, brand?: string) => void
}

export function PartDetailPage({
  product,
  models,
  ready,
  onNavigate,
  onAddToCart,
  onQuickAdd,
  onSelectProduct,
  onBrowse,
  shop,
}: PartDetailPageProps) {
  const [specs, setSpecs] = useState<{ name: string; value: string }[]>([])
  const [compatibility, setCompatibility] = useState<ProductCompatibility[]>([])
  const [installService, setInstallService] = useState<ServiceItem | null>(null)
  const [loadingCompat, setLoadingCompat] = useState(true)
  const [buyMode, setBuyMode] = useState<BuyMode>('part_only')

  useEffect(() => {
    let active = true
    setLoadingCompat(true)
    setBuyMode('part_only')

    Promise.all([
      catalogApi.productSpecs(product.id).catch(() => []),
      catalogApi.productCompatibility(product.id).catch(() => []),
      servicesApi
        .list(new URLSearchParams({ categoryCode: product.categoryCode, productId: product.id }))
        .then(res => res.items.sort((a, b) => a.laborMax + a.inspectionFee - b.laborMax - b.inspectionFee)[0] ?? null)
        .catch(() => null),
    ]).then(([specRows, compatRows, svc]) => {
      if (!active) return
      setSpecs(specRows)
      setCompatibility(compatRows)
      setInstallService(svc)
      setLoadingCompat(false)
    })

    return () => {
      active = false
    }
  }, [product.id, product.categoryCode])

  const group = categoryLabels[product.categoryCode] ?? product.category
  // Many imported descriptions only repeat the table above them.
  const known = [product.name, product.brand, group, product.categoryCode, ...specs.map(s => s.value)].join(' ').toLowerCase()
  const saysMore = (product.description?.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).some(word => !known.includes(word))
  return (
    <div className="max-w-[1280px] w-full mx-auto px-3 sm:px-6 pt-3 pb-14 flex flex-col gap-4 sm:gap-5">
      <Breadcrumbs items={[{ label: 'Trang chủ', onClick: () => onNavigate('home') }, { label: 'Linh kiện', onClick: () => onNavigate('store') },
        { label: group, onClick: () => onBrowse(product.categoryCode) }, { label: product.name }]} />

      <section className="grid items-start gap-6 lg:gap-10 rounded-2xl bg-white p-4 sm:p-7 lg:grid-cols-2">
        <div className="lg:sticky lg:top-32">
          <PartImage imageUrl={product.imageUrl} categoryCode={product.categoryCode} alt={product.name} loading="eager"
            className="mx-auto h-64 sm:h-80 lg:h-[420px] w-full object-contain" />
          {product.categoryCode === 'SCREEN' && product.isDemo && <p className="mt-3 text-sm text-on-surface-variant">
            Ảnh tham khảo. Hãy đối chiếu mã màn hình và đầu kết nối trước khi mua.</p>}
        </div>
        <PartPurchasePanel
          product={product}
          specs={specs}
          installService={installService}
          buyMode={buyMode}
          onBuyModeChange={setBuyMode}
          ready={ready}
          onAddToCart={(quantity, buyNow) => onAddToCart(product, quantity, buyNow)}
          install={<InstallBooking key={product.id} product={product} compatibility={compatibility} models={models} shop={shop}
            onRequestQuote={() => onNavigate('repair')} onTrack={() => onNavigate('tracking', 'repairs')} />}
        />
      </section>

      <div className="grid items-start gap-4 sm:gap-5 lg:grid-cols-2">
        <section className="rounded-2xl bg-white p-4 sm:p-7">
          <h2 className="shop-heading">Thông số kỹ thuật</h2>
          <dl className="mt-4">
            {[{ name: 'Nhóm', value: group }, { name: 'Thương hiệu', value: product.brand }, ...specs].map(spec => <div key={spec.name}
              className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 rounded-lg px-3 py-2.5 odd:bg-surface-container-low">
              <dt className="break-words text-on-surface-variant">{specLabels[spec.name] ?? spec.name}</dt>
              <dd className="break-words font-medium">{/^https:\/\/[^/\s]+\//i.test(spec.value)
                ? <a href={spec.value} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-4">
                  {spec.name === 'Nguồn ảnh tham khảo' ? 'Xem ảnh tại nguồn' : 'Xem tài liệu gốc'}</a>
                : specText(spec.value)}</dd>
            </div>)}
          </dl>
          {saysMore && <p className="mt-4 leading-relaxed whitespace-pre-line break-words">{product.description}</p>}
        </section>
        <CompatCheck compatibility={compatibility} models={models} loadingCompat={loadingCompat} onOpenAi={() => onNavigate('ai')} />
      </div>

      <ProductShelf title="Sản phẩm cùng nhóm" category={product.categoryCode} without={product.id}
        onSelectProduct={onSelectProduct} onQuickAdd={onQuickAdd} onBrowse={onBrowse} />
      <ProductReviews productId={product.id} />
    </div>
  )
}
