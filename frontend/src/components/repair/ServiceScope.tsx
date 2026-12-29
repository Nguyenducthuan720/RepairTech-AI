import { useState } from 'react'
import { ChevronDown, LocateFixed, Phone, ShieldCheck } from 'lucide-react'
import type { RepairShop } from '@/types/domain'
import { Button } from '@/components/ui/button'

export type Channel = {
  mode: 'at_store' | 'on_site'
  address: string
  serial: string
  position?: { latitude: number; longitude: number }
}

const input = 'shop-input'

/** Warranty shortcut, and whether the device or the technician travels (BR-078, BR-079). */
export function ServiceScope({ value, onChange, onWarranty, shops }: {
  value: Channel
  onChange: (value: Channel) => void
  onWarranty: (query: string) => void
  shops: RepairShop[]
}) {
  const [warranty, setWarranty] = useState(false)
  const [query, setQuery] = useState('')
  const [locating, setLocating] = useState('')
  const locate = () => {
    if (!navigator.geolocation) return setLocating('Trình duyệt không hỗ trợ định vị. Cửa hàng sẽ gọi để xác nhận khoảng cách.')
    setLocating('Đang lấy vị trí…')
    navigator.geolocation.getCurrentPosition(
      p => { onChange({ ...value, position: { latitude: p.coords.latitude, longitude: p.coords.longitude } }); setLocating('') },
      () => setLocating('Không lấy được vị trí. Bạn vẫn gửi được yêu cầu, cửa hàng sẽ gọi để xác nhận khoảng cách.'),
      { timeout: 10_000 },
    )
  }
  const lines = shops.filter(s => s.hotline)

  return <section className="shop-sheet grid gap-6">
    <div>
      <button type="button" aria-expanded={warranty} aria-controls="warranty-search" onClick={() => setWarranty(open => !open)}
        className="flex min-h-11 w-full items-center gap-2.5 text-left">
        <ShieldCheck size={20} className="shrink-0 text-primary" aria-hidden="true"/>
        <span>Máy còn bảo hành? <span className="font-semibold text-primary underline underline-offset-4">Tra phiếu bảo hành</span></span>
        <ChevronDown size={18} className={'shrink-0 text-primary transition-transform ' + (warranty ? 'rotate-180' : '')} aria-hidden="true"/>
      </button>
      {warranty && <div id="warranty-search" className="mt-3">
        <label className="shop-label max-w-md">Số sê-ri, IMEI hoặc số điện thoại mua hàng
          <input className={input} value={query} onChange={e => setQuery(e.target.value)} maxLength={40} placeholder="0901 234 567"
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (query.trim()) onWarranty(query.trim()) } }}/></label>
        <Button type="button" className="mt-3 h-12 text-base" disabled={query.trim().length < 5} onClick={() => onWarranty(query.trim())}>Tra cứu bảo hành</Button>
        <p className="mt-3 text-sm text-on-surface-variant">Máy còn bảo hành không cần đặt lịch sửa có phí. Tra phiếu xong, bạn gửi yêu cầu trong mục Đơn hàng, tab Bảo hành.</p>
      </div>}
    </div>

    <fieldset className="border-t border-outline-variant pt-5">
      <legend className="sr-only">Cách tiếp nhận máy</legend>
      <p className="font-semibold" aria-hidden="true">Cách tiếp nhận máy</p>
      <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
        {([['at_store', 'Mang máy tới cửa hàng'], ['on_site', 'Sửa tận nơi']] as const).map(([mode, name]) => <label key={mode} className="flex min-h-11 items-center gap-2.5">
          <input type="radio" name="serviceMode" className="size-5 accent-primary" checked={value.mode === mode} onChange={() => onChange({ ...value, mode })}/>{name}</label>)}
      </div>
      {value.mode === 'on_site' && <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <label className="shop-label">Địa chỉ của bạn
          <input className={input} required minLength={8} maxLength={300} autoComplete="street-address" value={value.address}
            onChange={e => onChange({ ...value, address: e.target.value })} placeholder="Số nhà, đường, phường"/></label>
        <Button type="button" variant="outline" className="h-12" onClick={locate}><LocateFixed size={18} aria-hidden="true"/>
          {value.position ? 'Đã lấy vị trí' : 'Dùng vị trí hiện tại'}</Button>
        <p className="text-sm text-on-surface-variant sm:col-span-2" role="status">{locating
          || 'Áp dụng trong 20 km từ cửa hàng gần nhất tại TP.HCM, Đà Nẵng, Hà Nội. Ngoài phạm vi, nhân viên sẽ gọi tư vấn phương án riêng. Vị trí chỉ dùng để đo khoảng cách, không lưu lại.'}</p>
      </div>}
    </fieldset>
    <label className="shop-label max-w-md">Số sê-ri hoặc IMEI (nếu có)
      <input className={input} value={value.serial} maxLength={40} pattern="\s*[A-Za-z0-9][A-Za-z0-9 \-]{3,38}[A-Za-z0-9]\s*" title="5 đến 40 chữ, số"
        onChange={e => onChange({ ...value, serial: e.target.value })}/>
      <span className="text-sm font-normal text-on-surface-variant">Ghi trên nhãn dưới đáy máy. Sau khi sửa có thể tra bảo hành bằng số này.</span></label>

    {lines.length > 0 && <div className="border-t border-outline-variant pt-5">
      <p className="font-semibold">Muốn đặt lịch qua điện thoại</p>
      <ul className="mt-2 flex flex-wrap gap-x-8">{lines.map(s => <li key={s.id}>
        <a className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline underline-offset-4" href={'tel:' + s.hotline!.replace(/[^\d+]/g, '')}>
          <Phone size={17} aria-hidden="true"/>{s.hotline}</a> <span className="text-on-surface-variant">{s.name}, {s.city}</span></li>)}</ul>
    </div>}
  </section>
}
