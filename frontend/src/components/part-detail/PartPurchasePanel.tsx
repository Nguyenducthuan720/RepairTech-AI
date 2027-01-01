import { useState, type ReactNode } from 'react'
import { Check, Minus, Plus, ShieldCheck, ShoppingCart, Store, Truck, Wrench } from 'lucide-react'
import { money } from '@/lib/shop-api'
import type { Product, ServiceItem } from '@/types/domain'
import { FavoriteButton } from '@/hooks/useFavorites'
import { Button } from '@/components/ui/button'
import { specText } from '@/lib/spec-text'
import { specLabels } from '@/components/parts/FilterPanel'

export type BuyMode = 'part_only' | 'with_tech'

const MAIN_SPECS = 5
const step = 'grid size-11 place-items-center text-primary hover:bg-surface-container-low disabled:opacity-35'
const mode = 'flex h-full flex-col justify-between gap-1.5 rounded-xl border border-outline-variant p-3.5 transition-colors peer-checked:border-primary peer-checked:bg-secondary-container/50 peer-focus-visible:outline-2 peer-focus-visible:outline-primary'

export function PartPurchasePanel({ product, specs, installService, buyMode, onBuyModeChange, ready, onAddToCart, install }: {
  product: Product
  specs: { name: string; value: string }[]
  installService: ServiceItem | null
  buyMode: BuyMode
  onBuyModeChange: (mode: BuyMode) => void
  ready: boolean
  onAddToCart: (quantity: number, buyNow: boolean) => void
  install: ReactNode
}) {
  const [quantity, setQuantity] = useState(1)
  const inStock = product.available > 0
  const hasPrice = product.price !== null
  const most = Math.min(product.available, 999)
  const blocked = !ready || !inStock || !hasPrice
  const labor = installService ? installService.laborMin + installService.inspectionFee : null
  const bundled = hasPrice && installService && labor !== null
    ? money(product.price! + labor) + (installService.laborMax > installService.laborMin
      ? ' – ' + money(product.price! + installService.laborMax + installService.inspectionFee) : '')
    : null
  const main = specs.filter(s => specLabels[s.name]).slice(0, MAIN_SPECS)

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div>
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-[22px] sm:text-[28px] font-bold leading-tight tracking-tight break-words">{product.name}</h1>
          <FavoriteButton product={product} className="border border-outline-variant" />
        </div>
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-on-surface-variant">
          <span>Hãng: <strong className="text-on-surface">{product.brand}</strong></span><span>Mã: {product.sku}</span>
        </p>
      </div>

      <div className="rounded-xl bg-surface-container-low p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <p className="font-display text-3xl sm:text-[34px] font-bold tracking-tight tabular-nums">{money(product.price)}</p>
          <p className={'font-semibold ' + (inStock ? 'text-primary' : 'text-error')}>{inStock ? `Còn ${product.available.toLocaleString('vi-VN')} sản phẩm` : 'Tạm hết hàng'}</p>
        </div>
        <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 border-t border-outline-variant pt-3 text-sm text-on-surface-variant">
          <li className="flex items-center gap-1.5"><ShieldCheck size={17} aria-hidden="true" />{product.warrantyMonths ? `Bảo hành ${product.warrantyMonths} tháng` : 'Không kèm bảo hành'}</li>
          <li className="flex items-center gap-1.5"><Truck size={17} aria-hidden="true" />Miễn phí giao hàng</li>
          <li className="flex items-center gap-1.5"><Store size={17} aria-hidden="true" />{product.seller}</li>
        </ul>
      </div>

      {main.length > 0 && <ul className="grid gap-x-5 gap-y-1.5 sm:grid-cols-2">
        {main.map(s => <li key={s.name} className="flex gap-2"><Check size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
          <span className="min-w-0 break-words">{specLabels[s.name]}: <strong className="font-semibold">{specText(s.value)}</strong></span></li>)}
      </ul>}

      <fieldset className="min-w-0">
        <legend className="mb-2 font-semibold">Chọn cách mua</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="cursor-pointer">
            <input type="radio" name="buy_mode" checked={buyMode === 'part_only'} onChange={() => onBuyModeChange('part_only')} className="peer sr-only" />
            <span className={mode}><span className="font-semibold">Chỉ mua linh kiện</span>
              <span className="text-sm text-on-surface-variant">Trả khi nhận hàng hoặc qua VNPAY</span></span>
          </label>
          <label className="cursor-pointer">
            <input type="radio" name="buy_mode" checked={buyMode === 'with_tech'} onChange={() => onBuyModeChange('with_tech')} className="peer sr-only" />
            <span className={mode}><span className="flex items-center gap-1.5 font-semibold"><Wrench size={16} aria-hidden="true" />Mua và nhờ thợ lắp</span>
              <span className="text-sm text-on-surface-variant">{bundled ? <>Cả công lắp: <strong className="text-on-surface tabular-nums">{bundled}</strong></>
                : hasPrice ? 'Chọn máy để xem giá lắp' : 'Cần báo giá'}</span></span>
          </label>
        </div>
      </fieldset>

      {buyMode === 'with_tech' && inStock && hasPrice ? install : <div className="grid gap-3 sm:grid-cols-[auto_1fr_1fr]">
        <div role="group" aria-label="Số lượng" className="flex items-center justify-between overflow-hidden rounded-xl border border-outline-variant">
          <button type="button" aria-label="Giảm số lượng" className={step} disabled={blocked || quantity <= 1} onClick={() => setQuantity(quantity - 1)}><Minus size={18} /></button>
          <span aria-live="polite" className="min-w-10 text-center font-semibold tabular-nums">{quantity}</span>
          <button type="button" aria-label="Tăng số lượng" className={step} disabled={blocked || quantity >= most} onClick={() => setQuantity(quantity + 1)}><Plus size={18} /></button>
        </div>
        <Button type="button" variant="secondary" disabled={blocked} onClick={() => onAddToCart(quantity, false)} className="h-12 rounded-xl border-primary text-base text-primary">
          <ShoppingCart size={18} aria-hidden="true" />Thêm vào giỏ</Button>
        <Button type="button" disabled={blocked} onClick={() => onAddToCart(quantity, true)} className="h-12 rounded-xl text-base">
          {!inStock ? 'Tạm hết hàng' : !hasPrice ? 'Cần báo giá' : 'Mua ngay'}</Button>
      </div>}
    </div>
  )
}
