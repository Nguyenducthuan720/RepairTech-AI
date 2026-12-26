import { useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { call, money, repairApi } from '@/lib/shop-api'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { Message } from '@/components/ui/Field'
import { RefundForm } from '@/components/shop/RefundForm'
import { AdminPanel, EmptyState, FilterChips, formatDateTime, StatusBadge } from '@/pages/admin/components/AdminPrimitives'

export type SellerOrder = {
  id: string; providerId: string; repairOrderId: string | null; status: string; createdAt: string; returnNote: string | null
  total: number; shippingFee: number; discount: number
  address: { recipient: string; phone: string; address: string }
  payment: { id: string; method: string; status: string } | null
  items: { id: string; sku: string; name: string; price: number; quantity: number; warrantyMonths: number }[]
}

type Filter = 'todo' | 'shipping' | 'returns' | 'all'
const GROUPS: Record<Exclude<Filter, 'all'>, string[]> = {
  todo: ['pending', 'confirmed', 'processing', 'delivery_failed'], shipping: ['shipping', 'delivered'], returns: ['return_requested', 'returned'],
}
const NEXT: Record<string, [string, string]> = {
  pending: ['confirmed', 'Xác nhận đơn'], confirmed: ['processing', 'Bắt đầu đóng gói'], processing: ['shipping', 'Giao cho vận chuyển'],
  shipping: ['delivered', 'Đã giao tới khách'], delivery_failed: ['shipping', 'Giao lại'],
}
const HANDED_OVER = ['delivered', 'completed', 'return_requested', 'returned']
const cashDueOf = (o: SellerOrder) => o.payment?.method === 'cod' && o.payment.status === 'unpaid' && HANDED_OVER.includes(o.status)
// A finished order still needs work while its cash is not recorded.
const inGroup = (o: SellerOrder, f: Exclude<Filter, 'all'>) => GROUPS[f].includes(o.status) || f === 'todo' && o.status === 'completed' && cashDueOf(o)
const PAGE = 10

export function ShopOrders({ orders, onChanged }: { orders: SellerOrder[]; onChanged: () => void }) {
  const [filter, setFilter] = useState<Filter>('todo')
  const [limit, setLimit] = useState(PAGE)
  const [open, setOpen] = useState('')
  const [refunding, setRefunding] = useState('')
  const [refusing, setRefusing] = useState('')
  const { busy, error, notice, run } = useAction()
  const count = (f: Exclude<Filter, 'all'>) => orders.filter(o => inGroup(o, f)).length
  const shown = useMemo(() => filter === 'all' ? orders : orders.filter(o => inGroup(o, filter)), [orders, filter])

  const act = async (work: () => Promise<unknown>, done: string) => { if (await run(work, done)) onChanged() }
  const move = (o: SellerOrder, status: string, done: string, reason?: string) => void act(() => call(`seller/orders/${o.id}/status`, 'POST', { status, reason }), done)

  return <AdminPanel title="Đơn linh kiện" toolbar={<FilterChips value={filter} onChange={f => { setFilter(f); setLimit(PAGE) }} options={[
    { value: 'todo', label: 'Cần xử lý', count: count('todo') }, { value: 'shipping', label: 'Đang giao, đã giao', count: count('shipping') },
    { value: 'returns', label: 'Trả hàng', count: count('returns') }, { value: 'all', label: 'Tất cả', count: orders.length },
  ]} />}>
    {(error || notice) && <div className="p-4"><Message error={error} notice={notice} /></div>}
    {!shown.length ? <EmptyState title="Không có đơn trong mục này" hint="Đơn khách đặt tại cửa hàng sẽ hiện ở đây." />
      : <ul className="divide-y divide-outline-variant/60">
        {shown.slice(0, limit).map(o => {
          const paid = o.payment?.status === 'paid' || o.payment?.status === 'refund_pending'
          const online = o.payment?.method === 'vnpay_sandbox'
          // An online order is confirmed by the payment gateway, not by the shop.
          // A part fitted at the shop is never shipped: it closes when the customer accepts the work.
          const step = o.status === 'pending' ? online ? undefined : NEXT.pending : o.repairOrderId ? undefined : NEXT[o.status]
          const cashDue = cashDueOf(o)
          const expanded = open === o.id
          return <li key={o.id} className="px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2"><strong>#{o.id.slice(0, 8).toUpperCase()}</strong>
                  <StatusBadge status={o.status} label={o.status === 'pending' ? online ? 'Chờ khách thanh toán' : 'Chờ xác nhận' : undefined}/>
                  {paid && <StatusBadge status={o.payment!.status}/>}{cashDue && <StatusBadge status="unpaid" label="Chưa ghi nhận tiền"/>}</p>
                <p className="mt-1 text-sm text-on-surface-variant">{o.items[0]?.name}{o.items.length > 1 && ` và ${o.items.length - 1} món khác`}</p>
                <p className="mt-1 text-sm"><strong>{money(o.total)}</strong> · {formatDateTime(o.createdAt)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {step && <Button className="h-11" disabled={busy} onClick={() => move(o, step[0], `Đơn #${o.id.slice(0, 8).toUpperCase()}: ${step[1].toLowerCase()}.`)}>{step[1]}</Button>}
                <Button className="h-11" variant="outline" aria-expanded={expanded} onClick={() => { setOpen(expanded ? '' : o.id); setRefunding('') }}>
                  Chi tiết<ChevronDown size={17} aria-hidden="true" className={expanded ? 'rotate-180' : ''}/></Button>
              </div>
            </div>
            {o.status === 'return_requested' && <p className="mt-3 rounded-lg bg-tertiary-container p-3 text-on-tertiary-container">{o.returnNote ?? 'Khách yêu cầu trả đơn này. Gọi khách để hỏi lý do.'}</p>}
            {expanded && <div className="mt-4 grid gap-4 border-t border-outline-variant pt-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div><h3 className="font-semibold">Giao đến</h3>
                  <p className="mt-1">{o.address.recipient} · <a className="text-primary underline" href={'tel:' + o.address.phone}>{o.address.phone}</a></p>
                  <p className="text-on-surface-variant">{o.address.address}</p>
                  {o.repairOrderId && <p className="mt-1 text-on-surface-variant">Mua kèm lắp đặt, đơn sửa #{o.repairOrderId.slice(0, 8).toUpperCase()}</p>}</div>
                <ul className="grid gap-2 content-start">{o.items.map(i => <li key={i.id} className="flex justify-between gap-3">
                  <span className="min-w-0">{i.name}<span className="block text-sm text-on-surface-variant">SKU {i.sku} · Số lượng {i.quantity} · Bảo hành {i.warrantyMonths} tháng</span></span>
                  <strong className="shrink-0">{money(i.price * i.quantity)}</strong></li>)}</ul>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {cashDue && <Button className="h-12 text-base" disabled={busy}
                  onClick={() => void act(() => repairApi.confirmCash(o.payment!.id), 'Đã ghi nhận tiền mặt của đơn.')}>Đã thu {money(o.total)} tiền mặt</Button>}
                {o.status === 'shipping' && <ConfirmAction label="Giao không thành công" confirmLabel="Xác nhận" busy={busy}
                  question="Khách không nhận được hàng? Bạn có thể giao lại hoặc hủy đơn sau đó." onConfirm={() => move(o, 'delivery_failed', 'Đã ghi nhận giao không thành công.')}/>}
                {o.status === 'delivered' && <p className="basis-full text-on-surface-variant">Đơn hoàn tất khi khách xác nhận đã nhận hàng, hoặc tự hoàn tất sau 7 ngày nếu cửa hàng đã ghi nhận tiền.</p>}
                {o.repairOrderId && o.status === 'confirmed' && <p className="basis-full text-on-surface-variant">Giữ linh kiện tại cửa hàng để lắp. Đơn tự hoàn tất khi khách nghiệm thu. Khách không đến thì hủy đơn, lịch hẹn hủy theo.</p>}
                {o.status === 'return_requested' && <>
                  <ConfirmAction tone="default" label="Đã nhận lại hàng" confirmLabel="Xác nhận đã nhận" busy={busy}
                    question="Hàng đã về cửa hàng? Tồn kho không tự tăng, hãy cập nhật ở mục Sản phẩm nếu hàng còn bán được."
                    onConfirm={() => move(o, 'returned', 'Đã nhận lại hàng. Lập phiếu hoàn tiền nếu đã thu tiền của khách.')}/>
                  {refusing !== o.id && <Button className="h-12 text-base text-error hover:bg-error-container hover:text-error" variant="ghost" disabled={busy}
                    onClick={() => setRefusing(o.id)}>Từ chối trả hàng</Button>}
                </>}
                {paid && ['confirmed', 'delivery_failed', 'returned'].includes(o.status) && refunding !== o.id
                  && <Button className="h-12 text-base" variant="outline" onClick={() => setRefunding(o.id)}>Hoàn tiền</Button>}
                {['pending', 'confirmed', 'delivery_failed'].includes(o.status) && !paid && <ConfirmAction label="Hủy đơn" confirmLabel="Xác nhận hủy" busy={busy}
                  question="Hủy đơn này? Hàng đang giữ sẽ trở lại kho." onConfirm={() => move(o, 'cancelled', 'Đã hủy đơn.')}/>}
              </div>
              {refusing === o.id && o.status === 'return_requested' && <form className="grid gap-3 rounded-xl bg-surface-container-low p-4" onSubmit={e => {
                e.preventDefault()
                move(o, 'completed', 'Đã từ chối trả hàng và báo lý do cho khách.', String(new FormData(e.currentTarget).get('reason')).trim())
                setRefusing('')
              }}>
                <label className="shop-label">Lý do từ chối, khách sẽ đọc được<textarea name="reason" rows={2} required minLength={5} maxLength={500} className="shop-input"/></label>
                <p className="text-on-surface-variant">Đơn sẽ hoàn tất. Khách vẫn gửi được khiếu nại tới RepairTech.</p>
                <div className="flex flex-wrap gap-3"><Button className="h-12 text-base" variant="danger" disabled={busy}>Từ chối trả hàng</Button>
                  <Button type="button" variant="ghost" className="h-12 text-base" onClick={() => setRefusing('')}>Quay lại</Button></div>
              </form>}
              {refunding === o.id && o.payment && <RefundForm paymentId={o.payment.id} onCancel={() => setRefunding('')}
                onDone={() => { setRefunding(''); void act(async () => {}, 'Đã lập phiếu hoàn tiền. Quản trị viên sẽ xác nhận.') }}/>}
            </div>}
          </li>
        })}
      </ul>}
    {shown.length > limit && <div className="p-4 text-center"><Button variant="outline" className="h-11" onClick={() => setLimit(n => n + PAGE)}>Xem thêm đơn</Button></div>}
  </AdminPanel>
}
