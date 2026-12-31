import { LogIn } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ChatTaskController } from '@/hooks/useChatTask'
import type { Row, Task } from '@/lib/chat-task'
import { money } from '@/lib/shop-api'

function rows(task: Task): Row[] {
  if (task.kind === 'book') {
    const d = task.data
    return [
      { label: 'Máy', value: d.device!, step: 'device' }, { label: 'Tình trạng', value: d.symptoms!, step: 'symptoms' },
      { label: 'Thành phố', value: d.city!, step: 'city' },
      { label: 'Đưa máy tới', value: d.way === 'pickup' ? `Cửa hàng tới lấy\n${d.pickupAt}, ${d.area}` : 'Tôi mang máy tới', step: 'way' }, { label: 'Thời gian', value: d.time!, step: 'time' },
      { label: 'Điện thoại', value: d.phone!, step: 'phone' },
    ]
  }
  const p = task.preview!
  return [
    { label: 'Linh kiện', value: `${p.product.name}\n${p.product.seller} · bảo hành ${p.product.warrantyMonths} tháng`, step: 'product' },
    { label: 'Số lượng', value: `${p.quantity} × ${money(p.unitPrice)}`, step: 'quantity' },
    { label: 'Giao tới', value: `${p.shippingAddress.recipient} · ${p.shippingAddress.phone}\n${p.shippingAddress.address}`, step: 'place' },
    { label: 'Thanh toán', value: p.paymentMethod === 'cod' ? 'Tiền mặt khi nhận hàng' : 'Trả trước qua VNPAY', step: 'method' },
  ]
}

/** The buttons under the latest question, or the summary with the only control that places the order. */
export function ChatTaskCard({ control, onLogin }: { control: ChatTaskController; onLogin: () => void }) {
  const { task, busy } = control
  if (!task) return null
  if (task.step === 'login') return <Button type="button" className="h-12 self-start sm:ml-10 text-base" onClick={onLogin}><LogIn size={18} aria-hidden="true"/>Đăng nhập</Button>
  if (task.step !== 'confirm') return !task.choices.length ? null : <div className="flex flex-wrap gap-2 sm:pl-10">
    {task.choices.map((c, i) => <button key={i} type="button" disabled={busy} onClick={() => control.choose(c)}
      className={'min-h-11 rounded-lg border border-primary bg-surface-container-lowest px-4 py-2 text-left text-sm font-semibold text-primary hover:bg-surface-container-low disabled:opacity-50'
        + (c.detail ? ' w-full' : '')}>
      {c.label}{c.detail && <span className="block font-normal text-on-surface-variant">{c.detail}</span>}</button>)}
  </div>

  return <section aria-label={task.kind === 'order' ? 'Tóm tắt đơn hàng' : 'Tóm tắt yêu cầu sửa'}
    className="rounded-xl border border-primary bg-surface-container-lowest p-4">
    <dl className="divide-y divide-outline-variant">
      {rows(task).map(r => <div key={r.step} className="flex items-start gap-3 py-2.5 first:pt-0">
        <div className="min-w-0 flex-1"><dt className="text-sm text-on-surface-variant">{r.label}</dt>
          <dd className="whitespace-pre-line break-words font-medium">{r.value}</dd></div>
        <button type="button" disabled={busy} aria-label={`Sửa ${r.label.toLowerCase()}`} onClick={() => control.edit(r.step)}
          className="min-h-11 shrink-0 px-2 text-sm font-semibold text-primary underline underline-offset-4 disabled:opacity-50">Sửa</button>
      </div>)}
      {task.preview && <div className="flex items-baseline justify-between gap-3 py-3"><dt className="font-semibold">Tổng, miễn phí giao</dt>
        <dd className="text-xl font-bold text-primary tabular-nums">{money(task.preview.total)}</dd></div>}
    </dl>
    <Button type="button" className="mt-2 h-12 w-full text-base" disabled={busy} onClick={() => void control.confirm()}>
      {task.kind === 'order' ? 'Xác nhận đặt hàng' : 'Giữ lịch này'}</Button>
    <p className="mt-2 text-sm text-on-surface-variant">{task.kind === 'book' ? task.data.way === 'pickup' ? 'Không sửa thì miễn phí kiểm tra, bạn chỉ trả phí đi lại.' : 'Chưa mất phí. Không sửa thì miễn phí kiểm tra.'
      : 'Trợ lý chưa kiểm tra linh kiện có vừa máy của bạn không. Hãy xem lại loại và chuẩn, ví dụ DDR4 hay DDR5.'}</p>
  </section>
}
