import { ReceiptButton } from '@/components/repair/DeviceReceipt'
import { Check, ChevronDown, MapPin, Store, Wallet, Wrench } from 'lucide-react'
import { money, paymentsApi, type Dispute, type Order, type PaymentMethod } from '@/lib/shop-api'
import type { RepairOrderSummary, RepairRequestSummary, WarrantyItem } from '@/types/domain'
import { windowOf } from '@/lib/visit-hours'
import { feeText } from '@/components/repair/PickupChoice'
import { REPAIR_FLOW, faultText, stepOf } from '@/lib/repair-flow'
import { showDay } from '@/lib/warranty'
import { Button } from '@/components/ui/button'
import { PartImage } from '@/components/ui/PartImage'
import { OrderProblem } from './OrderProblem'
import { ReviewForm } from './ReviewForm'
import { RepairActions, type RunAction } from './RepairActions'

export type TrackingTab = 'repairs' | 'orders' | 'warranties'
export const orderLabels: Record<string, string> = {
  pending: 'Chờ xác nhận', confirmed: 'Đã xác nhận', processing: 'Đang đóng gói',
  shipping: 'Đang giao hàng', delivered: 'Đã giao hàng', completed: 'Hoàn tất',
  cancelled: 'Đã hủy', delivery_failed: 'Giao không thành công',
  return_requested: 'Đã yêu cầu trả hàng', returned: 'Đã trả hàng',
}
export const repairLabels: Record<string,string> = {
  requested: 'Chờ tiếp nhận', open: 'Đã tiếp nhận', quoted: 'Đã có báo giá',
  scheduled: 'Đã xếp lịch', collected: 'Đang mang máy về cửa hàng', inspecting: 'Đang kiểm tra', awaiting_approval: 'Chờ bạn trả lời giá',
  awaiting_additional_approval: 'Chờ bạn duyệt phát sinh',
  repairing: 'Đang sửa chữa', testing: 'Đang kiểm tra hoàn thiện', awaiting_acceptance: 'Đã sửa xong, chờ bạn nhận',
  awaiting_settlement: 'Chờ thanh toán', completed: 'Hoàn tất', cancelled: 'Đã hủy',
  submitted: 'Đã gửi yêu cầu', accepted: 'Đã tiếp nhận', rejected: 'Đã từ chối', closed: 'Đã đóng',
}
/** A fetched device goes back to the customer whether it was repaired or not. */
const repairLabel = (r?: RepairOrderSummary) => r?.status === 'awaiting_acceptance' && r.trip
  ? r.testResult ? r.trip.returnHome ? 'Sửa xong, chờ mang trả' : undefined : 'Chờ trả lại máy' : undefined
const paymentLabels: Record<string,string> = {
  unpaid: 'Chưa thu tiền', failed: 'Thanh toán không thành công', expired: 'Hết hạn thanh toán',
  paid: 'Đã thanh toán', pending: 'Chờ thanh toán', refund_pending: 'Đang hoàn tiền', refunded: 'Đã hoàn tiền',
}
export const shortId = (id: string) => '#' + id.slice(0,8).toUpperCase()
const date = (value: string) => new Date(value).toLocaleString('vi-VN', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
})

function Status({ value, label }: { value: string; label: string }) {
  const color = ['cancelled','delivery_failed','returned','rejected'].includes(value) ? 'bg-error-container text-on-error-container'
    : ['delivered','completed'].includes(value) ? 'bg-secondary-container text-on-secondary-container'
    : ['pending','requested','return_requested'].includes(value) ? 'bg-tertiary-container text-on-tertiary-container' : 'bg-surface-container text-on-surface'
  return <span className={'inline-flex items-center gap-2 px-3 py-1.5 text-[15px] rounded-full font-semibold ' + color}>
    <span className="size-2 rounded-full bg-current" aria-hidden="true"/>{label}
  </span>
}

function Progress({ steps, current, finished }: { steps: string[]; current: number; finished: boolean }) {
  if (current < 0) return null
  return (
    <ol aria-label="Tiến độ" className="flex flex-col sm:flex-row pt-6 pb-2 gap-4 sm:gap-0">
      {steps.map((step, index) => {
        const done = index < current || finished
        const active = index === current && !finished
        return <li key={step} aria-current={active ? 'step' : undefined}
          className="flex flex-1 gap-3 items-center relative sm:flex-col text-[15px] sm:text-center">
          {index > 0 && <span aria-hidden="true" className={'absolute -top-4 h-4 w-0.5 left-[17px] sm:h-0.5 sm:w-full sm:top-[17px] sm:-left-1/2 ' +
            (index <= current ? 'bg-primary' : 'bg-slate-200')}/>}
          <span className={'grid place-items-center size-9 relative z-10 rounded-full font-semibold ' +
            (done ? 'bg-primary text-white' : active ? 'border-2 border-primary bg-secondary-container text-primary' : 'bg-slate-100 text-slate-600')}>
            {done ? <Check size={18}/> : index+1}
          </span>
          <span className={active || done ? 'font-semibold text-primary' : 'text-slate-600'}>{step}</span>
        </li>
      })}
    </ol>
  )
}

export function TrackingTimelineCard({ order, disputes, expanded, onToggle, busy, onCancel, run }: {
  disputes: Dispute[]
  run: RunAction
  order: Order
  expanded: boolean
  onToggle: () => void
  busy: boolean
  onCancel: () => void
}) {
  const stage = ['pending','confirmed','processing','shipping','delivered','completed'].indexOf(order.status)
  const progress = stage < 0 ? -1 : [-1,0,1,1,2,3,3][stage+1]
  const count = order.items.reduce((sum,i) => sum+i.quantity,0)
  const shipping = order.shippingFee ?? 0
  const discount = order.items.reduce((sum,i) => sum+i.price*i.quantity,0) + shipping - order.total
  // An online payment that was never finished. The shop cannot confirm the order until it is settled.
  const unpaid = order.status === 'pending' && (!order.payment || (order.payment.method === 'vnpay_sandbox' && order.payment.status === 'pending'))
  const pay = (method: PaymentMethod) => run(async () => {
    const { paymentUrl } = await paymentsApi.initiate({ checkoutGroupId: order.checkoutId, method })
    if (paymentUrl) window.location.assign(paymentUrl)
  }, method === 'cod' ? 'Đã chuyển sang trả tiền khi nhận hàng.' : 'Đang mở VNPAY…')
  return (
    <article className="shop-sheet">
      <header className="flex flex-wrap gap-3 justify-between items-center pb-5 border-b border-slate-200">
        <div className="flex flex-wrap gap-x-4 gap-y-1 items-baseline">
          <h2 className="text-xl font-bold">Đơn {shortId(order.id)}</h2>
          <time className="text-on-surface-variant" dateTime={order.createdAt}>{date(order.createdAt)}</time>
        </div>
        <Status value={order.status} label={orderLabels[order.status] || order.status}/>
      </header>
      {unpaid && order.expiresAt && <p className="mt-4 text-on-surface-variant">Thanh toán trước {date(order.expiresAt)} để giữ hàng.</p>}
      {unpaid && <div className="mt-4 rounded-xl bg-tertiary-container text-on-tertiary-container p-4 flex flex-wrap items-center gap-3">
        <p className="flex-1 basis-52">Đơn chưa thanh toán trực tuyến nên cửa hàng chưa thể xác nhận.</p>
        <Button className="h-12 text-base" disabled={busy} onClick={() => void pay('vnpay_sandbox')}>Thanh toán VNPAY</Button>
        <Button variant="outline" className="h-12 text-base" disabled={busy} onClick={() => void pay('cod')}>Trả khi nhận hàng</Button>
      </div>}
      {expanded && <Progress steps={['Đặt hàng','Chuẩn bị hàng','Vận chuyển','Đã nhận hàng']}
        current={progress} finished={order.status === 'completed'}/>}
      <ul className="divide-y divide-slate-100">
        {(expanded ? order.items : order.items.slice(0,1)).map((p,i) =>
          <li key={p.sku+i} className="flex flex-wrap gap-3 sm:gap-6 py-5 items-center">
            <PartImage imageUrl={p.imageUrl} categoryCode={p.categoryCode} alt="" className="size-20 sm:size-[104px] object-contain shrink-0"/>
            <div className="flex flex-1 basis-40 min-w-0 flex-col sm:flex-row gap-2 sm:gap-6 sm:items-center justify-between">
              <div className="min-w-0 max-w-2xl">
                <h3 className="text-base sm:text-lg font-semibold leading-snug">{p.name}</h3>
                <p className="mt-1.5 text-on-surface-variant">{p.quantity} × {money(p.price)}</p>
                {expanded && <p className="mt-1 text-sm text-on-surface-variant">SKU {p.sku}</p>}
              </div>
              <strong className="text-lg sm:text-xl tabular-nums">{money(p.price*p.quantity)}</strong>
            </div>
            {expanded && order.status === 'completed' && <div className="w-full">
              <ReviewForm target={{ orderItemId: p.id }} review={p.review} label="Đánh giá sản phẩm"/></div>}
          </li>)}
      </ul>
      {!expanded && order.items.length > 1 && <button onClick={onToggle}
        className="text-primary font-semibold mb-5 hover:underline">Xem thêm {order.items.length-1} sản phẩm</button>}
      {expanded && <div id={'order-'+order.id} className="grid md:grid-cols-2 gap-5 bg-slate-50 rounded-xl p-4 sm:p-5 mb-5 leading-relaxed">
        <div>
          <h3 className="flex gap-2 items-center font-semibold mb-2"><MapPin size={20} className="text-primary"/>Giao đến</h3>
          <p>{order.address.recipient} · {order.address.phone}</p>
          <p className="text-on-surface-variant">{order.address.address}</p>
        </div>
        <div>
          <h3 className="flex gap-2 items-center font-semibold mb-2"><Wallet size={20} className="text-primary"/>Thanh toán</h3>
          {order.payment && <p>{order.payment.method === 'cod' ? 'Khi nhận hàng (COD)' : 'VNPAY'} · {paymentLabels[order.payment.status] || order.payment.status}</p>}
          <p className="text-on-surface-variant">{shipping ? 'Phí giao hàng ' + money(shipping) : 'Miễn phí giao hàng'}</p>
          {discount > 0 && <p>Giảm giá {money(discount)}</p>}
        </div>
      </div>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 justify-between border-t border-slate-200 pt-5">
        <p className="flex items-center gap-2 text-on-surface-variant"><Store size={19} className="shrink-0"/>{order.seller}</p>
        <p className="flex flex-wrap gap-x-3 items-baseline">Tổng ({count} sản phẩm)
          <strong className="text-primary text-2xl tabular-nums">{money(order.total)}</strong></p>
      </div>
      <footer className="flex flex-wrap gap-3 mt-5 sm:justify-end">
        {order.status === 'pending' && <Button className="h-12 text-base text-error hover:bg-rose-50 hover:text-error" variant="ghost" disabled={busy}
          onClick={onCancel}>Hủy đơn</Button>}
        <Button className="flex-1 sm:flex-none h-12 text-base" variant="outline" aria-expanded={expanded} onClick={onToggle}>
          {expanded ? 'Thu gọn' : 'Xem chi tiết'}<ChevronDown size={19} className={expanded ? 'rotate-180' : ''}/>
        </Button>
      </footer>
      {order.returnUntil && <p className="mt-4 text-on-surface-variant">Đơn đã giao và tự hoàn tất. Nếu hàng có vấn đề, mở chi tiết để trả hàng trước {date(order.returnUntil)}.</p>}
      {order.status === 'return_requested' && <p className="mt-4 text-on-surface-variant">Cửa hàng đã nhận yêu cầu và sẽ liên hệ bạn để lấy lại hàng.</p>}
      {expanded && <OrderProblem target={{ orderId: order.id }} disputes={disputes} busy={busy} run={run}
        canReturn={Boolean(order.returnUntil)} canDispute={!['pending','cancelled'].includes(order.status)}/>}
    </article>
  )
}

export function RepairTimeline({ repair, request, latest = true, warranty, hasPhone, onOpenWarranty, disputes, busy, run }: {
  disputes: Dispute[]
  warranty?: WarrantyItem
  hasPhone: boolean
  onOpenWarranty: () => void
  /** False for an earlier cancelled visit of a request that was booked again. */
  latest?: boolean
  repair?: RepairOrderSummary; request?: RepairRequestSummary; busy: boolean; run: RunAction
}) {
  const entry = repair || request
  if (!entry) return null
  return <article className="shop-sheet">
    <div className="flex flex-wrap justify-between gap-4">
      <div>
        <p className="flex gap-2 items-center text-primary font-semibold"><Wrench size={19}/>
          {repair ? 'Đơn sửa chữa' : 'Yêu cầu'} {shortId(entry.id)}</p>
        <h2 className="text-xl font-bold mt-2">{request?.deviceDescription || 'Dịch vụ sửa chữa'}</h2>
      </div>
      <div><Status value={entry.status} label={repairLabel(repair) || repairLabels[entry.status] || entry.status}/></div>
    </div>
    <p className="mt-2 text-on-surface-variant">{request?.city && request.city + ' · '}{date(entry.createdAt)}</p>
    <Progress steps={REPAIR_FLOW.map(s => s.name)}
      current={stepOf(entry.status)} finished={entry.status === 'completed'}/>
    <div className="border-t border-slate-200 mt-5 pt-4 space-y-3">
      {request && <p>{faultText(request.symptoms)}</p>}
      {repair?.trip ? <div className="space-y-1">
        <p><strong>Cửa hàng tới lấy máy</strong> · {windowOf(repair.trip.from)}, {new Date(repair.trip.from).toLocaleDateString('vi-VN')}</p>
        <p>{repair.trip.address}</p>
        {repair.trip.courier && <p>Người đi: <strong>{repair.trip.courier.name}</strong></p>}
        <p className="text-on-surface-variant">{feeText(repair.trip)}</p></div>
        : repair?.startAt && <p><strong>Lịch hẹn</strong> · {date(repair.startAt)}</p>}
      {repair?.pickupAt && !['completed','cancelled'].includes(repair.status) && <p><strong>{repair.trip?.returnHome ? 'Hẹn mang máy trả' : 'Hẹn lấy máy'}</strong> · {date(repair.pickupAt)}</p>}
      {repair?.inspectionResult && <p><strong>Kết quả kiểm tra</strong> · {repair.inspectionResult}</p>}
      {repair?.testResult && <p><strong>Kết quả chạy thử</strong> · {repair.testResult}</p>}
      {repair?.items.map(i => <p key={i.id} className="flex justify-between gap-3"><span>{i.description} × {i.quantity}</span><strong>{money(i.subtotal)}</strong></p>)}
      {!!repair?.items.length && <p className="text-right text-lg font-semibold">Tổng chi phí <span className="text-primary ml-2">{money(repair.total)}</span></p>}
      {warranty && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-secondary-container text-on-secondary-container p-4">
        <p>Phiếu bảo hành <strong>{warranty.code}</strong>, đến {showDay(warranty.endsAt)}. {hasPhone ? 'Tra cứu được bằng số điện thoại trong hồ sơ.' : 'Thêm số điện thoại vào hồ sơ để tra cứu không cần đăng nhập.'}</p>
        <button type="button" className="min-h-11 font-semibold underline underline-offset-4" onClick={onOpenWarranty}>Xem phiếu</button>
      </div>}
      {repair?.status === 'completed' && <ReviewForm target={{ repairOrderId: repair.id }} review={repair.review} label="Đánh giá dịch vụ"/>}
      {repair && !['scheduled','cancelled'].includes(repair.status) && <ReceiptButton orderId={repair.id} label="Xem phiếu nhận máy"/>}
      <RepairActions repair={repair} request={request} latest={latest} busy={busy} run={run}/>
      {repair && <OrderProblem target={{ repairOrderId: repair.id }} disputes={disputes} busy={busy} run={run}
        canDispute={!['scheduled','cancelled'].includes(repair.status)}/>}
    </div>
  </article>
}
