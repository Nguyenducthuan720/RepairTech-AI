import { useEffect, useState } from 'react'
import { ApiError, repairApi } from '@/lib/shop-api'
import { hourOf, hoursOf, INSPECTION_MINUTES, vietnamDay } from '@/lib/visit-hours'
import type { RepairShop } from '@/types/domain'

/** The hour a customer brings the device in: shop, day, then only the hours still free. */
export function VisitTime({ shops, providerId, fixed, value, onShop, onChange, refresh }: {
  shops: RepairShop[]
  providerId: string
  /** The chosen service belongs to one shop. */
  fixed: boolean
  value: string
  onShop: (id: string) => void
  onChange: (startAt: string) => void
  /** Changes when an hour turned out to be taken. */
  refresh: number
}) {
  const [date, setDate] = useState(() => vietnamDay(1))
  const [hours, setHours] = useState<string[]>()
  const [note, setNote] = useState('')
  const shop = shops.find(s => s.id === providerId)

  useEffect(() => {
    let active = true
    setHours(undefined)
    setNote('')
    onChange('')
    if (!providerId || !date) return
    repairApi.slots(providerId, date, INSPECTION_MINUTES).then(r => {
      if (!active) return
      setHours(hoursOf(r.slots))
      setNote(r.closed ? 'Cửa hàng nghỉ ngày này. Hãy chọn ngày khác.' : r.slots.length ? '' : 'Ngày này đã kín giờ. Hãy chọn ngày khác.')
    }).catch(e => { if (active) { setHours([]); setNote(e instanceof ApiError ? e.message : 'Chưa tải được giờ trống. Hãy chọn lại ngày.') } })
    return () => { active = false }
  }, [providerId, date, refresh])

  return <div className="grid gap-4 sm:grid-cols-2">
    <label className="shop-label">Cửa hàng
      <select className="shop-input" required value={providerId} disabled={fixed} onChange={e => onShop(e.target.value)}>
        {!shop && <option value="">Chọn cửa hàng</option>}
        {shops.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      {shop && <span className="text-sm font-normal text-on-surface-variant">{shop.addressLine}, {shop.city}</span>}</label>
    <label className="shop-label">Ngày mang máy tới
      <input type="date" className="shop-input" required value={date} min={vietnamDay(0)} max={vietnamDay(89)} onChange={e => setDate(e.target.value)}/></label>
    <fieldset className="min-w-0 sm:col-span-2">
      <legend className="font-semibold">Giờ còn trống</legend>
      {note || !hours ? <p role="status" className="mt-2 text-on-surface-variant">{note || (providerId ? 'Đang tải giờ trống…' : 'Hãy chọn cửa hàng trước.')}</p>
        : <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-2">{hours.map(h => <label key={h} className="cursor-pointer">
          <input type="radio" name="visitHour" required className="peer sr-only" checked={value === h} onChange={() => onChange(h)}/>
          <span className="grid h-11 place-items-center rounded-lg border border-outline-variant tabular-nums hover:border-primary peer-checked:border-primary peer-checked:bg-primary peer-checked:font-semibold peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">{hourOf(h)}</span></label>)}</div>}
    </fieldset>
  </div>
}
