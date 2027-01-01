import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError, money, paymentsApi, repairApi } from '@/lib/shop-api'
import type { BookingSlot, Quotation, RepairOrderSummary, RepairRequestSummary } from '@/types/domain'
import { Button } from '@/components/ui/button'
import { TimePicker } from '@/components/repair/TimePicker'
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
    <p className="text-on-surface-variant">{/^không bảo hành/i.test(quote.warrantyTerms) ? quote.warrantyTerms : 'Bảo hành: ' + quote.warrantyTerms} · {quote.kind !== 'official' && `Thời gian làm: ${quote.durationMinutes} phút · `}Hiệu lực đến {dateTime.format(new Date(quote.expiresAt))}</p>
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
  const shop = (q: Quotation) => request.recipients.find(r => r.providerId === q.providerId)?.providerName
  if (!['requested', 'quoted'].includes(request.status)) return null
  return <div className="space-y-4">
    {accepted ? <QuoteCard quote={accepted} shop={shop(accepted)}><SlotPicker quote={accepted} busy={busy} run={run}/></QuoteCard>
      : <p className="text-on-surface-variant">Yêu cầu này chưa có giờ hẹn. Bạn hủy rồi đặt lịch mới, hoặc mang máy tới cửa hàng và đọc số điện thoại.</p>}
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

/** While the shop still has to fetch the device, the customer may move the window or call it off (BR-106). */
function PickupVisit({ repair, busy, run }: { repair: RepairOrderSummary; busy: boolean; run: RunAction }) {
  const missed = repair.trip!.missed
  const [moving, setMoving] = useState(false)
  const [from, setFrom] = useState('')
  return <div className="space-y-4">
    <p className={missed ? 'rounded-xl bg-tertiary-container p-4 text-on-tertiary-container' : ''}>{missed ? 'Cửa hàng đã tới nhưng không gặp bạn. Không mất phí, bạn chọn giờ khác bên dưới.'
      : 'Cửa hàng gọi bạn trước khi tới. Để sẵn máy và sạc, sao lưu dữ liệu quan trọng.'}</p>
    {moving || missed ? <form className="grid gap-4 rounded-xl bg-surface-container-low p-4" onSubmit={e => {
      e.preventDefault()
      if (from) void run(() => repairApi.changeCollectTime(repair.id, from), 'Đã đổi giờ lấy máy.').then(ok => { if (ok) setMoving(false) })
    }}>
      <TimePicker providerId={repair.providerId} pickup value={from} onChange={setFrom}/>
      <div className="flex flex-wrap gap-3"><Button className="h-12 text-base" disabled={busy || !from}>Lưu giờ mới</Button>
        {!missed && <Button type="button" variant="ghost" className="h-12 text-base" onClick={() => setMoving(false)}>Quay lại</Button>}</div>
    </form> : <Button variant="outline" className="h-12 text-base" onClick={() => setMoving(true)}>Đổi giờ lấy máy</Button>}
    <ConfirmAction label="Hủy lịch" confirmLabel="Xác nhận hủy" question="Hủy lịch lấy máy? Bạn không mất phí. Muốn sửa sau thì đặt lịch mới." busy={busy}
      onConfirm={() => void run(() => repairApi.cancelAppointment(repair.appointmentId), 'Đã hủy lịch lấy máy.')}/>
  </div>
}

function OrderActions({ repair, request, busy, run }: {
  repair: RepairOrderSummary; request?: RepairRequestSummary; busy: boolean; run: RunAction
}) {
  const [rework, setRework] = useState(false)
  if (repair.status === 'scheduled' && repair.trip) return <PickupVisit repair={repair} busy={busy} run={run}/>
  if (repair.status === 'collected') return <p>Nhân viên đã nhận máy và đang mang về cửa hàng. Xem ảnh và tình trạng máy trong phiếu nhận máy. Nếu bạn chưa giao máy, hãy gửi khiếu nại bên dưới.</p>
  if (repair.status === 'scheduled') return <div className="space-y-3">
    {request?.serviceMode === 'at_store' && <p>Mang máy và sạc tới đúng giờ, đọc mã <strong>#{repair.id.slice(0, 8).toUpperCase()}</strong> ở quầy. Muốn đổi giờ thì hủy lịch rồi chọn giờ khác.</p>}
    <ConfirmAction label="Hủy lịch hẹn" confirmLabel="Xác nhận hủy"
    question="Hủy lịch hẹn này? Linh kiện mua kèm chưa xác nhận cũng sẽ được hủy." busy={busy}
    onConfirm={() => void run(() => repairApi.cancelAppointment(repair.appointmentId), 'Đã hủy lịch hẹn.')}/></div>

  if (repair.status === 'inspecting') return <p>Cửa hàng đang kiểm tra máy, sau đó sẽ gọi bạn để báo giá và giờ trả máy. Bạn không cần bấm gì.</p>

  if (repair.status === 'awaiting_approval') {
    const mine = request?.quotations.filter(q => q.providerId === repair.providerId) ?? []
    const official = mine.find(q => q.kind === 'official' && q.status === 'sent')
    const agreed = mine.find(q => q.status === 'accepted')
    const quote = official ?? agreed
    return <div className="space-y-4">
      {!official && <p>Cửa hàng giữ nguyên giá đã thống nhất.</p>}
      {quote && <QuoteCard quote={quote}/>}
      <p>Cửa hàng chưa gọi được bạn. Bạn trả lời ở đây hoặc chờ cửa hàng gọi lại. Chưa trả lời thì cửa hàng chưa sửa.{!repair.items.some(i => i.purchasedItemId) && ' Sau 7 ngày không có câu trả lời, đơn tự dừng, bạn nhận lại máy và không mất phí kiểm tra.'}
        {repair.trip && repair.trip.fee > 0 && ' Không sửa thì bạn vẫn trả phí đi lại.'}</p>
      <Button className="h-12 text-base" disabled={busy}
        onClick={() => run(() => repairApi.decideOfficial(repair.id, true, official?.id), 'Đã duyệt báo giá. Cửa hàng sẽ bắt đầu sửa.')}>Đồng ý sửa</Button>
      <ConfirmAction label="Không sửa nữa" confirmLabel="Xác nhận không sửa" busy={busy}
        question={`Dừng tại đây? Bạn nhận lại máy và được miễn phí kiểm tra.${repair.trip && repair.trip.fee > 0 ? ' Bạn vẫn trả phí đi lại.' : ''}`}
        onConfirm={() => void run(() => repairApi.decideOfficial(repair.id, false), 'Đã ghi nhận bạn không sửa.')}/>
    </div>
  }

  const change = repair.changeRequests.find(c => c.status === 'pending')
  if (repair.status === 'awaiting_additional_approval' && change) return <section className="rounded-xl border border-tertiary/40 p-4 sm:p-5 space-y-3">
    <h3 className="font-semibold text-lg">Phát sinh cần bạn duyệt</h3>
    <p>{change.reason}</p>
    <p className="text-on-surface-variant">Sau 7 ngày không có câu trả lời, cửa hàng sửa tiếp theo giá đã duyệt, không thu thêm.</p>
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
  const payOnline = async () => {
    const { paymentUrl } = await paymentsApi.initiate({ repairOrderId: repair.id, method: 'vnpay_sandbox' })
    if (paymentUrl) window.location.assign(paymentUrl)
  }
  if (repair.status === 'awaiting_acceptance') {
    const due = repair.payment?.status === 'paid' ? 0 : repair.total
    const trip = repair.trip
    // Nothing to test or pay online yet: the device is still at the shop or on its way.
    if (trip && (trip.returnHome || !repair.testResult)) return <div className="space-y-4">
      <p><strong>{repair.testResult ? 'Máy đã sửa xong.' : 'Máy không sửa, chờ trả lại bạn.'}</strong> {trip.returnHome
        ? 'Cửa hàng gọi hẹn giờ rồi mang tới. Bạn kiểm tra máy rồi mới trả tiền, tiền mặt hoặc VNPAY.' : 'Mời bạn tới cửa hàng nhận máy.'}{due > 0 && ` Tổng ${money(due)}.`}</p>
      <div className="flex flex-wrap gap-3">
        {!trip.courier && <Button variant="outline" className="h-12 text-base" disabled={busy}
          onClick={() => run(() => repairApi.returnMode(repair.id, !trip.returnHome), 'Đã lưu cách nhận máy.')}>{trip.returnHome ? 'Tôi tới cửa hàng lấy' : 'Nhờ cửa hàng mang trả'}</Button>}
        {repair.testResult && <Button variant="outline" className="h-12 text-base" disabled={busy} onClick={() => setRework(true)}>Máy còn lỗi</Button>}</div>
    </div>
    return <div className="space-y-4">
      <p><strong>Máy đã sửa xong.</strong> {due ? `Kiểm tra máy rồi trả ${money(due)} tiền mặt, cửa hàng sẽ hoàn tất đơn và cấp bảo hành. Bạn không cần bấm gì.`
        : 'Kiểm tra và nhận máy, cửa hàng sẽ hoàn tất đơn và cấp bảo hành. Bạn không cần bấm gì.'}</p>
      <div className="flex flex-wrap gap-3">
        {due > 0 && <ConfirmAction tone="default" label="Trả online qua VNPAY" confirmLabel="Máy đã ổn, thanh toán" busy={busy}
          question="Chỉ thanh toán khi bạn đã kiểm tra máy và thấy ổn."
          onConfirm={() => void run(async () => { await repairApi.complete(repair.id, true); await payOnline() }, 'Đang mở VNPAY…')}/>}
        <Button variant="outline" className="h-12 text-base" disabled={busy}
          onClick={() => setRework(true)}>Chưa ổn, sửa lại</Button>
      </div>
    </div>
  }

  if (repair.status === 'awaiting_settlement' && repair.payment?.takenBy) return <p>Bạn đã trả {money(repair.payment.amount)} cho {repair.payment.takenBy}. Cửa hàng xác nhận xong thì đơn hoàn tất{repair.testResult ? ' và phiếu bảo hành (nếu có) được cấp' : ''}.</p>
  if (repair.status === 'awaiting_settlement') return <div className="flex flex-wrap items-center gap-3">
    <p className="flex-1 min-w-60">Trả {money(repair.payment?.amount ?? repair.total)} tiền mặt cho cửa hàng, hoặc thanh toán trực tuyến.</p>
    <Button className="h-12 text-base" disabled={busy} onClick={() => run(payOnline, 'Đang mở VNPAY…')}>Thanh toán VNPAY</Button>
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
