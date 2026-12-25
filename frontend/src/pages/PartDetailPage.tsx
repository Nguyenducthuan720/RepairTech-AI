import { useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { catalogApi, servicesApi } from '@/lib/shop-api'
import type {
  DeviceModel,
  PageRoute,
  Product,
  ProductCompatibility,
  ServiceItem,
} from '@/types/domain'
import { PartGalleryAndCompat } from '@/components/part-detail/PartGalleryAndCompat'
import { PartPurchasePanel, type BuyMode } from '@/components/part-detail/PartPurchasePanel'

interface PartDetailPageProps {
  product: Product
  models: DeviceModel[]
  ready: boolean
  onNavigate: (route: PageRoute) => void
  onAddToCart: (product: Product) => void
}

export function PartDetailPage({
  product,
  models,
  ready,
  onNavigate,
  onAddToCart,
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
        .then(res => res.items.sort((a, b) => Number(a.provider.isDemo) - Number(b.provider.isDemo)
          || a.laborMax + a.inspectionFee - b.laborMax - b.inspectionFee)[0] ?? null)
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

  return (
    <div className="max-w-[1280px] w-full mx-auto px-6 py-8 flex flex-col gap-6">
      {/* Stitch Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Đường dẫn" className="flex items-center gap-1.5 text-xs font-medium text-on-surface-variant">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="hover:text-primary cursor-pointer"
          >
            Trang chủ
          </button>
          <span>/</span>
          <button
            type="button"
            onClick={() => onNavigate('store')}
            className="hover:text-primary cursor-pointer"
          >
            Cửa hàng linh kiện
          </button>
          <span>/</span>
          <span className="text-on-surface truncate max-w-[320px]">{product.name}</span>
        </nav>

        <button
          type="button"
          onClick={() => onNavigate('store')}
          className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline cursor-pointer"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Quay lại kho linh kiện</span>
        </button>
      </div>

      {/* Stitch 6/6 Hero Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <PartGalleryAndCompat
          product={product}
          compatibility={compatibility}
          models={models}
          loadingCompat={loadingCompat}
          onOpenAi={() => onNavigate('ai')}
        />

        <PartPurchasePanel
          product={product}
          specs={specs}
          installService={installService}
          buyMode={buyMode}
          onBuyModeChange={setBuyMode}
          ready={ready}
          onAddToCart={() => onAddToCart(product)}
          onBookInstall={() => onNavigate('repair')}
        />
      </section>
    </div>
  )
}
