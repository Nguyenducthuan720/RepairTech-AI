import type { ReactNode } from 'react'
import { PackageCheck, ShoppingCart, Store, Wrench } from 'lucide-react'
import { money } from '@/lib/shop-api'
import type { Product, ServiceItem } from '@/types/domain'
import { Badge } from '@/components/ui/Badge'
import { FavoriteButton } from '@/hooks/useFavorites'
import { Button } from '@/components/ui/button'

export type BuyMode = 'part_only' | 'with_tech'

interface PartPurchasePanelProps {
  product: Product
  specs: { name: string; value: string }[]
  installService: ServiceItem | null
  buyMode: BuyMode
  onBuyModeChange: (mode: BuyMode) => void
  ready: boolean
  onAddToCart: () => void
  onBookInstall: () => void
  install: ReactNode
}

export function PartPurchasePanel({
  product,
  specs,
  installService,
  buyMode,
  onBuyModeChange,
  ready,
  onAddToCart,
  onBookInstall,
  install,
}: PartPurchasePanelProps) {
  const inStock = product.available > 0
  const hasPrice = product.price !== null
  const installLabor = installService ? installService.laborMin + installService.inspectionFee : null
  const bundledEstimate = hasPrice && installService && installLabor !== null
    ? money(product.price! + installLabor) + (installService.laborMax > installService.laborMin
      ? ' – ' + money(product.price! + installService.laborMax + installService.inspectionFee) : '')
    : null

  return (
    <div className="lg:col-span-6 bg-surface-container-lowest border border-outline-variant rounded-xl p-6 sm:p-8 flex flex-col gap-6">
      {/* Header Meta */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs text-primary">
            SKU: {product.sku} · {product.brand}
          </span>
          <Badge variant={inStock ? 'success' : 'danger'}>
            <PackageCheck size={13} aria-hidden="true" />
            <span>{inStock ? `Sẵn ${product.available} chiếc tại kho` : 'Tạm hết hàng'}</span>
          </Badge>
        </div>

        <div className="flex items-start justify-between gap-3">
          <h1 className="font-headline text-2xl sm:text-3xl font-bold text-on-surface leading-tight">
            {product.name}
          </h1>
          <FavoriteButton product={product} className="border border-outline-variant" />
        </div>

        {product.description && (
          <p className="text-sm text-on-surface-variant leading-relaxed">{product.description}</p>
        )}
      </div>

      <div>
        <p className="text-3xl sm:text-4xl font-bold tracking-tight tabular-nums">{money(product.price)}</p>
        <p className="mt-2 flex flex-wrap items-center gap-x-2 text-on-surface-variant">
          <Store size={17} aria-hidden="true" />{product.seller} · Bảo hành {product.warrantyMonths} tháng
        </p>
      </div>

      {/* Purchase Mode Selector: DIY vs Pro Install */}
      <div className="flex flex-col gap-2.5">
        <span className="text-sm font-semibold text-on-surface">Chọn cách mua</span>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="cursor-pointer">
            <input
              type="radio"
              name="buy_mode"
              value="part_only"
              checked={buyMode === 'part_only'}
              onChange={() => onBuyModeChange('part_only')}
              className="peer sr-only"
            />
            <div className="h-full p-4 rounded-xl border border-outline-variant peer-checked:border-primary peer-checked:bg-surface-container-low flex flex-col justify-between gap-2 transition-colors duration-150">
              <div className="flex flex-col gap-1">
                <span className="text-sm font-semibold text-on-surface">Chỉ mua linh kiện</span>
                <span className="text-sm text-on-surface-variant">
                  Trả khi nhận hàng hoặc qua VNPAY
                </span>
              </div>
              <span className="font-headline text-base font-bold text-on-surface tabular-nums">
                {money(product.price)}
              </span>
            </div>
          </label>

          <label className="cursor-pointer">
            <input
              type="radio"
              name="buy_mode"
              value="with_tech"
              checked={buyMode === 'with_tech'}
              onChange={() => onBuyModeChange('with_tech')}
              className="peer sr-only"
            />
            <div className="h-full p-4 rounded-xl border border-outline-variant peer-checked:border-primary peer-checked:bg-surface-container-low flex flex-col justify-between gap-2 transition-colors duration-150">
              <div className="flex flex-col gap-1">
                <span className="text-sm font-semibold text-primary inline-flex items-center gap-1">
                  <Wrench size={14} aria-hidden="true" />
                  <span>
                    Mua và nhờ thợ lắp
                  </span>
                </span>
                <span className="text-xs text-on-surface-variant">
                  {installService
                    ? `${installService.provider.name} · ${installService.serviceName}${installService.provider.isDemo ? ' · Giá demo' : ''}`
                    : 'Giá lắp tùy theo model máy của bạn'}
                </span>
              </div>
              <span className="font-headline text-base font-bold text-primary tabular-nums">
                {bundledEstimate ?? (hasPrice ? 'Chọn máy để xem giá' : 'Cần báo giá')}
              </span>
            </div>
          </label>
        </div>
      </div>

      {/* Action Buttons */}
      {buyMode === 'with_tech' && inStock && hasPrice ? install : <div className="flex flex-wrap items-center gap-3 pt-1">
        <Button
          type="button"
          disabled={!ready || !inStock || !hasPrice}
          onClick={onAddToCart}
          className="flex-1 min-w-60 h-13 text-base"
        >
            <>
              <ShoppingCart size={17} aria-hidden="true" />
              <span className="tabular-nums">
                {!inStock
                  ? 'Tạm hết hàng'
                  : !hasPrice
                    ? 'Cần báo giá'
                    : `Thêm vào giỏ · ${money(product.price)}`}
              </span>
            </>
        </Button>

        <Button type="button" variant="secondary" onClick={onBookInstall} className="h-13 text-base">
          <span>Đặt lịch sửa</span>
        </Button>
      </div>}

      {/* Technical Specs Grid */}
      <div className="border-t border-outline-variant pt-5 flex flex-col gap-3">
        <h2 className="font-title text-lg font-semibold text-on-surface">
          Thông số và bảo hành
        </h2>
        <div className="grid grid-cols-2 gap-4">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs text-on-surface-variant">Danh mục linh kiện</span>
            <span className="text-sm font-semibold text-on-surface">{product.category}</span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-xs text-on-surface-variant">Chế độ bảo hành</span>
            <span className="text-sm font-semibold text-secondary">
              {product.warrantyMonths} tháng tiêu chuẩn
            </span>
          </div>
          {specs.map(spec => (
            <div key={spec.name} className="min-w-0 flex flex-col gap-0.5">
              <span className="text-xs text-on-surface-variant">{spec.name}</span>
              {/^https:\/\/[^/\s]+\//i.test(spec.value) ? (
                <a href={spec.value} target="_blank" rel="noopener noreferrer"
                  className="text-sm font-semibold text-primary underline underline-offset-4">
                  {spec.name === 'Nguồn ảnh tham khảo' ? 'Xem ảnh tại nguồn' : 'Xem tài liệu gốc'}
                </a>
              ) : (
                <span className="break-words text-sm font-medium text-on-surface">{spec.value}</span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
