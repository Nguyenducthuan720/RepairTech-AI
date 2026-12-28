import { ArrowRight, Banknote, QrCode, Truck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { money, paymentsApi, type Cart, type PaymentMethod } from '@/lib/shop-api'
import { Button } from '@/components/ui/button'

const options = [
  { id: 'cod', title: 'Khi nhận hàng', detail: 'Trả tiền cho người giao hàng', icon: Banknote },
  { id: 'vnpay_sandbox', title: 'VNPAY', detail: 'Mã QR, thẻ ATM của các ngân hàng, Visa hoặc Mastercard', icon: QrCode },
] as const

export function PaymentSummaryCard({ cart, method, onMethodChange, busy, submitting, error }: {
  cart: Cart
  method: PaymentMethod
  onMethodChange: (value: PaymentMethod) => void
  busy: boolean
  submitting: boolean
  error: string
}) {
  const [vnpay, setVnpay] = useState(true)
  useEffect(() => { void paymentsApi.methods().then(m => setVnpay(m.vnpay)).catch(() => {}) }, [])
  const count = cart.items.reduce((sum,p) => sum+p.quantity,0)
  return (
    <aside className="shop-sheet lg:sticky lg:top-32">
      <h2 className="shop-heading">Tóm tắt đơn hàng</h2>
      <dl className="text-base sm:text-[17px] space-y-4 mt-6 tabular-nums">
        <div className="flex flex-wrap justify-between gap-2">
          <dt className="text-on-surface-variant">Tạm tính ({count} sản phẩm)</dt>
          <dd className="font-semibold">{money(cart.subtotal)}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <dt className="text-on-surface-variant flex items-center gap-2"><Truck size={19}/>Phí giao hàng</dt>
          <dd className="text-secondary font-semibold">{cart.shippingFee === 0 ? 'Miễn phí' : money(cart.shippingFee)}</dd>
        </div>
        <div className="border-y border-slate-200 flex flex-wrap items-center justify-between gap-2 py-5">
          <dt className="text-lg font-semibold">Tổng cộng</dt>
          <dd aria-live="polite" className="font-bold text-2xl sm:text-[28px] tracking-tight text-primary">{money(cart.total)}</dd>
        </div>
      </dl>
      <fieldset className="mt-6 min-w-0 space-y-3" disabled={busy}>
        <legend className="text-lg font-bold mb-4">Phương thức thanh toán</legend>
        {options.map(({id,title,detail,icon: Icon}) => {
          const off = id === 'vnpay_sandbox' && !vnpay
          return <label key={id} className={(off ? 'opacity-60 ' : '') + "flex items-center gap-3 sm:gap-4 p-4 rounded-xl border border-slate-300 cursor-pointer has-checked:border-primary has-checked:bg-secondary-container/60 has-checked:ring-1 has-checked:ring-primary hover:border-primary"}>
            <Icon className="shrink-0 text-primary" size={26} strokeWidth={1.8}/>
            <span className="flex-1"><span className="font-semibold text-[17px]">{title}</span>
              <span className="block mt-0.5 text-[15px] text-on-surface-variant">{off ? 'Chưa kết nối cổng thanh toán' : detail}</span>
            </span>
            <input type="radio" className="size-5 accent-primary shrink-0" name="payment" value={id}
              checked={method === id} disabled={off} onChange={() => onMethodChange(id)}/>
          </label>
        })}
      </fieldset>
      {error && <p role="alert" className="text-error mt-5">{error}</p>}
      {!cart.canCheckout && <p className="text-tertiary mt-4">Kiểm tra giá và số lượng trong giỏ trước khi đặt hàng.</p>}
      <Button type="submit" disabled={busy || !cart.canCheckout} className="mt-6 w-full h-14 rounded-xl text-lg">
        {submitting ? 'Đang tạo đơn…' : method === 'cod' ? 'Đặt hàng' : 'Đặt hàng với VNPAY'}<ArrowRight size={21}/>
      </Button>
    </aside>
  )
}
