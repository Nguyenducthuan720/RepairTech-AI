import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, LogIn, ShoppingBag } from 'lucide-react'
import { accountApi, money, type Address, type PaymentMethod } from '@/lib/shop-api'
import type { PageRoute } from '@/types/domain'
import type { ShopController } from '@/hooks/useShop'
import { noticeTime } from '@/components/layout/NotificationBell'
import { Button } from '@/components/ui/button'
import { CartItemsSection } from '@/components/checkout/CartItemsSection'
import { ReceiverInfoSection } from '@/components/checkout/ReceiverInfoSection'
import { PaymentSummaryCard } from '@/components/checkout/PaymentSummaryCard'

export function CartCheckoutPage({ shop, onNavigate, onTrack }: {
  shop: ShopController
  onNavigate: (route: PageRoute) => void
  onTrack: (id?: string) => void
}) {
  const [recipient, setRecipient] = useState(shop.profile?.fullName ?? '')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [needInvoice, setNeedInvoice] = useState(false)
  const [method, setMethod] = useState<PaymentMethod>('cod')
  const [submitting, setSubmitting] = useState(false)
  const [validation, setValidation] = useState('')
  const [completed, setCompleted] = useState<Awaited<ReturnType<ShopController['placeOrder']>>>(null)
  const [saved, setSaved] = useState<Address[]>([])
  const { cart, profile, busy } = shop
  const useAddress = (a: Address) => {
    setRecipient(a.recipient)
    setPhone(a.phone)
    setAddress(`${a.addressLine}, ${a.city}`)
  }

  useEffect(() => {
    if (!profile) return
    let active = true
    accountApi.addresses().then(rows => {
      if (!active) return
      setSaved(rows)
      if (rows[0] && !phone && !address) useAddress(rows[0])
    }).catch(() => {})
    return () => { active = false }
  }, [profile?.id])

  useEffect(() => {
    if (profile) shop.refreshCart()
  }, [profile?.id])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!cart?.canCheckout || submitting || busy) return
    const finalAddress = address.trim() + (needInvoice ? ' [Yêu cầu hóa đơn điện tử]' : '')
    if (recipient.trim().length < 2 || address.trim().length < 8 || finalAddress.length > 300) {
      setValidation('Kiểm tra lại tên người nhận và địa chỉ giao hàng từ 8 đến 300 ký tự, gồm cả ghi chú hóa đơn.')
      return
    }
    setValidation('')
    setSubmitting(true)
    const res = await shop.placeOrder({ recipient, phone: phone.replace(/[\s.-]/g,''), address: finalAddress, method })
    setSubmitting(false)
    if (res) {
      setCompleted(res)
      window.scrollTo({top: 0})
    }
  }

  if (completed) {
    const online = method === 'vnpay_sandbox'
    return <div className="shop-page">
      <section className="shop-sheet max-w-2xl mx-auto text-center sm:py-10">
        <CheckCircle2 className="mx-auto mb-5 text-secondary" size={60} strokeWidth={1.6}/>
        <h1 className="shop-title">{online ? 'Đã tạo đơn hàng' : 'Đặt hàng thành công'}</h1>
        <p className="mt-3 text-lg text-on-surface-variant" role="status">
          {!online ? 'Bạn sẽ thanh toán khi nhận hàng.' : completed.payment?.paymentUrl
            ? 'Mở cổng VNPAY để tiếp tục thanh toán.'
            : 'Chưa nhận được liên kết VNPAY. Hãy kiểm tra đơn đã tạo trước khi đặt lại.'}
        </p>
        <div className="my-6 border-y border-slate-200 divide-y divide-slate-200">
          {completed.orders.map(o => <button key={o.id} className="py-4 text-left flex items-center flex-wrap gap-3 w-full hover:text-primary" onClick={() => onTrack(o.id)}>
            <span className="flex-1 min-w-40"><strong>#{o.id.slice(0,8).toUpperCase()}</strong><span className="block text-on-surface-variant">{o.seller}</span>
              {!online && o.shopOpensAt && <span className="block text-on-surface-variant">Cửa hàng đang nghỉ, sẽ xác nhận từ {noticeTime(o.shopOpensAt)}</span>}</span>
            <strong className="text-lg">{money(o.total)}</strong><ArrowRight size={18}/>
          </button>)}
        </div>
        {completed.payment?.paymentUrl && <a href={completed.payment.paymentUrl}
          className="flex items-center justify-center gap-2 px-4 py-4 mb-3 rounded-xl bg-primary text-white text-lg font-semibold">
          Thanh toán {money(completed.payment.amount)} <ArrowRight size={19}/></a>}
        <Button className="h-13 w-full text-base" variant={online ? 'secondary' : 'default'} onClick={() => onTrack(completed.orders[0]?.id)}>Theo dõi đơn hàng</Button>
        <button className="text-primary font-semibold mt-5 py-2" onClick={() => onNavigate('store')}>Tiếp tục mua sắm</button>
      </section>
    </div>
  }

  const browse = () => onNavigate('store')
  return <div className="shop-page">
    <header className="flex flex-wrap gap-3 justify-between items-center mb-6 sm:mb-8">
      <h1 className="shop-title">Thanh toán</h1>
      <button onClick={browse} className="flex gap-2 items-center py-2 font-semibold text-primary hover:underline">
        <ArrowLeft size={19}/> Tiếp tục mua sắm
      </button>
    </header>
    {!shop.ready ? <p role="status">Đang tải giỏ hàng…</p>
      : !profile ? <section className="shop-sheet text-center py-14">
        <ShoppingBag className="mx-auto text-primary mb-5" size={52} strokeWidth={1.5}/>
        <h2 className="shop-heading">Đăng nhập để xem giỏ hàng</h2>
        <p className="mt-2 mb-6 text-on-surface-variant">Xem các linh kiện đã chọn và điền thông tin nhận hàng.</p>
        <Button className="h-12 text-base px-6" onClick={() => shop.open('login')}><LogIn size={19}/>Đăng nhập</Button>
      </section> : !cart ? <section role="status" className="shop-sheet">{shop.message || 'Đang tải giỏ hàng…'}
        {!busy && <button className="text-primary ml-2 font-semibold" onClick={shop.refreshCart}>Tải lại</button>}</section>
      : !cart.items.length ? <CartItemsSection items={[]} busy={busy} onChangeQty={shop.change} onBrowseStore={browse}/>
      : <form onSubmit={handleSubmit} onChange={() => setValidation('')} className="grid gap-6 lg:gap-7 lg:grid-cols-[minmax(0,1fr)_minmax(380px,36%)] items-start">
        <fieldset disabled={submitting} className="min-w-0 grid gap-6">
          <CartItemsSection items={cart.items} busy={busy} onChangeQty={shop.change} onBrowseStore={browse}/>
          <ReceiverInfoSection saved={saved} onPick={useAddress} recipient={recipient} onRecipientChange={setRecipient} phone={phone} onPhoneChange={setPhone}
            address={address} onAddressChange={setAddress} needInvoice={needInvoice} onNeedInvoiceChange={setNeedInvoice}/>
        </fieldset>
        <PaymentSummaryCard cart={cart} method={method} onMethodChange={setMethod} busy={busy} submitting={submitting}
          error={validation || shop.message}/>
      </form>}
  </div>
}
