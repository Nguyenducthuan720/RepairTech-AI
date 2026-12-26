import { useEffect, useState } from 'react'
import { CalendarClock } from 'lucide-react'
import { ApiError, call, repairApi } from '@/lib/shop-api'
import { QuoteForm, type QuoteFormValue } from '@/components/repair/QuoteForm'
import { Button } from '@/components/ui/button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { AdminAlert, AdminPanel, EmptyState, SkeletonRows, StatusBadge } from '@/pages/admin/components/AdminPrimitives'

type Schedule = {
  scheduled: number
  inProgress: number
  appointments: {
    id: string
    providerId?: string
    startAt: string
    endAt: string
    providerName: string
    status: string
    repairOrderId?: string
    repairStatus?: string
    reworkNote?: string | null
  }[]
}

const dateFmt = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' })
const timeFmt = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', timeStyle: 'short' })

export function TechnicianWorkspace({
  refreshKey,
  onRefresh,
}: {
  refreshKey: number
  onRefresh: () => void
}) {
  const [data, setData] = useState<Schedule | null>(null)
  const [busyId, setBusyId] = useState('')
  const [notice, setNotice] = useState('')
  const [err, setErr] = useState('')
  const [form, setForm] = useState<{ id: string; mode: 'inspection' | 'change' | 'test' }>()
  const [testResult, setTestResult] = useState('')

  useEffect(() => {
    let active = true
    setErr('')
    call<Schedule>('technician/dashboard')
      .then(res => { if (active) setData(res) })
      .catch(e => { if (active) setErr(e instanceof ApiError ? e.message : 'Không tải được lịch kỹ thuật viên.') })
    return () => { active = false }
  }, [refreshKey])

  async function runStep(repairOrderId: string, work: () => Promise<unknown>) {
    setBusyId(repairOrderId)
    setNotice('')
    setErr('')
    try {
      await work()
      setForm(undefined)
      setTestResult('')
      setNotice(`Đã cập nhật bước xử lý cho đơn sửa #${repairOrderId.slice(0, 8).toUpperCase()}.`)
      onRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không thể chuyển trạng thái đơn sửa.')
    } finally {
      setBusyId('')
    }
  }

  const advance = (id: string, action: 'start-inspection' | 'testing') => runStep(id, () => call(`repair-orders/${id}/${action}`, 'POST'))
  const submitForm = (id: string, mode: 'inspection' | 'change', { note, quote }: QuoteFormValue) => runStep(id, () => mode === 'inspection'
    ? repairApi.inspect(id, note, quote)
    : repairApi.requestChange(id, note, quote!.items.map(({ description, unitPrice, quantity }) => ({ description, unitPrice, quantity }))))

  if (err && !data) return <AdminAlert kind="error" message={err} />
  if (!data) return <AdminPanel><SkeletonRows rows={4} /></AdminPanel>

  const summaryItems: [string, string | number][] = [
    ['Lịch hẹn chờ tiếp nhận', data.scheduled],
    ['Đang thực hiện', data.inProgress],
    ['Tổng ca phụ trách', data.appointments.length],
  ]

  return (
    <div className="flex flex-col gap-5">
      <AdminAlert kind="success" message={notice} />
      <AdminAlert kind="error" message={err} />

      <dl className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-outline-variant bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden">
        {summaryItems.map(([label, value]) => (
          <div key={label} className="px-5 py-4">
            <dt className="text-xs font-medium text-on-surface-variant">{label}</dt>
            <dd className="mt-1 text-2xl font-bold text-primary tabular-nums">
              {typeof value === 'number' ? value.toLocaleString('vi-VN') : value}
            </dd>
          </div>
        ))}
      </dl>

      <AdminPanel
        title="Lịch làm việc & thao tác đơn sửa chữa"
        toolbar={<span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary"><CalendarClock size={14} /> Cập nhật trực tiếp tiến độ</span>}
      >
        {data.appointments.length === 0 ? (
          <EmptyState title="Chưa có lịch hẹn nào" hint="Khi cửa hàng phân công đơn sửa chữa, lịch làm việc của bạn sẽ hiển thị tại đây." />
        ) : (
          <ul className="divide-y divide-outline-variant/60">
            {data.appointments.map(a => (
              <li key={a.id} className="flex flex-wrap gap-3 justify-between items-center px-5 py-4 text-sm">
                <div>
                  <p className="font-semibold tabular-nums">
                    {dateFmt.format(new Date(a.startAt))} · {timeFmt.format(new Date(a.startAt))} – {timeFmt.format(new Date(a.endAt))}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-on-surface-variant">
                    <span>{a.providerName}</span>
                    <span className="font-mono">#{(a.repairOrderId ?? a.id).slice(0, 8).toUpperCase()}</span>
                    <StatusBadge status={a.repairStatus ?? a.status} />
                  </div>
                  {a.reworkNote && <p className="mt-2 rounded-lg bg-tertiary-container p-3 text-on-tertiary-container">{a.reworkNote}</p>}
                </div>
                <div className="flex items-center gap-2">
                  {a.repairOrderId && a.repairStatus === 'scheduled' && dateFmt.format(new Date(a.startAt)) !== dateFmt.format(new Date()) && new Date(a.startAt) > new Date() ? (
                    <ConfirmAction tone="default" label="Nhận máy sớm" confirmLabel="Đã nhận máy" busy={busyId === a.repairOrderId}
                      question={`Lịch hẹn là ngày ${dateFmt.format(new Date(a.startAt))}. Chỉ tiếp tục khi khách đã giao máy; hệ thống sẽ báo cho khách.`}
                      onConfirm={() => void advance(a.repairOrderId!, 'start-inspection')} />
                  ) : a.repairOrderId && a.repairStatus === 'scheduled' && (
                    <Button size="sm" disabled={busyId === a.repairOrderId} onClick={() => advance(a.repairOrderId!, 'start-inspection')}>
                      Bắt đầu kiểm tra
                    </Button>
                  )}
                  {a.repairOrderId && a.repairStatus === 'inspecting' && (
                    <Button size="sm" onClick={() => setForm({ id: a.repairOrderId!, mode: 'inspection' })}>Ghi kết quả kiểm tra</Button>
                  )}
                  {a.repairOrderId && a.repairStatus === 'repairing' && (
                    <Button size="sm" variant="outline" onClick={() => setForm({ id: a.repairOrderId!, mode: 'change' })}>Báo phát sinh</Button>
                  )}
                  {a.repairOrderId && a.repairStatus === 'repairing' && (
                    <Button size="sm" variant="secondary" disabled={busyId === a.repairOrderId} onClick={() => advance(a.repairOrderId!, 'testing')}>
                      Chuyển kiểm thử
                    </Button>
                  )}
                  {a.repairOrderId && a.repairStatus === 'testing' && (
                    <Button size="sm" onClick={() => setForm({ id: a.repairOrderId!, mode: 'test' })}>
                      Ghi kết quả chạy thử
                    </Button>
                  )}
                </div>
                {form && form.id === a.repairOrderId && (form.mode === 'test'
                  ? <form className="w-full rounded-xl border border-outline-variant bg-surface-container-low p-4 grid gap-3"
                      onSubmit={e => { e.preventDefault(); void runStep(form.id, () => call(`repair-orders/${form.id}/ready-for-acceptance`, 'POST', { testResult: testResult.trim() })) }}>
                      <label className="grid gap-1 text-xs font-semibold">Kết quả chạy thử
                        <textarea required minLength={2} maxLength={2000} rows={3} value={testResult} onChange={e => setTestResult(e.target.value)}
                          placeholder="Ghi những gì đã thử và kết quả" className="rounded-lg border border-outline-variant bg-white px-3 py-2 text-sm font-normal"/></label>
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" onClick={() => setForm(undefined)}>Đóng</Button>
                        <Button type="submit" disabled={busyId === form.id}>Gửi khách nghiệm thu</Button>
                      </div>
                    </form>
                  : <QuoteForm key={form.id + form.mode} mode={form.mode} busy={busyId === form.id} onCancel={() => setForm(undefined)}
                      onSubmit={value => void submitForm(form.id, form.mode as 'inspection' | 'change', value)}/>)}
              </li>
            ))}
          </ul>
        )}
      </AdminPanel>
    </div>
  )
}
