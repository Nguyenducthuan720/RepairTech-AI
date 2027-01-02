import { Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react'
import { money, type CartLine } from '@/lib/shop-api'
import { PartImage } from '@/components/ui/PartImage'
import { Button } from '@/components/ui/button'

export function CartItemsSection({ items, busy, onChangeQty, onClear, onBrowseStore }: {
  items: CartLine[]
  busy: boolean
  onChangeQty: (line: CartLine, qty?: number) => void
  onClear: () => void
  onBrowseStore: () => void
}) {
  if (!items.length) return (
    <section className="shop-sheet text-center flex flex-col gap-4 items-center py-16">
      <ShoppingBag className="text-primary" size={56} strokeWidth={1.4}/>
      <h2 className="text-2xl font-bold">Giỏ hàng đang trống</h2>
      <p className="text-on-surface-variant">Chọn linh kiện bạn cần để bắt đầu đặt hàng.</p>
      <Button type="button" onClick={onBrowseStore} className="h-12 px-6 text-base">Khám phá cửa hàng</Button>
    </section>
  )
  return (
    <section className="shop-sheet">
      <header className="flex items-center justify-between gap-3 flex-wrap mb-2">
        <h2 className="shop-heading">Giỏ hàng <span className="font-medium text-on-surface-variant">({items.reduce((sum,p) => sum+p.quantity,0)})</span></h2>
        <div className="flex flex-wrap gap-x-5">
          <button type="button" onClick={onBrowseStore} className="min-h-11 font-semibold text-primary inline-flex items-center gap-1 hover:underline">
            <Plus size={18}/> Thêm sản phẩm
          </button>
          <button type="button" disabled={busy} onClick={() => { if (confirm('Xóa tất cả sản phẩm trong giỏ?')) onClear() }}
            className="min-h-11 text-on-surface-variant hover:text-error hover:underline">Xóa tất cả</button>
        </div>
      </header>
      <ul className="divide-y divide-slate-200">
        {items.map(p => <li key={p.id} className="flex items-start gap-3 sm:gap-5 py-5 last:pb-0">
          <PartImage {...p} alt="" className="size-[74px] sm:size-28 object-contain p-1 shrink-0"/>
          <div className="flex-1 min-w-0">
            <div className="flex items-start gap-1 sm:gap-4">
              <div className="flex-1 min-w-0">
                <h3 className="font-semibold text-base sm:text-lg leading-snug [overflow-wrap:anywhere]">{p.name}</h3>
                <p className="mt-1 text-[15px] text-on-surface-variant break-words">{p.seller}</p>
              </div>
              <button type="button" aria-label={'Xóa ' + p.name} disabled={busy} onClick={() => onChangeQty(p)}
                className="size-11 -mr-2 -mt-2 inline-grid place-items-center rounded-lg text-slate-500 hover:bg-error-container hover:text-error"><Trash2 size={20}/></button>
            </div>
            <div className="flex flex-wrap items-center justify-between mt-3 gap-x-3 gap-y-2">
              <div role="group" aria-label={'Số lượng ' + p.name} className="inline-flex items-center rounded-lg border border-slate-300">
                <button type="button" className="size-10 sm:size-11 grid place-items-center rounded-l-lg hover:bg-surface" aria-label={'Giảm số lượng ' + p.name}
                  disabled={busy || p.quantity <= 1 || !p.price} onClick={() => onChangeQty(p,p.quantity-1)}><Minus size={18}/></button>
                <span className="min-w-8 text-center font-semibold tabular-nums">{p.quantity}</span>
                <button type="button" className="size-10 sm:size-11 grid place-items-center rounded-r-lg hover:bg-surface" aria-label={'Tăng số lượng ' + p.name}
                  disabled={busy || p.quantity >= Math.min(p.available,999) || !p.price} onClick={() => onChangeQty(p,p.quantity+1)}><Plus size={18}/></button>
              </div>
              <div className="sm:text-right tabular-nums">
                <strong className="text-lg sm:text-xl">{p.price == null ? 'Ngừng bán' : money(p.subtotal)}</strong>
                {p.quantity > 1 && p.price != null && <p className="text-sm text-on-surface-variant">{money(p.price)} / sản phẩm</p>}
              </div>
            </div>
            {p.quantity > p.available ? <p className="text-error mt-2">{p.available ? 'Chỉ còn ' + p.available + ' sản phẩm. Hãy giảm số lượng.' : 'Hết hàng. Vui lòng xóa sản phẩm này để tiếp tục.'}</p>
              : p.priceChanged && <p className="mt-2 text-tertiary">Giá mới {money(p.price)}. <button className="underline font-semibold" type="button" disabled={busy}
                onClick={() => onChangeQty(p,p.quantity)}>Chấp nhận giá mới</button></p>}
          </div>
        </li>)}
      </ul>
    </section>
  )
}
