import { useState, type FormEvent } from 'react'
import { Phone } from 'lucide-react'
import { repairApi, type Handover } from '@/lib/shop-api'
import type { IntakeMatch, RepairGroup, RepairRequestSummary } from '@/types/domain'
import { ReceiptButton } from '@/components/repair/DeviceReceipt'
import { HandoverFields, readHandover } from '@/components/repair/HandoverFields'
import { Button } from '@/components/ui/button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { Field } from '@/components/ui/Field'
import { formatDateTime, Panel } from '@/components/portal/Primitives'

const GROUP_LABELS: Record<RepairGroup, string> = {
  bought_elsewhere: 'Máy mua nơi khác', out_of_warranty: 'Mua tại cửa hàng, hết bảo hành', on_site_care: 'Bảo trì tận nơi',
}
type Act = (work: () => Promise<unknown>, done: string) => Promise<boolean>

type Outcome = { text: string; orderId: string | null }

/** Every customer at the counter starts with one search, so a device booked on the web is never taken twice (BR-087). */
export function IntakePanel({ providerId, requests, busy, act }: {
  providerId: string; requests: RepairRequestSummary[]; busy: boolean; act: Act
}) {
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<IntakeMatch[]>()
  const [form, setForm] = useState<string>()
  const [outcome, setOutcome] = useState<Outcome>()
  const slips = requests.filter(r => r.awaitingCallback && r.status === 'requested')
  const typedPhone = /^[\d\s+().-]{9,}$/.test(query.trim()) ? query.trim() : ''
  const reset = () => { setQuery(''); setMatches(undefined); setForm(undefined) }
  const search = (e: FormEvent) => {
    e.preventDefault()
    setOutcome(undefined)
    setForm(undefined)
    void act(async () => setMatches(await repairApi.findIntake(providerId, query.trim())), '')
  }
  const take = (match: IntakeMatch, handover: Handover) => void act(async () => {
    const orderId = match.next === 'receive' ? match.repairOrderId! : (await repairApi.receiveSlip(providerId, match.requestId, handover)).repairOrderId
    if (match.next === 'receive') await repairApi.receiveBooked(providerId, orderId, handover)
    setOutcome({ orderId, text: `Đã nhận ${match.device} của ${match.name}. Máy đã chuyển cho kỹ thuật viên.` })
    reset()
  }, '')

  return <Panel title="Tiếp nhận tại quầy" subtitle="Khách nào cũng tìm trước, để không tạo hai đơn cho một máy">
    <form className="flex flex-wrap items-end gap-3 p-5" onSubmit={search}>
      <Field label="Số điện thoại hoặc mã hẹn" name="query" value={query} required minLength={4} maxLength={40} autoComplete="off"
        placeholder="0901234567 hoặc #1A2B3C4D" className="min-w-0 flex-1 basis-60" onChange={e => { setQuery(e.target.value); setMatches(undefined); setForm(undefined) }}/>
      <Button className="h-12" disabled={busy}>Tìm khách</Button>
    </form>
    {outcome && <div role="status" className="mx-5 mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-secondary-container p-4 text-on-secondary-container">
      <p className="min-w-0 flex-1 basis-60">{outcome.text}</p>{outcome.orderId && <ReceiptButton orderId={outcome.orderId} label="In phiếu nhận máy"/>}</div>}
    {matches && form !== 'new' && <div className="border-t border-outline-variant/60">
      {matches.length > 0 && <ul className="divide-y divide-outline-variant/60">{matches.map(m => <li key={m.requestId} className="grid gap-4 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60"><strong>{m.name}</strong>, {m.device}
            <p className="mt-0.5">{m.symptoms}</p>
            <p className="mt-0.5 text-sm text-on-surface-variant">{m.startAt && m.next === 'receive' ? 'Hẹn ' + formatDateTime(m.startAt)
              : m.next === 'convert' ? 'Đã gửi yêu cầu, chưa hẹn giờ' : 'Máy đang ở cửa hàng'}{m.phone && ' · ' + m.phone}</p></div>
          {m.pickup && m.next === 'receive' && <p className="w-full text-sm">Lịch này cửa hàng tới lấy máy. Khách tự mang tới thì nhận ở đây, không tính phí đi lại.</p>}
          {m.onSite && m.next !== 'in_shop' ? <p className="text-sm">Sửa tận nơi, kỹ thuật viên nhận máy</p>
            : m.next === 'in_shop' ? <ReceiptButton orderId={m.repairOrderId!}/>
            : form !== m.requestId && <Button className="h-11" onClick={() => setForm(m.requestId)}>Nhận máy</Button>}
        </div>
        {form === m.requestId && <form className="grid gap-4 rounded-xl bg-surface-container-low p-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); take(m, readHandover(e.currentTarget)) }}>
          <HandoverFields serial={m.serialNumber}/>
          <div className="flex flex-wrap gap-3 sm:col-span-2"><Button className="h-12" disabled={busy}>Xác nhận nhận máy</Button>
            <Button type="button" variant="ghost" className="h-12" onClick={() => setForm(undefined)}>Đóng</Button></div></form>}
      </li>)}</ul>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-outline-variant/60 px-5 py-4 first:border-t-0">
        <p>{matches.length ? 'Khách đưa máy khác với các máy trên?' : 'Khách chưa đặt lịch ở cửa hàng này.'}</p>
        <Button variant={matches.length ? 'outline' : 'default'} className="h-11" onClick={() => setForm('new')}>{matches.length ? 'Tạo phiếu cho máy khác' : 'Tạo phiếu mới'}</Button></div>
    </div>}
    {form === 'new' && <form className="grid gap-4 border-t border-outline-variant/60 p-5 sm:grid-cols-2" onSubmit={e => {
      e.preventDefault()
      const data = new FormData(e.currentTarget)
      const text = (name: string) => String(data.get(name) ?? '').trim()
      const body = {
        fullName: text('fullName'), phone: text('phone').replace(/[^\d+]/g, ''), deviceDescription: text('device'), symptoms: text('symptoms'),
        ...readHandover(e.currentTarget), customerGroup: text('group') as RepairGroup, anotherDevice: Boolean(matches?.length) || undefined,
      }
      void act(async () => {
        const done = await repairApi.intake(providerId, body)
        setOutcome({ orderId: done.repairOrderId, text: done.queued
          ? `Quầy đang có ${done.waiting} máy chờ kiểm tra. Đưa khách phiếu ${done.ticket} và gọi lại khi tới lượt.`
          : `Đã nhận máy, phiếu ${done.ticket}. Máy đã chuyển cho kỹ thuật viên kiểm tra.` })
        reset()
      }, '')
    }}>
      <Field label="Tên khách" name="fullName" required minLength={2} maxLength={100} defaultValue={matches?.[0]?.name}/>
      <Field label="Số điện thoại" name="phone" type="tel" required maxLength={16} pattern="\s*(0|\+84)[0-9 .\-]{9,14}\s*" title="Số điện thoại bắt đầu bằng 0 hoặc +84"
        defaultValue={typedPhone || (matches?.[0]?.phone ?? '')}/>
      <Field label="Máy" name="device" required minLength={2} maxLength={200} placeholder="Dell Inspiron 15 3511"/>
      <label className="shop-label">Trường hợp<select name="group" className="shop-input">
        {Object.entries(GROUP_LABELS).filter(([id]) => id !== 'on_site_care').map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <HandoverFields/>
      <label className="shop-label sm:col-span-2">Khách báo lỗi gì<textarea name="symptoms" required minLength={3} maxLength={2000} rows={2} className="shop-input"/></label>
      <div className="flex flex-wrap gap-3 sm:col-span-2"><Button className="h-12" disabled={busy}>Nhận máy</Button>
        <Button type="button" variant="ghost" className="h-12" onClick={() => setForm(undefined)}>Đóng</Button></div>
    </form>}
    {slips.length > 0 && <div className="border-t border-outline-variant/60">
      <h3 className="px-5 pt-4 font-semibold">Cần gọi lại ({slips.length})</h3>
      <ul className="divide-y divide-outline-variant/60">{slips.map(r => <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="min-w-0 flex-1 basis-60"><strong>{r.contact?.name}</strong>, {r.deviceDescription}
          <p className="mt-0.5 text-sm text-on-surface-variant">PT-{r.id.slice(0, 8).toUpperCase()} · {r.symptoms} · {formatDateTime(r.createdAt)}</p>
          {r.contact?.phone && <a className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary underline" href={'tel:' + r.contact.phone}><Phone size={15} aria-hidden="true"/>{r.contact.phone}</a>}</div>
        <div className="flex flex-wrap gap-2">
          <Button className="h-11" disabled={busy} onClick={() => void act(async () => {
            const { repairOrderId } = await repairApi.receiveSlip(providerId, r.id)
            setOutcome({ orderId: repairOrderId, text: `Đã nhận ${r.deviceDescription}. Máy đã chuyển cho kỹ thuật viên.` })
          }, '')}>Khách đã giao máy</Button>
          <ConfirmAction label="Khách không sửa" confirmLabel="Đóng phiếu" busy={busy} question="Đóng phiếu này? Khách muốn sửa sau thì tiếp nhận lại từ đầu."
            onConfirm={() => void act(() => repairApi.closeSlip(providerId, r.id), 'Đã đóng phiếu.')}/></div>
      </li>)}</ul></div>}
  </Panel>
}

/** What a counter customer said in person. Web customers decide in their own account (BR-081). */
export function CounterDecisions({ orderId, status, busy, act, byPhone = false }: {
  orderId: string; status: string; busy: boolean; act: Act; byPhone?: boolean
}) {
  const [rework, setRework] = useState(false)
  const send = (action: string, done: string, reason?: string) => act(() => repairApi.counterDecision(orderId, action, reason), done)
  // What a customer says on the phone cannot be seen by anyone else, so it is asked twice.
  const button = (action: string, label: string, done: string, first = false) => byPhone
    ? <ConfirmAction key={action} tone="default" label={label + ' qua điện thoại'} confirmLabel="Đúng, ghi nhận" busy={busy}
      question="Bạn đã gọi và nghe chính khách trả lời như vậy? Khách sẽ được báo và có thể khiếu nại nếu ghi sai." onConfirm={() => void send(action, done)}/>
    : <Button key={action} className="h-11" variant={first ? 'default' : 'outline'} disabled={busy} onClick={() => void send(action, done)}>{label}</Button>
  if (status === 'awaiting_approval') return <div className="flex flex-wrap gap-2">
    {button('approve', byPhone ? 'Khách đồng ý' : 'Khách đồng ý sửa', 'Đã ghi nhận khách đồng ý. Kỹ thuật viên bắt đầu sửa.', true)}
    <ConfirmAction label="Khách không sửa" confirmLabel="Trả máy" busy={busy} question="Trả máy cho khách và không thu phí kiểm tra?"
      onConfirm={() => void send('decline', 'Đã đóng đơn, không thu phí kiểm tra.')}/></div>
  if (status === 'awaiting_additional_approval') return <div className="flex flex-wrap gap-2">
    {button('approve_change', 'Khách duyệt phát sinh', 'Đã ghi nhận khách duyệt phần phát sinh.', true)}
    {button('decline_change', 'Sửa theo giá cũ', 'Đã ghi nhận khách không duyệt phát sinh.')}
    <ConfirmAction label="Khách dừng sửa" confirmLabel="Dừng sửa" busy={busy} question="Dừng sửa và chỉ thu phần khách đã duyệt?"
      onConfirm={() => void send('stop', 'Đã dừng sửa.')}/></div>
  if (status !== 'awaiting_acceptance') return null
  if (rework) return <form className="flex w-full flex-wrap items-end gap-3" onSubmit={e => {
    e.preventDefault()
    void send('rework', 'Đã chuyển lại cho kỹ thuật viên.', String(new FormData(e.currentTarget).get('reason')).trim()).then(ok => { if (ok) setRework(false) })
  }}><Field label="Máy còn lỗi gì" name="reason" required minLength={5} maxLength={500} className="min-w-0 flex-1 basis-60"/>
    <Button className="h-12" disabled={busy}>Sửa lại</Button><Button type="button" variant="ghost" className="h-12" onClick={() => setRework(false)}>Đóng</Button></form>
  return <Button className="h-11" variant="outline" onClick={() => setRework(true)}>Máy còn lỗi</Button>
}
