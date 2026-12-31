import { useEffect, useId, useState } from 'react'
import { ApiError, repairApi } from '@/lib/shop-api'
import { hourOf, hoursOf, INSPECTION_MINUTES, vietnamDay, windowOf } from '@/lib/visit-hours'

/** A day, then only what is still free: an hour to bring the device in, or a window for the shop to fetch it (BR-103). */
export function TimePicker({ providerId, pickup, value, onChange, refresh = 0 }: {
  providerId: string
  pickup: boolean
  value: string
  onChange: (startAt: string) => void
  /** Changes when a time turned out to be taken. */
  refresh?: number
}) {
  const name = useId()
  const [date, setDate] = useState(() => vietnamDay(1))
  const [times, setTimes] = useState<string[]>()
  const [note, setNote] = useState('')

  useEffect(() => {
    let active = true
    setTimes(undefined)
    setNote('')
    onChange('')
    if (!providerId || !date) return
    const load = pickup ? repairApi.collectWindows(providerId, date).then(r => ({ times: r.windows.map(w => w.from), closed: false }))
      : repairApi.slots(providerId, date, INSPECTION_MINUTES).then(r => ({ times: hoursOf(r.slots), closed: r.closed }))
    load.then(r => {
      if (!active) return
      setTimes(r.times)
      setNote(r.closed ? 'Cửa hàng nghỉ ngày này. Hãy chọn ngày khác.' : r.times.length ? '' : `Ngày này không còn ${pickup ? 'khung giờ lấy máy' : 'giờ trống'}. Hãy chọn ngày khác.`)
    }).catch(e => { if (active) { setTimes([]); setNote(e instanceof ApiError ? e.message : 'Chưa tải được giờ trống. Hãy chọn lại ngày.') } })
    return () => { active = false }
  }, [providerId, date, pickup, refresh])

  return <div className="grid gap-4">
    <label className="shop-label sm:max-w-64">Ngày
      <input type="date" className="shop-input" required value={date} min={vietnamDay(0)} max={vietnamDay(89)} onChange={e => setDate(e.target.value)}/></label>
    <fieldset className="min-w-0">
      <legend className="font-semibold">{pickup ? 'Khung giờ cửa hàng tới lấy' : 'Giờ còn trống'}</legend>
      {note || !times ? <p role="status" className="mt-2 text-on-surface-variant">{note || (providerId ? 'Đang tải giờ trống…' : 'Hãy chọn cửa hàng trước.')}</p>
        : <div className={'mt-2 grid gap-2 ' + (pickup ? 'grid-cols-[repeat(auto-fill,minmax(130px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(76px,1fr))]')}>
          {times.map(t => <label key={t} className="cursor-pointer">
            <input type="radio" name={name} required className="peer sr-only" checked={value === t} onChange={() => onChange(t)}/>
            <span className="grid h-11 place-items-center rounded-lg border border-outline-variant tabular-nums hover:border-primary peer-checked:border-primary peer-checked:bg-primary peer-checked:font-semibold peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">{pickup ? windowOf(t) : hourOf(t)}</span></label>)}</div>}
    </fieldset>
  </div>
}
