import { useState } from 'react'
import { Phone } from 'lucide-react'
import { call, repairApi } from '@/lib/shop-api'
import { useAction } from '@/hooks/useAction'
import { QuoteForm, type QuoteFormValue } from '@/components/repair/QuoteForm'
import { Button } from '@/components/ui/button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { Field, Message } from '@/components/ui/Field'
import { EmptyState, formatDate, Panel, SectionHeader, StatusBadge } from '@/components/portal/Primitives'
import type { Job, Schedule } from '@/pages/staff/types'

const TIME = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', timeStyle: 'short' })
const time = (iso: string) => TIME.format(new Date(iso))
const isToday = (iso: string) => formatDate(iso) === formatDate(new Date().toISOString())
const isLaterDay = (iso: string) => new Date(iso) > new Date() && !isToday(iso)

const WORKING = ['inspecting', 'repairing', 'testing']
const isBooked = (j: Job) => (j.repairStatus ?? j.status) === 'scheduled'
/** Work this technician can move forward now, which is what the menu counts. */
export const needsTechnician = (j: Job) => WORKING.includes(j.repairStatus ?? '') || isBooked(j) && !isLaterDay(j.startAt)

type FormMode = 'receive' | 'inspection' | 'change' | 'test'

export function JobsSection({ schedule, onChanged }: { schedule: Schedule; onChanged: () => void }) {
  const jobs = schedule.appointments
  const { busy, error, notice, run } = useAction()
  const step = async (work: () => Promise<unknown>, done: string) => {
    const ok = await run(work, done)
    if (ok) onChanged()
    return ok
  }
  const groups: { title: string; hint: string; jobs: Job[] }[] = [
    { title: 'Đang làm', hint: 'Máy đang ở trên bàn sửa', jobs: jobs.filter(j => WORKING.includes(j.repairStatus ?? '')) },
    { title: 'Hẹn hôm nay', hint: 'Gồm cả lịch đã qua mà chưa nhận máy', jobs: jobs.filter(j => isBooked(j) && !isLaterDay(j.startAt)) },
    { title: 'Đang chờ khách', hint: 'Khách cần duyệt giá hoặc nghiệm thu, bạn chưa phải làm gì',
      jobs: jobs.filter(j => !isBooked(j) && !WORKING.includes(j.repairStatus ?? '')) },
    { title: 'Sắp tới', hint: 'Lịch từ ngày mai', jobs: jobs.filter(j => isBooked(j) && isLaterDay(j.startAt)) },
  ]
  return <div className="grid gap-6">
    <SectionHeader title="Ca được giao" description={jobs.length ? `${jobs.filter(needsTechnician).length} ca cần làm, ${jobs.length} ca đang mở.` : 'Bạn chưa có ca nào.'} />
    <Message error={error} notice={notice} />
    {!jobs.length && <Panel><EmptyState title="Chưa có lịch hẹn nào" hint="Khi khách đặt lịch với bạn, ca làm việc sẽ hiện ở đây." /></Panel>}
    {groups.filter(g => g.jobs.length).map(g => <Panel key={g.title} title={`${g.title} (${g.jobs.length})`} subtitle={g.hint}>
      <ul className="divide-y divide-outline-variant/60">{g.jobs.map(j => <JobRow key={j.id} job={j} busy={busy} step={step} />)}</ul>
    </Panel>)}
  </div>
}

function JobRow({ job, busy, step }: { job: Job; busy: boolean; step: (work: () => Promise<unknown>, done: string) => Promise<boolean> }) {
  const [form, setForm] = useState<FormMode>()
  const id = job.repairOrderId
  const status = job.repairStatus ?? job.status
  const send = (work: () => Promise<unknown>, done: string) => void step(work, done).then(ok => { if (ok) setForm(undefined) })
  const receive = () => setForm('receive')
  const submit = ({ note, quote }: QuoteFormValue) => form === 'inspection'
    ? send(() => repairApi.inspect(id!, note, quote), 'Đã ghi kết quả kiểm tra và gửi khách duyệt.')
    : send(() => repairApi.requestChange(id!, note, quote!.items.map(({ description, unitPrice, quantity }) => ({ description, unitPrice, quantity }))),
      'Đã gửi phần phát sinh cho khách duyệt.')

  return <li className="px-5 py-5 grid gap-4">
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <JobSummary job={job} />
      {id && !form && <div className="flex flex-wrap gap-2">
        {status === 'scheduled' && (isLaterDay(job.startAt)
          ? <ConfirmAction tone="default" label="Nhận máy sớm" confirmLabel="Đã nhận máy" busy={busy}
            question={`Lịch hẹn là ngày ${formatDate(job.startAt)}. Chỉ tiếp tục khi khách đã giao máy; hệ thống sẽ báo cho khách.`} onConfirm={receive} />
          : <Button className="h-11" disabled={busy} onClick={receive}>Đã nhận máy, bắt đầu kiểm tra</Button>)}
        {status === 'inspecting' && <Button className="h-11" onClick={() => setForm('inspection')}>Ghi kết quả kiểm tra</Button>}
        {status === 'repairing' && <>
          <Button className="h-11" disabled={busy} onClick={() => send(() => call(`repair-orders/${id}/testing`, 'POST'), 'Đã chuyển sang chạy thử.')}>Sửa xong, chạy thử</Button>
          <Button className="h-11" variant="outline" onClick={() => setForm('change')}>Báo phát sinh</Button>
        </>}
        {status === 'testing' && <Button className="h-11" onClick={() => setForm('test')}>Ghi kết quả chạy thử</Button>}
      </div>}
    </div>
    {form === 'receive' && <form className="grid gap-4 rounded-xl bg-surface-container-low p-4 sm:grid-cols-2" onSubmit={e => {
      e.preventDefault()
      const data = new FormData(e.currentTarget)
      const text = (name: string) => String(data.get(name) ?? '').trim() || undefined
      send(() => repairApi.receiveDevice(id!, { condition: text('condition'), serialNumber: text('serial') }), 'Đã nhận máy và báo cho khách.')
    }}>
      <Field label="Tình trạng lúc nhận" name="condition" maxLength={1000} placeholder="Xước nắp máy, kèm sạc"/>
      <Field label="Số sê-ri hoặc IMEI" name="serial" defaultValue={job.serialNumber ?? ''} maxLength={40} pattern="\s*[A-Za-z0-9][A-Za-z0-9 \-]{3,38}[A-Za-z0-9]\s*" title="5 đến 40 chữ, số"/>
      <div className="flex flex-wrap gap-3 sm:col-span-2"><Button className="h-12" disabled={busy}>Nhận máy</Button>
        <Button type="button" variant="ghost" className="h-12" onClick={() => setForm(undefined)}>Đóng</Button></div>
    </form>}
    {form === 'test' && <form className="grid gap-3 rounded-xl bg-surface-container-low p-4" onSubmit={e => {
      e.preventDefault()
      const testResult = String(new FormData(e.currentTarget).get('testResult')).trim()
      send(() => call(`repair-orders/${id}/ready-for-acceptance`, 'POST', { testResult }), 'Đã mời khách nghiệm thu.')
    }}>
      <label className="shop-label">Kết quả chạy thử
        <textarea name="testResult" required minLength={2} maxLength={2000} rows={3} className="shop-input" placeholder="Ghi những gì đã thử và kết quả" /></label>
      <div className="flex flex-wrap gap-3"><Button className="h-12" disabled={busy}>Gửi khách nghiệm thu</Button>
        <Button type="button" variant="ghost" className="h-12" onClick={() => setForm(undefined)}>Đóng</Button></div>
    </form>}
    {(form === 'inspection' || form === 'change') && <QuoteForm mode={form} busy={busy} onCancel={() => setForm(undefined)} onSubmit={submit} />}
  </li>
}

/** What the technician needs before touching the device: when, what, why and whose (BR-074). */
function JobSummary({ job }: { job: Job }) {
  return <div className="min-w-0 flex-1 basis-72 grid gap-2">
    <p className="text-sm font-medium tabular-nums text-on-surface-variant">
      {isToday(job.startAt) ? 'Hôm nay' : formatDate(job.startAt)}, {time(job.startAt)} đến {time(job.endAt)} · {job.providerName}</p>
    <p className="flex flex-wrap items-center gap-2"><strong className="text-lg">{job.device ?? 'Đơn sửa'}</strong><StatusBadge status={job.repairStatus ?? job.status} /></p>
    {job.symptoms && <p><span className="font-semibold">Khách báo:</span> {job.symptoms}</p>}
    {job.visitAddress && <p><span className="font-semibold">Sửa tận nơi:</span> {job.visitAddress}</p>}
    {job.intakeNote && <p><span className="font-semibold">Lúc nhận máy:</span> {job.intakeNote}</p>}
    {job.work.length > 0 && <p><span className="font-semibold">Việc cần làm:</span> {job.work.map(w => w.description + (w.quantity > 1 ? ` (x${w.quantity})` : '')).join(', ')}</p>}
    {job.inspectionResult && <p><span className="font-semibold">Kết quả kiểm tra:</span> {job.inspectionResult}</p>}
    {job.reworkNote && <p className="rounded-lg bg-tertiary-container p-3 text-on-tertiary-container">{job.reworkNote}</p>}
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-on-surface-variant">
      {job.customer && <span>{job.customer.name}</span>}
      {job.customer?.phone && <a className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-primary underline" href={'tel:' + job.customer.phone}>
        <Phone size={15} aria-hidden="true" />{job.customer.phone}</a>}
      {job.serialNumber && <span>S/N {job.serialNumber}</span>}
      <span>Mã #{(job.repairOrderId ?? job.id).slice(0, 8).toUpperCase()}</span>
    </p>
  </div>
}

export function JobHistory({ jobs }: { jobs: Job[] }) {
  return <div className="grid gap-6">
    <SectionHeader title="Đã làm xong" description="30 ca gần nhất, để xem lại khi khách hỏi hoặc quay lại bảo hành." />
    <Panel>
      {!jobs.length ? <EmptyState title="Chưa có ca nào hoàn thành" hint="Ca đã được khách nghiệm thu sẽ hiện ở đây." />
        : <ul className="divide-y divide-outline-variant/60">{jobs.map(j => <li key={j.id} className="px-5 py-5 grid gap-2">
          <JobSummary job={j} />
          {j.testResult && <p><span className="font-semibold">Kết quả chạy thử:</span> {j.testResult}</p>}
        </li>)}</ul>}
    </Panel>
  </div>
}
