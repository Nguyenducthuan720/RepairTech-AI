import { useState } from 'react'
import { faultText } from '@/lib/repair-flow'
import { money, repairApi } from '@/lib/shop-api'
import type { RepairOrderSummary, RepairRequestSummary } from '@/types/domain'
import { useAction } from '@/hooks/useAction'
import { ReceiptButton } from '@/components/repair/DeviceReceipt'
import { QuoteForm } from '@/components/repair/QuoteForm'
import { Button } from '@/components/ui/button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { Message } from '@/components/ui/Field'
import { EmptyState, FilterChips, formatDateTime, Panel, StatusBadge } from '@/components/portal/Primitives'
import { repairCashDue } from '@/pages/staff/useStaffData'
import { CounterDecisions, IntakePanel } from '@/pages/staff/sections/IntakePanel'

const PAGE = 10
const FINISHED = ['completed', 'cancelled']
const quotable = (r: RepairRequestSummary) => ['requested', 'quoted'].includes(r.status)
/** The API waits as long before a visit can be closed (BR-088). */
const isLate = (r: RepairOrderSummary) => r.status === 'scheduled' && !!r.startAt && Date.now() - new Date(r.startAt).getTime() >= 30 * 60_000
const code = (id: string) => '#' + id.slice(0, 8).toUpperCase()

export function RepairsSection({ providerId, requests, repairs, manager, onChanged }: {
  providerId: string; requests: RepairRequestSummary[]; repairs: RepairOrderSummary[]; manager: boolean; onChanged: () => void
}) {
  const { busy, error, notice, run } = useAction()
  const act = async (work: () => Promise<unknown>, done: string) => {
    const ok = await run(work, done)
    if (ok) onChanged()
    return ok
  }
  return <div className="grid gap-5">
    <Message error={error} notice={notice} />
    <IntakePanel {...{ providerId, requests, busy, act }} />
    <Requests {...{ providerId, requests, manager, busy, act }} />
    <Visits {...{ requests, repairs, manager, busy, act }} />
  </div>
}

const officialTotal = (r?: RepairRequestSummary) => r?.quotations.find(q => q.kind === 'official' && q.status === 'sent')?.total
type Act = (work: () => Promise<unknown>, done: string) => Promise<boolean>

function Requests({ providerId, requests, manager, busy, act }: {
  providerId: string; requests: RepairRequestSummary[]; manager: boolean; busy: boolean; act: Act
}) {
  const [filter, setFilter] = useState<'open' | 'all'>('open')
  const [limit, setLimit] = useState(PAGE)
  const [quoting, setQuoting] = useState('')
  const answerOf = (r: RepairRequestSummary) => r.recipients.find(p => p.providerId === providerId)?.status ?? ''
  // Counter customers have their own panel above.
  const booked = requests.filter(r => r.origin === 'web')
  const open = booked.filter(r => quotable(r) && answerOf(r) !== 'declined')
  const shown = filter === 'open' ? open : booked

  return <Panel title="Yêu cầu sửa của khách" subtitle={manager ? undefined : 'Quản lý là người gửi báo giá cho khách'}
    toolbar={<FilterChips value={filter} onChange={f => { setFilter(f); setLimit(PAGE) }} options={[
      { value: 'open', label: 'Đang chờ', count: open.length }, { value: 'all', label: 'Tất cả', count: booked.length }]} />}>
    {!shown.length ? <EmptyState title="Không có yêu cầu trong mục này" hint="Yêu cầu khách gửi tới cửa hàng sẽ hiện ở đây." />
      : <ul className="divide-y divide-outline-variant/60">{shown.slice(0, limit).map(r => {
        const answer = answerOf(r)
        const taken = r.quotations.some(q => q.status === 'accepted' && new Date(q.expiresAt) > new Date())
        return <li key={r.id} className="px-5 py-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <p className="flex flex-wrap items-center gap-2"><strong>{r.deviceDescription}</strong>
              {answer === 'declined' ? <StatusBadge status="rejected" label="Đã từ chối" /> : <StatusBadge status={r.status} />}</p>
            <p className="mt-1">{faultText(r.symptoms)}</p>
            <p className="mt-1 text-sm text-on-surface-variant">{r.city} · {formatDateTime(r.createdAt)}</p>
            {r.serviceMode === 'on_site' && <p className="mt-1 text-sm"><strong>Sửa tận nơi</strong>{r.distanceKm !== null && `, cách khoảng ${r.distanceKm.toLocaleString('vi-VN')} km`}{r.visitAddress && `, ${r.visitAddress}`}</p>}
            {r.needsConsult && <p className="mt-2 rounded-lg bg-tertiary-container p-3 text-sm text-on-tertiary-container">Ngoài phạm vi 20 km hoặc chưa đo được khoảng cách. Gọi khách để tư vấn phương án
              {r.contact?.phone && <>: <a className="font-semibold underline" href={'tel:' + r.contact.phone}>{r.contact.phone}</a> ({r.contact.name})</>}.</p>}
          </div>
          {manager && quoting !== r.id && quotable(r) && answer !== 'declined' && !taken && <div className="flex flex-wrap gap-2">
            <Button className="h-11" onClick={() => setQuoting(r.id)}>{r.quotations.length ? 'Gửi báo giá mới' : 'Báo giá'}</Button>
            {['sent', 'received'].includes(answer) && <ConfirmAction label="Từ chối" confirmLabel="Từ chối yêu cầu" busy={busy}
              question="Khách sẽ được báo là cửa hàng không nhận máy này. Sau đó không báo giá lại được."
              onConfirm={() => void act(() => repairApi.declineRequest(r.id, providerId), 'Đã từ chối yêu cầu.')} />}
          </div>}
          {quoting === r.id && <QuoteForm mode="quote" busy={busy} onCancel={() => setQuoting('')}
            onSubmit={({ quote }) => void act(() => repairApi.sendQuote(r.id, providerId, quote!), 'Đã gửi báo giá cho khách.').then(ok => { if (ok) setQuoting('') })} />}
        </li>
      })}</ul>}
    {shown.length > limit && <div className="p-4 text-center"><Button variant="outline" className="h-11" onClick={() => setLimit(n => n + PAGE)}>Xem thêm</Button></div>}
  </Panel>
}

function Visits({ requests, repairs, manager, busy, act }: {
  requests: RepairRequestSummary[]; repairs: RepairOrderSummary[]; manager: boolean; busy: boolean; act: Act
}) {
  const [filter, setFilter] = useState<'open' | 'all'>('open')
  const [limit, setLimit] = useState(PAGE)
  const source = new Map(requests.map(r => [r.id, r]))
  const open = repairs.filter(r => !FINISHED.includes(r.status))
  const shown = filter === 'open' ? open : repairs
  return <Panel title="Máy đã hẹn và đang sửa" subtitle="Khách tới thì tìm và nhận máy ở khung Tiếp nhận tại quầy"
    toolbar={<FilterChips value={filter} onChange={f => { setFilter(f); setLimit(PAGE) }} options={[
      { value: 'open', label: 'Đang làm', count: open.length }, { value: 'all', label: 'Tất cả', count: repairs.length }]} />}>
    {!shown.length ? <EmptyState title="Không có máy trong mục này" hint="Lịch khách đã đặt sẽ hiện ở đây." />
      : <ul className="divide-y divide-outline-variant/60">{shown.slice(0, limit).map(r => <li key={r.id} className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2"><strong>{source.get(r.requestId)?.deviceDescription ?? 'Đơn sửa ' + code(r.id)}</strong><StatusBadge status={r.status} label={r.missedAt ? 'Khách không tới' : undefined} /></p>
          <p className="mt-1 text-sm text-on-surface-variant">{code(r.id)}{r.startAt && ' · Hẹn ' + formatDateTime(r.startAt)}{r.total > 0 && ' · ' + money(r.total)}</p>
          {source.get(r.requestId)?.origin === 'counter' && <p className="mt-1 text-sm">Nhận tại quầy: {source.get(r.requestId)?.contact?.name} · {source.get(r.requestId)?.contact?.phone}
            {r.status === 'awaiting_approval' && officialTotal(source.get(r.requestId)) !== undefined && <> · Báo giá <strong>{money(officialTotal(source.get(r.requestId))!)}</strong></>}</p>}
        </div>
        {source.get(r.requestId)?.origin === 'counter' && <CounterDecisions orderId={r.id} status={r.status} busy={busy} act={act}/>}
        {isLate(r) && source.get(r.requestId)?.serviceMode === 'at_store' && <ConfirmAction label="Khách không tới" confirmLabel="Đóng lịch" busy={busy}
          question="Đóng lịch này? Khách được báo và có thể chọn giờ khác, không mất phí."
          onConfirm={() => void act(() => repairApi.reportMissed(r.id), 'Đã đóng lịch và báo cho khách.')}/>}
        {!['scheduled', 'cancelled'].includes(r.status) && <ReceiptButton orderId={r.id}/>}
        {repairCashDue(r) && (manager ? <Button className="h-11" disabled={busy}
          onClick={() => void act(() => repairApi.confirmCash(r.payment!.id), 'Đã ghi nhận thu tiền và hoàn tất đơn.')}>Đã thu {money(r.payment!.amount)} tiền mặt</Button>
          : <p className="text-sm text-on-surface-variant">Quản lý sẽ ghi nhận tiền mặt</p>)}
      </li>)}</ul>}
    {shown.length > limit && <div className="p-4 text-center"><Button variant="outline" className="h-11" onClick={() => setLimit(n => n + PAGE)}>Xem thêm</Button></div>}
  </Panel>
}
