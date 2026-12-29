import { useState } from 'react'
import { Phone } from 'lucide-react'
import { repairApi, type IntakeResult } from '@/lib/shop-api'
import type { RepairGroup, RepairRequestSummary } from '@/types/domain'
import { Button } from '@/components/ui/button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { Field } from '@/components/ui/Field'
import { formatDateTime, Panel } from '@/components/portal/Primitives'

const GROUP_LABELS: Record<RepairGroup, string> = {
  bought_elsewhere: 'Máy mua nơi khác', out_of_warranty: 'Mua tại cửa hàng, hết bảo hành', on_site_care: 'Bảo trì tận nơi',
}
type Act = (work: () => Promise<unknown>, done: string) => Promise<boolean>

/** A device handed over at the counter, and the slips waiting for a call back (BR-080). */
export function IntakePanel({ providerId, requests, busy, act }: {
  providerId: string; requests: RepairRequestSummary[]; busy: boolean; act: Act
}) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<IntakeResult>()
  const slips = requests.filter(r => r.awaitingCallback && r.status === 'requested')

  return <Panel title="Tiếp nhận tại quầy" subtitle="Cho khách mang máy tới mà chưa đặt lịch"
    toolbar={!open && <Button className="h-11" onClick={() => { setOpen(true); setResult(undefined) }}>Nhận máy mới</Button>}>
    {result && <p role="status" className="mx-5 my-4 rounded-xl bg-secondary-container p-4 text-on-secondary-container">
      {result.queued ? <>Quầy đang có {result.waiting} máy chờ kiểm tra. Đưa khách phiếu <strong>{result.ticket}</strong> và gọi lại khi tới lượt.</>
        : <>Đã nhận máy, phiếu <strong>{result.ticket}</strong>. Máy đã chuyển cho kỹ thuật viên kiểm tra.</>}</p>}
    {open && <form className="grid gap-4 p-5 sm:grid-cols-2" onSubmit={e => {
      e.preventDefault()
      const form = new FormData(e.currentTarget)
      const text = (name: string) => String(form.get(name) ?? '').trim()
      void act(async () => {
        setResult(await repairApi.intake(providerId, {
          fullName: text('fullName'), phone: text('phone').replace(/[^\d+]/g, ''), deviceDescription: text('device'), symptoms: text('symptoms'),
          condition: text('condition') || undefined, serialNumber: text('serial') || undefined, customerGroup: text('group') as RepairGroup,
        }))
      }, '').then(ok => { if (ok) setOpen(false) })
    }}>
      <Field label="Tên khách" name="fullName" required minLength={2} maxLength={100}/>
      <Field label="Số điện thoại" name="phone" type="tel" required maxLength={16} pattern="\s*(0|\+84)[0-9 .\-]{9,14}\s*" title="Số điện thoại bắt đầu bằng 0 hoặc +84"/>
      <Field label="Máy" name="device" required minLength={2} maxLength={200} placeholder="Dell Inspiron 15 3511"/>
      <Field label="Số sê-ri hoặc IMEI" name="serial" maxLength={40} pattern="\s*[A-Za-z0-9][A-Za-z0-9 \-]{3,38}[A-Za-z0-9]\s*" title="5 đến 40 chữ, số"/>
      <label className="shop-label">Trường hợp<select name="group" className="shop-input">
        {Object.entries(GROUP_LABELS).filter(([id]) => id !== 'on_site_care').map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <Field label="Tình trạng lúc nhận" name="condition" maxLength={1000} placeholder="Xước nắp máy, kèm sạc"/>
      <label className="shop-label sm:col-span-2">Khách báo lỗi gì<textarea name="symptoms" required minLength={3} maxLength={2000} rows={2} className="shop-input"/></label>
      <div className="flex flex-wrap gap-3 sm:col-span-2"><Button className="h-12" disabled={busy}>Nhận máy</Button>
        <Button type="button" variant="ghost" className="h-12" onClick={() => setOpen(false)}>Đóng</Button></div>
    </form>}
    {slips.length > 0 && <div className="border-t border-outline-variant/60">
      <h3 className="px-5 pt-4 font-semibold">Cần gọi lại ({slips.length})</h3>
      <ul className="divide-y divide-outline-variant/60">{slips.map(r => <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="min-w-0 flex-1 basis-60"><strong>{r.contact?.name}</strong>, {r.deviceDescription}
          <p className="mt-0.5 text-sm text-on-surface-variant">PT-{r.id.slice(0, 8).toUpperCase()} · {r.symptoms} · {formatDateTime(r.createdAt)}</p>
          {r.contact?.phone && <a className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary underline" href={'tel:' + r.contact.phone}><Phone size={15} aria-hidden="true"/>{r.contact.phone}</a>}</div>
        <div className="flex flex-wrap gap-2">
          <Button className="h-11" disabled={busy} onClick={() => void act(() => repairApi.receiveSlip(providerId, r.id), 'Đã nhận máy và chuyển kỹ thuật viên.')}>Khách đã giao máy</Button>
          <ConfirmAction label="Khách không sửa" confirmLabel="Đóng phiếu" busy={busy} question="Đóng phiếu này? Khách muốn sửa sau thì tiếp nhận lại từ đầu."
            onConfirm={() => void act(() => repairApi.closeSlip(providerId, r.id), 'Đã đóng phiếu.')}/></div>
      </li>)}</ul></div>}
    {!open && !result && !slips.length && <p className="px-5 py-4 text-on-surface-variant">Chưa có phiếu nào cần gọi lại.</p>}
  </Panel>
}

/** What a counter customer said in person. Web customers decide in their own account (BR-081). */
export function CounterDecisions({ orderId, status, busy, act }: { orderId: string; status: string; busy: boolean; act: Act }) {
  const [rework, setRework] = useState(false)
  const send = (action: string, done: string, reason?: string) => act(() => repairApi.counterDecision(orderId, action, reason), done)
  const button = (action: string, label: string, done: string, first = false) =>
    <Button key={action} className="h-11" variant={first ? 'default' : 'outline'} disabled={busy} onClick={() => void send(action, done)}>{label}</Button>
  if (status === 'awaiting_approval') return <div className="flex flex-wrap gap-2">
    {button('approve', 'Khách đồng ý sửa', 'Đã ghi nhận khách đồng ý. Kỹ thuật viên bắt đầu sửa.', true)}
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
  return <div className="flex flex-wrap gap-2">
    {button('accept', 'Khách đã kiểm tra, nhận máy', 'Đã ghi nhận nghiệm thu.', true)}
    <Button className="h-11" variant="outline" onClick={() => setRework(true)}>Máy còn lỗi</Button></div>
}
