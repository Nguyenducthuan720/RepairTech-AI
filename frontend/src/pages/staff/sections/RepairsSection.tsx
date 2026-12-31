import { useState } from 'react'
import { money, repairApi } from '@/lib/shop-api'
import type { RepairOrderSummary, RepairRequestSummary } from '@/types/domain'
import { useAction } from '@/hooks/useAction'
import { ReceiptButton } from '@/components/repair/DeviceReceipt'
import { Button } from '@/components/ui/button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { Message } from '@/components/ui/Field'
import { EmptyState, FilterChips, formatDate, formatDateTime, Panel, StatusBadge } from '@/components/portal/Primitives'
import { repairCashDue } from '@/pages/staff/useStaffData'
import { windowOf } from '@/lib/visit-hours'
import { faultText } from '@/lib/repair-flow'
import { PriceCall } from '@/components/repair/PriceCall'
import { CounterDecisions, IntakePanel } from '@/pages/staff/sections/IntakePanel'

const PAGE = 10
const FINISHED = ['completed', 'cancelled']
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
    <Visits {...{ providerId, requests, repairs, manager, busy, act }} />
  </div>
}

const officialTotal = (r?: RepairRequestSummary) => r?.quotations.find(q => q.kind === 'official' && q.status === 'sent')?.total
type Act = (work: () => Promise<unknown>, done: string) => Promise<boolean>

function Visits({ providerId, requests, repairs, manager, busy, act }: {
  providerId: string; requests: RepairRequestSummary[]; repairs: RepairOrderSummary[]; manager: boolean; busy: boolean; act: Act
}) {
  const [filter, setFilter] = useState<'open' | 'all'>('open')
  const [limit, setLimit] = useState(PAGE)
  const [calling, setCalling] = useState('')
  const source = new Map(requests.map(r => [r.id, r]))
  const open = repairs.filter(r => !FINISHED.includes(r.status))
  const shown = filter === 'open' ? open : repairs
  return <Panel title="Máy đã hẹn và đang sửa" subtitle="Khách tới thì tìm và nhận máy ở khung Tiếp nhận tại quầy"
    toolbar={<FilterChips value={filter} onChange={f => { setFilter(f); setLimit(PAGE) }} options={[
      { value: 'open', label: 'Đang làm', count: open.length }, { value: 'all', label: 'Tất cả', count: repairs.length }]} />}>
    {!shown.length ? <EmptyState title="Không có máy trong mục này" hint="Lịch khách đã đặt sẽ hiện ở đây." />
      : <ul className="divide-y divide-outline-variant/60">{shown.slice(0, limit).map(r => <li key={r.id} className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2"><strong>{source.get(r.requestId)?.deviceDescription ?? 'Đơn sửa ' + code(r.id)}</strong><StatusBadge status={r.status} label={r.missedAt && r.status === 'cancelled' ? 'Khách không tới' : undefined} /></p>
          <p className="mt-1 text-sm text-on-surface-variant">{code(r.id)}{r.trip ? ` · Tới lấy ${windowOf(r.trip.from)}, ${formatDate(r.trip.from)}` : r.startAt && ' · Hẹn ' + formatDateTime(r.startAt)}{r.total > 0 && ' · ' + money(r.total)}</p>
          {r.status === 'scheduled' && r.customer && <p className="mt-1 text-sm">{r.customer.name}{r.customer.phone && <> · <a className="font-semibold text-primary underline" href={'tel:' + r.customer.phone}>{r.customer.phone}</a></>}</p>}
          {r.status === 'scheduled' && source.get(r.requestId) && <p className="mt-1 break-words text-sm">Khách báo: {faultText(source.get(r.requestId)!.symptoms)}</p>}
          {r.pickupAt && !FINISHED.includes(r.status) && <p className="mt-1 text-sm">{r.trip?.returnHome ? 'Hẹn mang trả' : 'Hẹn khách lấy máy'} <strong>{formatDateTime(r.pickupAt)}</strong></p>}
          {source.get(r.requestId)?.origin === 'counter' && <p className="mt-1 text-sm">Nhận tại quầy: {source.get(r.requestId)?.contact?.name} · {source.get(r.requestId)?.contact?.phone}
            {r.status === 'awaiting_approval' && officialTotal(source.get(r.requestId)) !== undefined && <> · Báo giá <strong>{money(officialTotal(source.get(r.requestId))!)}</strong></>}</p>}
          {r.callCustomer && calling !== r.id && <p className="mt-2 rounded-lg bg-tertiary-container p-3 text-sm text-on-tertiary-container">
            {r.status === 'inspecting' ? 'Đã nhận máy. Kiểm tra xong thì gọi khách báo giá và giờ trả máy.'
              : `Khách chưa trả lời ${r.status === 'awaiting_approval' ? 'giá sửa' : 'phần phát sinh'}${r.callCustomer.late ? ' sau 2 ngày' : ''}.`}
            {r.callCustomer.phone ? <> Gọi {r.callCustomer.name}: <a className="font-semibold underline" href={'tel:' + r.callCustomer.phone}>{r.callCustomer.phone}</a></>
              : ' Khách chưa lưu số điện thoại, hãy chờ khách trả lời trên web.'}</p>}
        </div>
        {source.get(r.requestId)?.origin === 'counter' ? <CounterDecisions orderId={r.id} status={r.status} busy={busy} act={act}/>
          : r.callCustomer?.phone && r.status !== 'inspecting' && <CounterDecisions byPhone orderId={r.id} status={r.status} busy={busy} act={act}/>}
        {r.status === 'inspecting' && calling !== r.id && <Button className="h-11" onClick={() => setCalling(r.id)}>Gọi khách báo giá</Button>}
        {isLate(r) && source.get(r.requestId)?.serviceMode === 'at_store' && <ConfirmAction label="Khách không tới" confirmLabel="Đóng lịch" busy={busy}
          question="Đóng lịch này? Khách được báo và có thể chọn giờ khác, không mất phí."
          onConfirm={() => void act(() => repairApi.reportMissed(r.id), 'Đã đóng lịch và báo cho khách.')}/>}
        {!['scheduled', 'cancelled'].includes(r.status) && <ReceiptButton orderId={r.id}/>}
        {r.status === 'collected' && <Button className="h-11" disabled={busy}
          onClick={() => void act(() => repairApi.receiveBooked(providerId, r.id, {}), 'Máy đã về cửa hàng, kỹ thuật viên kiểm tra được.')}>Máy đã về cửa hàng</Button>}
        {r.status === 'awaiting_acceptance' && r.trip?.returnHome && <p className="text-sm text-on-surface-variant">Mang trả tận nơi, xử lý ở mục Lấy, trả máy</p>}
        {r.status === 'awaiting_acceptance' && !r.trip?.returnHome && <HandOver repair={r} manager={manager} busy={busy} act={act}/>}
        {repairCashDue(r) && (manager ? <Button className="h-11" disabled={busy}
          onClick={() => void act(() => repairApi.confirmCash(r.payment!.id), 'Đã ghi nhận thu tiền và hoàn tất đơn.')}>{r.payment!.takenBy ? `Đã nhận đủ ${money(r.payment!.amount)} từ ${r.payment!.takenBy}` : `Đã thu ${money(r.payment!.amount)} tiền mặt`}</Button>
          : <p className="text-sm text-on-surface-variant">{r.payment!.takenBy ? `${r.payment!.takenBy} đã thu tiền, chờ quản lý xác nhận` : 'Quản lý sẽ ghi nhận tiền mặt'}</p>)}
        {r.status === 'inspecting' && calling === r.id && <PriceCall orderId={r.id} customer={r.callCustomer ?? null} busy={busy} act={act} onClose={() => setCalling('')}
          priced={Boolean(source.get(r.requestId)?.quotations.some(q => q.status === 'accepted' && q.total > 0))} onSite={source.get(r.requestId)?.serviceMode === 'on_site'} returnHome={r.trip?.returnHome}/>}
      </li>)}</ul>}
    {shown.length > limit && <div className="p-4 text-center"><Button variant="outline" className="h-11" onClick={() => setLimit(n => n + PAGE)}>Xem thêm</Button></div>}
  </Panel>
}

/** Giving the device back closes the repair and issues its warranty. Cash is taken in the same step, by a manager (BR-091). */
function HandOver({ repair: r, manager, busy, act }: { repair: RepairOrderSummary; manager: boolean; busy: boolean; act: Act }) {
  const due = r.payment?.status === 'paid' ? 0 : r.total
  if (due && !manager) return <p className="text-sm text-on-surface-variant">Quản lý giao máy và thu tiền</p>
  return <ConfirmAction tone="default" label={due ? 'Giao máy, thu tiền' : 'Giao máy'} confirmLabel={due ? `Đã thu ${money(due)}` : 'Đã giao máy'} busy={busy}
    question={`Khách đã kiểm tra và nhận máy${due ? `, trả ${money(due)} tiền mặt` : ''}? Đơn sẽ hoàn tất, phiếu bảo hành (nếu có) được cấp ngay.`}
    onConfirm={() => void act(() => repairApi.handOver(r.id), 'Đã giao máy và hoàn tất đơn.')}/>
}
