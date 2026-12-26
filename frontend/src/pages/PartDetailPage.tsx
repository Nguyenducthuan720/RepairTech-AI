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
import type { ShopController } from '@/hooks/useShop'
import { InstallBooking } from '@/components/part-detail/InstallBooking'
import { PartGalleryAndCompat } from '@/components/part-detail/PartGalleryAndCompat'
import { ProductReviews } from '@/components/part-detail/ProductReviews'
import { PartPurchasePanel, type BuyMode } from '@/components/part-detail/PartPurchasePanel'

interface PartDetailPageProps {
  product: Product
  models: DeviceModel[]
  ready: boolean
  shop: ShopController
  onNavigate: (route: PageRoute, tab?: string) => void
  onAddToCart: (product: Product) => void
}

export function PartDetailPage({
  product,
  models,
  ready,
  onNavigate,
  onAddToCart,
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

  return (
    <div className="max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 flex flex-col gap-6">
      <button type="button" onClick={() => onNavigate('store')}
        className="self-start inline-flex items-center gap-2 h-11 -my-1.5 font-semibold text-primary hover:underline">
        <ArrowLeft size={18} aria-hidden="true" />Tất cả linh kiện
      </button>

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
          install={<InstallBooking key={product.id} product={product} compatibility={compatibility} models={models} shop={shop}
            onRequestQuote={() => onNavigate('repair')} onTrack={() => onNavigate('tracking', 'repairs')} />}
        />
      </section>
      <ProductReviews productId={product.id} />
    </div>
  )
}
