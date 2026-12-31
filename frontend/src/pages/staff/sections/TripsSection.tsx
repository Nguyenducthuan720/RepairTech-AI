import { useEffect, useState, type FormEvent } from 'react'
import { Phone } from 'lucide-react'
import { money, repairApi } from '@/lib/shop-api'
import { shrinkPhoto } from '@/lib/photos'
import { windowOf } from '@/lib/visit-hours'
import type { RepairOrderSummary } from '@/types/domain'
import { useAction } from '@/hooks/useAction'
import { HandoverFields, readHandover } from '@/components/repair/HandoverFields'
import { ReceiptButton } from '@/components/repair/DeviceReceipt'
import { TimePicker } from '@/components/repair/TimePicker'
import { Button } from '@/components/ui/button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { Message } from '@/components/ui/Field'
import { EmptyState, formatDate, formatDateTime, Panel, SectionHeader } from '@/components/portal/Primitives'

type Trip = RepairOrderSummary & { trip: NonNullable<RepairOrderSummary['trip']> }
type Run = (work: () => Promise<unknown>, done: string) => Promise<boolean>
type Courier = { userId: string; fullName: string }
const MAX_PHOTOS = 4

const isTrip = (r: RepairOrderSummary): r is Trip => Boolean(r.trip)
const toCollect = (r: Trip) => r.status === 'scheduled'
const toReturn = (r: Trip) => r.status === 'awaiting_acceptance' && r.trip.returnHome
/** What someone has to do now: send a person, set out today, bring the device in, or take it back. */
export const tripsWaiting = (repairs: RepairOrderSummary[]) => repairs.filter(isTrip).filter(r => toReturn(r) || r.status === 'collected'
  || toCollect(r) && (!r.trip.courier || new Date(r.trip.from).getTime() - Date.now() < 12 * 3_600_000)).length

/** Fetching devices from customers and bringing them back. Any member of the shop may be sent (BR-103 to BR-107). */
export function TripsSection({ providerId, repairs, userId, manager, onChanged }: {
  providerId: string; repairs: RepairOrderSummary[]; userId: string; manager: boolean; onChanged: () => void
}) {
  const { busy, error, notice, run } = useAction()
  const [couriers, setCouriers] = useState<Courier[]>([])
  useEffect(() => { repairApi.couriers(providerId).then(setCouriers).catch(() => {}) }, [providerId])
  const act: Run = async (work, done) => {
    const ok = await run(work, done)
    if (ok) onChanged()
    return ok
  }
  const trips = repairs.filter(isTrip)
  const groups = [
    { title: 'Tới lấy máy', hint: 'Gọi khách xác nhận địa chỉ, rồi chọn người đi',
      items: trips.filter(toCollect).sort((a, b) => a.trip.from.localeCompare(b.trip.from)) },
    { title: 'Đang mang về cửa hàng', hint: 'Máy về tới nơi thì bấm để kỹ thuật viên kiểm tra', items: trips.filter(r => r.status === 'collected') },
    { title: 'Mang máy trả khách', hint: 'Gọi khách hẹn giờ trước khi đi', items: trips.filter(toReturn) },
  ].filter(g => g.items.length)
  return <div className="grid gap-6">
    <SectionHeader title="Lấy, trả máy" description="Các chuyến tới nhà khách lấy máy về sửa và mang trả."/>
    <Message error={error} notice={notice}/>
    {!groups.length && <Panel><EmptyState title="Không có chuyến nào" hint="Khách chọn Cửa hàng tới lấy máy khi đặt lịch thì chuyến hiện ở đây. Quản lý đặt khu vực và phí ở mục Thông tin và nhân sự."/></Panel>}
    {groups.map(g => <Panel key={g.title} title={`${g.title} (${g.items.length})`} subtitle={g.hint}>
      <ul className="divide-y divide-outline-variant/60">{g.items.map(r => <TripRow key={r.id} {...{ r, providerId, couriers, userId, manager, busy, act }}/>)}</ul></Panel>)}
  </div>
}

function TripRow({ r, providerId, couriers, userId, manager, busy, act }: {
  r: Trip; providerId: string; couriers: Courier[]; userId: string; manager: boolean; busy: boolean; act: Run
}) {
  const [form, setForm] = useState<'collect' | 'time' | 'courier'>()
  const { trip } = r
  const collecting = toCollect(r)
  const close = (ok: boolean) => { if (ok) setForm(undefined) }
  // The person sent records the trip; a manager may do it for them.
  const mayRecord = trip.courier?.id === userId || manager
  const begun = !collecting || new Date(trip.from) <= new Date()
  return <li className="grid gap-4 px-5 py-5">
    <div className="grid gap-1.5">
      {collecting && <p className="font-medium tabular-nums">{windowOf(trip.from)}, {formatDate(trip.from)}</p>}
      <p><strong className="text-lg">{r.customer?.device ?? 'Đơn sửa'}</strong> <span className="text-on-surface-variant tabular-nums">#{r.id.slice(0, 8).toUpperCase()}</span></p>
      <p>{trip.address}</p>
      <p className="flex flex-wrap items-center gap-x-4">{r.customer?.name}
        {r.customer?.phone && <a className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary underline" href={'tel:' + r.customer.phone}><Phone size={16} aria-hidden="true"/>{r.customer.phone}</a>}</p>
      {r.pickupAt && !collecting && r.status !== 'collected' && <p>Hẹn trả <strong>{formatDateTime(r.pickupAt)}</strong></p>}
      {toReturn(r) && <p>{r.testResult ? 'Đã sửa xong.' : 'Khách không sửa.'} Khách cần trả <strong className="tabular-nums">{money(r.total)}</strong></p>}
      {trip.courier && <p>Người đi: <strong>{trip.courier.name}</strong></p>}
      {trip.missed && <p className="rounded-lg bg-tertiary-container p-3 text-on-tertiary-container">Lần trước không gặp khách. Gọi khách rồi chọn giờ khác.</p>}
    </div>

    {r.status === 'collected' ? <div className="flex flex-wrap gap-2">
      <Button className="h-11" disabled={busy} onClick={() => void act(() => repairApi.receiveBooked(providerId, r.id, {}), 'Máy đã về cửa hàng, kỹ thuật viên kiểm tra được.')}>Máy đã về cửa hàng</Button>
      <ReceiptButton orderId={r.id}/></div>
    : form === 'collect' ? <CollectForm busy={busy} onClose={() => setForm(undefined)}
      onSend={(handover, photos) => void act(() => repairApi.collect(r.id, handover, photos), 'Đã ghi nhận máy. Khách đã có phiếu nhận máy.').then(close)}/>
    : form === 'time' ? <TimeForm providerId={providerId} busy={busy} onClose={() => setForm(undefined)}
      onSend={from => void act(() => repairApi.changeCollectTime(r.id, from), 'Đã đổi giờ và báo cho khách.').then(close)}/>
    : (!trip.courier || form === 'courier') && !trip.missed ? <form className="flex flex-wrap items-end gap-3" onSubmit={e => {
      e.preventDefault()
      const id = String(new FormData(e.currentTarget).get('courier'))
      void act(() => repairApi.assignCourier(r.id, id), 'Đã phân người đi và báo cho khách.').then(close)
    }}>
      <label className="shop-label min-w-0 flex-1 basis-52 sm:max-w-72">Người đi
        <select name="courier" required className="shop-input" defaultValue={trip.courier?.id ?? ''}><option value="">Chọn nhân viên</option>
          {couriers.map(c => <option key={c.userId} value={c.userId}>{c.fullName}{c.userId === userId ? ' (tôi)' : ''}</option>)}</select></label>
      <Button className="h-12" disabled={busy}>Phân người đi</Button>
      {form === 'courier' && <Button type="button" variant="ghost" className="h-12" onClick={() => setForm(undefined)}>Đóng</Button>}
    </form>
    : trip.courier && !trip.missed && <div className="flex flex-wrap gap-2">
      {mayRecord && (collecting ? <Button className="h-12 text-base" onClick={() => setForm('collect')}>Đã gặp khách, nhận máy</Button> : <Deliver r={r} manager={manager} busy={busy} act={act}/>)}
      {mayRecord && begun && <ConfirmAction label="Không gặp khách" confirmLabel="Đúng, không gặp" busy={busy} question="Đã tới nơi và gọi mà không gặp khách? Khách được báo để hẹn lại, không mất phí."
        onConfirm={() => void act(() => repairApi.tripMissed(r.id), 'Đã báo khách để hẹn lại.')}/>}
      <Button variant="outline" className="h-12 text-base" onClick={() => setForm('courier')}>Đổi người đi</Button></div>}

    {!form && <div className="flex flex-wrap gap-2 empty:hidden">
      {collecting && <Button variant={trip.missed ? 'default' : 'outline'} className="h-11" onClick={() => setForm('time')}>Đổi giờ lấy máy</Button>}
      {collecting && manager && <ConfirmAction label="Hủy lịch" confirmLabel="Hủy và báo khách" busy={busy} question="Hủy lịch lấy máy này? Khách được báo và có thể đặt lịch mới."
        onConfirm={() => void act(() => repairApi.cancelAppointment(r.id), 'Đã hủy lịch và báo cho khách.')}/>}
      {toReturn(r) && !trip.courier && <ConfirmAction tone="default" label="Khách tới cửa hàng lấy" confirmLabel="Đúng, khách tự tới" busy={busy} question="Không mang trả nữa? Phí lượt trả được bỏ ra. Khi khách tới, giao máy ở mục Sửa chữa."
        onConfirm={() => void act(() => repairApi.returnMode(r.id, false), 'Đã đổi. Khi khách tới, giao máy ở mục Sửa chữa.')}/>}
    </div>}
  </li>
}

/** The clerk's cash is confirmed by a manager afterwards (BR-107). */
function Deliver({ r, manager, busy, act }: { r: Trip; manager: boolean; busy: boolean; act: Run }) {
  const due = r.payment?.status === 'paid' ? 0 : r.total
  const send = (payment: 'cash' | 'online', done: string) => void act(() => repairApi.deliver(r.id, payment), done)
  if (!due) return <ConfirmAction tone="default" label="Đã trả máy" confirmLabel="Khách đã nhận máy" busy={busy} question="Khách đã kiểm tra và nhận máy?" onConfirm={() => send('cash', 'Đã trả máy và hoàn tất đơn.')}/>
  return <>
    <ConfirmAction tone="default" label={`Trả máy, thu ${money(due)}`} confirmLabel="Đã thu đủ tiền" busy={busy} question={`Khách đã kiểm tra, nhận máy và trả ${money(due)} tiền mặt?`}
      onConfirm={() => send('cash', manager ? 'Đã trả máy, thu tiền và hoàn tất đơn.' : 'Đã ghi nhận. Đưa tiền cho quản lý để xác nhận.')}/>
    <ConfirmAction tone="default" label="Trả máy, khách trả online" confirmLabel="Khách đã nhận máy" busy={busy} question="Khách đã kiểm tra, nhận máy và sẽ trả qua VNPAY trong đơn của họ?"
      onConfirm={() => send('online', 'Đã trả máy. Đơn hoàn tất khi khách thanh toán.')}/>
  </>
}

function CollectForm({ busy, onSend, onClose }: {
  busy: boolean; onSend: (handover: { condition: string; serialNumber?: string }, photos: Blob[]) => void; onClose: () => void
}) {
  const [photos, setPhotos] = useState<{ blob: Blob; url: string }[]>([])
  const [error, setError] = useState('')
  async function add(files: File[]) {
    setError('')
    if (!files.length) return
    if (photos.length + files.length > MAX_PHOTOS) setError(`Chỉ giữ ${MAX_PHOTOS} ảnh đầu.`)
    try {
      const made = await Promise.all(files.slice(0, MAX_PHOTOS - photos.length).map(shrinkPhoto))
      setPhotos(list => [...list, ...made.map(blob => ({ blob, url: URL.createObjectURL(blob) }))])
    } catch { setError('Không đọc được ảnh này. Hãy chụp lại.') }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const { condition, serialNumber } = readHandover(e.currentTarget)
    if (!condition || condition.length < 3) return setError('Hãy ghi tình trạng máy.')
    if (!photos.length) return setError('Hãy chụp ít nhất một ảnh máy.')
    onSend({ condition, serialNumber }, photos.map(p => p.blob))
  }
  return <form className="grid gap-4 rounded-xl bg-surface-container-low p-4 sm:grid-cols-2" onSubmit={submit}>
    <HandoverFields/>
    <div className="grid gap-3 sm:col-span-2">
      <label className="shop-label">Ảnh máy (1 đến {MAX_PHOTOS} ảnh)
        <input type="file" accept="image/*" multiple className="shop-input" disabled={photos.length >= MAX_PHOTOS}
          onChange={e => { void add([...e.target.files ?? []]); e.target.value = '' }}/>
        <span className="text-sm font-normal text-on-surface-variant">Chụp mặt trước, mặt sau và chỗ trầy xước. Chỉ khách và cửa hàng xem được.</span></label>
      {photos.length > 0 && <ul className="flex flex-wrap gap-3">{photos.map((p, i) => <li key={p.url} className="grid gap-1">
        <img src={p.url} alt={`Ảnh ${i + 1}`} className="size-24 rounded-lg border border-outline-variant object-cover"/>
        <button type="button" className="min-h-11 text-sm font-semibold text-error underline" onClick={() => { URL.revokeObjectURL(p.url); setPhotos(l => l.filter(x => x !== p)) }}>Bỏ ảnh {i + 1}</button></li>)}</ul>}
    </div>
    {error && <p role="alert" className="text-error sm:col-span-2">{error}</p>}
    <div className="flex flex-wrap gap-3 sm:col-span-2"><Button className="h-12" disabled={busy}>Xác nhận đã nhận máy</Button>
      <Button type="button" variant="ghost" className="h-12" onClick={onClose}>Đóng</Button></div>
  </form>
}

function TimeForm({ providerId, busy, onSend, onClose }: { providerId: string; busy: boolean; onSend: (from: string) => void; onClose: () => void }) {
  const [from, setFrom] = useState('')
  return <form className="grid gap-4 rounded-xl bg-surface-container-low p-4" onSubmit={e => { e.preventDefault(); if (from) onSend(from) }}>
    <TimePicker providerId={providerId} pickup value={from} onChange={setFrom}/>
    <div className="flex flex-wrap gap-3"><Button className="h-12" disabled={busy || !from}>Đổi giờ và báo khách</Button>
      <Button type="button" variant="ghost" className="h-12" onClick={onClose}>Đóng</Button></div></form>
}
