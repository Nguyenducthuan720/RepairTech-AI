import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError, money, paymentsApi, repairApi } from '@/lib/shop-api'
import type { BookingSlot, Quotation, RepairOrderSummary, RepairRequestSummary } from '@/types/domain'
import { Button } from '@/components/ui/button'
import { QuoteComparison } from './QuoteComparison'
import { ShopRating } from '@/components/repair/ShopRating'
import { ConfirmAction } from '@/components/ui/ConfirmAction'

/** Runs one API action, then reloads the page data. Resolves false when the action failed. */
export type RunAction = (work: () => Promise<unknown>, notice: string) => Promise<boolean>

const zone = { timeZone: 'Asia/Ho_Chi_Minh' } as const
const dateTime = new Intl.DateTimeFormat('vi-VN', { ...zone, dateStyle: 'short', timeStyle: 'short' })
const time = new Intl.DateTimeFormat('vi-VN', { ...zone, timeStyle: 'short' })
const vietnamDay = (daysAhead: number) => new Date(Date.now() + 7 * 3_600_000 + daysAhead * 86_400_000).toISOString().slice(0, 10)

function QuoteCard({ quote, shop, children }: { quote: Quotation; shop?: string; children?: ReactNode }) {
  return <section className="rounded-xl border border-slate-200 p-4 sm:p-5 space-y-3">
    <div className="flex flex-wrap justify-between gap-2">
      <h3 className="font-semibold text-lg">{quote.kind === 'official' ? 'Báo giá chính thức' : 'Báo giá dự kiến'}{shop && ' · ' + shop}</h3>
      <strong className="text-xl text-primary tabular-nums">{quote.total ? money(quote.total) : 'Kiểm tra miễn phí'}</strong>
    </div>
    <ul className="space-y-1">
      {quote.items.map(i => <li key={i.id} className="flex justify-between gap-3">
        <span>{i.description}{i.quantity > 1 && ` × ${i.quantity}`}</span><span className="tabular-nums">{money(i.subtotal)}</span>
      </li>)}
    </ul>
    <p className="text-on-surface-variant">{quote.terms}</p>
    <p className="text-on-surface-variant">Bảo hành: {quote.warrantyTerms} · Thời gian làm: {quote.durationMinutes} phút · Hiệu lực đến {dateTime.format(new Date(quote.expiresAt))}</p>
    {children}
  </section>
}

function SlotPicker({ quote, busy, run }: { quote: Quotation; busy: boolean; run: RunAction }) {
  const [date, setDate] = useState(() => vietnamDay(1))
  const [slots, setSlots] = useState<BookingSlot[]>()
  const [closed, setClosed] = useState(false)
  const [choice, setChoice] = useState('')
  const [error, setError] = useState('')
  // A repeated click or a retry after a lost response must not book twice.
  const attempt = useRef({ choice: '', key: '' })

  useEffect(() => {
    let active = true
    setSlots(undefined)
    setChoice('')
    setError('')
    if (!date) return
    repairApi.slots(quote.providerId, date, quote.durationMinutes)
      .then(r => { if (active) { setSlots(r.slots); setClosed(r.closed) } })
      .catch(e => { if (active) setError(e instanceof ApiError ? e.message : 'Chưa tải được giờ trống.') })
    return () => { active = false }
  }, [date, quote.id])

  const id = (s: BookingSlot) => s.technicianId + s.startAt
  const slot = slots?.find(s => id(s) === choice)
  function book() {
    if (!slot) return
    if (attempt.current.choice !== choice) attempt.current = { choice, key: crypto.randomUUID() }
    void run(() => repairApi.book(quote.id, slot, attempt.current.key), 'Đã đặt lịch sửa chữa.')
  }

  return <div className="grid sm:grid-cols-[200px_1fr_auto] gap-3 items-end">
    <label className="shop-label">Ngày hẹn
      <input type="date" className="shop-input" value={date} min={vietnamDay(0)} max={vietnamDay(89)} onChange={e => setDate(e.target.value)}/>
    </label>
    <label className="shop-label">Giờ và kỹ thuật viên
      <select className="shop-input" value={choice} disabled={!slots?.length} onChange={e => setChoice(e.target.value)}>
        <option value="">{!slots ? 'Đang tải giờ trống…' : slots.length ? 'Chọn giờ' : closed ? 'Cửa hàng nghỉ ngày này' : 'Hết giờ trống, hãy chọn ngày khác'}</option>
        {slots?.map(s => <option key={id(s)} value={id(s)}>{time.format(new Date(s.startAt))} – {time.format(new Date(s.endAt))} · {s.technicianName}</option>)}
      </select>
    </label>
    <Button className="h-12 text-base" disabled={busy || !slot} onClick={book}>Đặt lịch</Button>
    {error && <p role="alert" className="sm:col-span-3 text-error">{error}</p>}
  </div>
}

function RequestActions({ request, busy, run }: { request: RepairRequestSummary; busy: boolean; run: RunAction }) {
  const chosen = request.quotations.find(q => q.status === 'accepted')
  const accepted = chosen && new Date(chosen.expiresAt) > new Date() ? chosen : undefined
  const open = request.quotations.filter(q => q.status === 'sent' && new Date(q.expiresAt) > new Date())
  const shop = (q: Quotation) => request.recipients.find(r => r.providerId === q.providerId)?.providerName
  const waiting = request.recipients.filter(r => r.status !== 'declined').length
  if (!['requested', 'quoted'].includes(request.status)) return null
  return <div className="space-y-4">
    {accepted ? <QuoteCard quote={accepted} shop={shop(accepted)}><SlotPicker quote={accepted} busy={busy} run={run}/></QuoteCard>
      : open.length ? <>{open.length > 1 && <QuoteComparison requestId={request.id}/>}{open.map(q => <QuoteCard key={q.id} quote={q} shop={shop(q)}>
        <ShopRating providerId={q.providerId}/>
        <div className="flex flex-wrap gap-3">
          <Button className="h-12 text-base" disabled={busy}
            onClick={() => run(() => repairApi.acceptQuote(q.id), 'Đã chọn báo giá. Hãy chọn giờ hẹn.')}>Chọn báo giá này</Button>
          <Button variant="outline" className="h-12 text-base" disabled={busy}
            onClick={() => run(() => repairApi.rejectQuote(q.id), 'Đã từ chối báo giá.')}>Từ chối</Button>
        </div>
      </QuoteCard>)}</>
      : <p className="text-on-surface-variant">{chosen ? 'Báo giá bạn chọn đã hết hạn. Cửa hàng cần gửi báo giá mới.' : waiting
        ? `${waiting} cửa hàng đang xem yêu cầu. Báo giá sẽ hiện ở đây.`
        : request.recipients.length ? 'Các cửa hàng đã từ chối yêu cầu này. Hãy hủy và gửi lại tới cửa hàng khác.'
        : 'Chưa có cửa hàng nào ở khu vực này nhận yêu cầu.'}</p>}
    <ConfirmAction label="Hủy yêu cầu" question="Hủy yêu cầu này? Bạn cần gửi yêu cầu mới nếu muốn sửa lại." confirmLabel="Xác nhận hủy"
      busy={busy} onConfirm={() => void run(() => repairApi.cancelRequest(request.id), 'Đã hủy yêu cầu.')}/>
  </div>
}

function Rework({ repair, busy, run, onClose }: { repair: RepairOrderSummary; busy: boolean; run: RunAction; onClose: () => void }) {
  return <form className="grid gap-4 rounded-xl bg-surface-container-low p-4" onSubmit={e => {
    e.preventDefault()
    const reason = String(new FormData(e.currentTarget).get('reason')).trim()
    void run(() => repairApi.complete(repair.id, false, reason), 'Đã gửi lại cho cửa hàng xử lý.')
  }}>
    <label className="shop-label">Máy còn lỗi gì<textarea name="reason" rows={3} required minLength={5} maxLength={500}
      placeholder="Ví dụ: dùng khoảng 10 phút thì máy vẫn tự tắt" className="shop-input"/></label>
    <div className="flex flex-wrap gap-3"><Button className="h-12 text-base" disabled={busy}>Gửi cửa hàng sửa lại</Button>
      <Button type="button" variant="ghost" className="h-12 text-base" onClick={onClose}>Quay lại</Button></div>
  </form>
}

function OrderActions({ repair, request, busy, run }: {
  repair: RepairOrderSummary; request?: RepairRequestSummary; busy: boolean; run: RunAction
}) {
  const [rework, setRework] = useState(false)
  if (repair.status === 'scheduled') return <div className="space-y-3">
    {request?.serviceMode === 'at_store' && <p>Mang máy và sạc tới đúng giờ, đọc mã <strong>#{repair.id.slice(0, 8).toUpperCase()}</strong> ở quầy. Muốn đổi giờ thì hủy lịch rồi chọn giờ khác.</p>}
    <ConfirmAction label="Hủy lịch hẹn" confirmLabel="Xác nhận hủy"
    question="Hủy lịch hẹn này? Linh kiện mua kèm chưa xác nhận cũng sẽ được hủy." busy={busy}
    onConfirm={() => void run(() => repairApi.cancelAppointment(repair.appointmentId), 'Đã hủy lịch hẹn.')}/></div>

  if (repair.status === 'awaiting_approval') {
    const mine = request?.quotations.filter(q => q.providerId === repair.providerId) ?? []
    const official = mine.find(q => q.kind === 'official' && q.status === 'sent')
    const agreed = mine.find(q => q.status === 'accepted')
    const quote = official ?? agreed
    return <div className="space-y-4">
      {!official && <p>Cửa hàng giữ nguyên giá đã thống nhất.</p>}
      {quote && <QuoteCard quote={quote}/>}
      <Button className="h-12 text-base" disabled={busy}
        onClick={() => run(() => repairApi.decideOfficial(repair.id, true, official?.id), 'Đã duyệt báo giá. Cửa hàng sẽ bắt đầu sửa.')}>Đồng ý sửa</Button>
      <ConfirmAction label="Không sửa nữa" confirmLabel="Xác nhận không sửa" busy={busy}
        question="Dừng tại đây? Bạn nhận lại máy và được miễn phí kiểm tra."
        onConfirm={() => void run(() => repairApi.decideOfficial(repair.id, false), 'Đã ghi nhận bạn không sửa.')}/>
    </div>
  }

  const change = repair.changeRequests.find(c => c.status === 'pending')
  if (repair.status === 'awaiting_additional_approval' && change) return <section className="rounded-xl border border-amber-300 p-4 sm:p-5 space-y-3">
    <h3 className="font-semibold text-lg">Phát sinh cần bạn duyệt</h3>
    <p>{change.reason}</p>
    <ul>{change.items.map(i => <li key={i.id} className="flex justify-between gap-3">
      <span>{i.description}{i.quantity > 1 && ` × ${i.quantity}`}</span><strong>{money(i.unitPrice * i.quantity)}</strong></li>)}</ul>
    <div className="flex flex-wrap gap-3">
      <Button className="h-12 text-base" disabled={busy}
        onClick={() => run(() => repairApi.decideChange(change.id, true), 'Đã duyệt phần phát sinh.')}>Duyệt thêm</Button>
      <Button variant="outline" className="h-12 text-base" disabled={busy}
        onClick={() => run(() => repairApi.decideChange(change.id, false), 'Đã từ chối phát sinh, cửa hàng sửa theo báo giá cũ.')}>Không thêm, sửa tiếp</Button>
      <ConfirmAction label="Dừng sửa" question={`Dừng sửa và thanh toán ${money(repair.total)} cho phần đã duyệt?`} confirmLabel="Xác nhận dừng" busy={busy}
        onConfirm={() => void run(() => repairApi.decideChange(change.id, false, true), 'Đã dừng sửa chữa.')}/>
    </div>
  </section>

  if (repair.status === 'awaiting_acceptance' && rework) return <Rework repair={repair} busy={busy} run={run} onClose={() => setRework(false)}/>
  if (repair.status === 'awaiting_acceptance') return <div className="flex flex-wrap gap-3">
    <Button className="h-12 text-base" disabled={busy}
      onClick={() => run(() => repairApi.complete(repair.id, true), 'Đã nghiệm thu.')}>Máy đã ổn, nghiệm thu</Button>
    <Button variant="outline" className="h-12 text-base" disabled={busy}
      onClick={() => setRework(true)}>Chưa ổn, sửa lại</Button>
  </div>

  if (repair.status === 'awaiting_settlement') return <div className="flex flex-wrap items-center gap-3">
    <p className="flex-1 min-w-60">Trả {money(repair.payment?.amount ?? repair.total)} tiền mặt tại cửa hàng, hoặc thanh toán trực tuyến.</p>
    <Button className="h-12 text-base" disabled={busy} onClick={() => run(async () => {
      const { paymentUrl } = await paymentsApi.initiate({ repairOrderId: repair.id, method: 'vnpay_sandbox' })
      if (paymentUrl) window.location.assign(paymentUrl)
    }, 'Đang mở VNPAY…')}>Thanh toán VNPAY</Button>
  </div>
  return null
}

export function RepairActions({ repair, request, latest = true, busy, run }: {
  latest?: boolean; repair?: RepairOrderSummary; request?: RepairRequestSummary; busy: boolean; run: RunAction
}) {
  // Cancelling a visit reopens its request, so the customer can choose another time.
  if (repair?.status === 'cancelled' && latest && request && ['requested', 'quoted'].includes(request.status))
    return <><p className="rounded-xl bg-tertiary-container p-4 text-on-tertiary-container">{repair.missedAt ? 'Bạn chưa mang máy tới lịch này. Không mất phí, bạn chọn giờ khác bên dưới.' : 'Lịch này đã hủy. Yêu cầu sửa vẫn còn, bạn có thể chọn giờ khác bên dưới.'}</p>
      <RequestActions request={request} busy={busy} run={run}/></>
  if (repair) return <OrderActions repair={repair} request={request} busy={busy} run={run}/>
  return request ? <RequestActions request={request} busy={busy} run={run}/> : null
}
