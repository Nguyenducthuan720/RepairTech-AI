import { useState } from 'react'
import { trackingApi, type Dispute } from '@/lib/shop-api'
import { Button } from '@/components/ui/button'
import type { RunAction } from './RepairActions'

const STATUS: Record<string, string> = { open: 'Đã gửi, chờ xem xét', investigating: 'Đang xác minh', resolved: 'Đã giải quyết', closed: 'Đã đóng' }
const COPY = {
  return: { title: 'Yêu cầu trả hàng', label: 'Lý do trả hàng', hint: 'Ví dụ: hàng móp góc, sai mã, không vừa máy', send: 'Gửi yêu cầu trả hàng', max: 500 },
  dispute: { title: 'Khiếu nại với RepairTech', label: 'Vấn đề bạn gặp', hint: 'Mô tả sự việc và cách bạn đã trao đổi với cửa hàng', send: 'Gửi khiếu nại', max: 2000 },
}

/** Returning goods goes to the shop. A dispute goes to RepairTech, and only one can be open for an order. */
export function OrderProblem({ target, canReturn = false, canDispute, disputes, busy, run }: {
  target: { orderId: string } | { repairOrderId: string }
  canReturn?: boolean
  canDispute: boolean
  disputes: Dispute[]
  busy: boolean
  run: RunAction
}) {
  const [form, setForm] = useState<keyof typeof COPY>()
  const pending = disputes.some(d => ['open', 'investigating'].includes(d.status))
  if (!disputes.length && !canReturn && !canDispute) return null
  const copy = form && COPY[form]
  return <div className="mt-5 grid gap-3">
    {disputes.map(d => <section key={d.id} className="rounded-xl bg-surface-container-low p-4">
      <h3 className="font-semibold">Khiếu nại · {STATUS[d.status] ?? d.status}</h3>
      <p className="mt-1">{d.description}</p>
      {d.resolution && <p className="mt-2"><strong>Phản hồi:</strong> {d.resolution}</p>}
    </section>)}
    {copy ? <form className="grid gap-4 rounded-xl bg-surface-container-low p-4" onSubmit={async e => {
      e.preventDefault()
      const text = String(new FormData(e.currentTarget).get('text')).trim()
      const sent = form === 'return' && 'orderId' in target
        ? await run(() => trackingApi.requestReturn(target.orderId, text), 'Đã gửi yêu cầu trả hàng tới cửa hàng.')
        : await run(() => trackingApi.openDispute({ ...target, description: text }), 'Đã gửi khiếu nại. RepairTech sẽ phản hồi tại đơn này.')
      if (sent) setForm(undefined)
    }}>
      <h3 className="font-semibold">{copy.title}</h3>
      <label className="shop-label">{copy.label}<textarea name="text" rows={3} required minLength={5} maxLength={copy.max} placeholder={copy.hint} className="shop-input"/></label>
      <div className="flex flex-wrap gap-3"><Button className="h-12 text-base" disabled={busy}>{copy.send}</Button>
        <Button type="button" variant="ghost" className="h-12 text-base" onClick={() => setForm(undefined)}>Đóng</Button></div>
    </form> : <div className="flex flex-wrap gap-3">
      {canReturn && <Button variant="outline" className="h-12 text-base" disabled={busy} onClick={() => setForm('return')}>Trả hàng</Button>}
      {canDispute && !pending && <Button variant="ghost" className="h-12 text-base" disabled={busy} onClick={() => setForm('dispute')}>Khiếu nại</Button>}
    </div>}
  </div>
}
