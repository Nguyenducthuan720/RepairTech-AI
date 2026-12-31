import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError, servicesApi, type BookedVisit } from '@/lib/shop-api'
import type { DeviceModel, RepairShop, ServiceItem, ServiceTypeDef } from '@/types/domain'
import type { ShopController } from '@/hooks/useShop'
import { dayOf, hourOf, windowOf } from '@/lib/visit-hours'
import { Button } from '@/components/ui/button'
import { DeviceField } from '@/components/repair/DeviceField'
import { PickupChoice, feeText, type Place } from '@/components/repair/PickupChoice'
import { TimePicker } from '@/components/repair/TimePicker'
import { RepairFlow } from '@/components/repair/RepairFlow'
import { ServicePriceTable } from '@/components/repair/ServicePriceTable'
import { ShopHotlines, WarrantyFirst } from '@/components/repair/ServiceScope'

const KINDS: { code: ServiceTypeDef['code']; label: string; ask: string; example: string }[] = [
  { code: 'REPAIR', label: 'Sửa lỗi', ask: 'Máy bị lỗi gì', example: 'Bấm nguồn không lên, đèn sạc vẫn sáng' },
  { code: 'MAINTENANCE', label: 'Vệ sinh máy', ask: 'Cần làm gì', example: 'Vệ sinh quạt, thay keo tản nhiệt' },
  { code: 'UPGRADE', label: 'Nâng cấp', ask: 'Muốn nâng cấp gì', example: 'Thêm RAM lên 16GB' },
  { code: 'SOFTWARE_DATA', label: 'Phần mềm, dữ liệu', ask: 'Cần cài hoặc cứu dữ liệu gì', example: 'Cài lại Windows, giữ dữ liệu ổ D' },
]

function Question({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return <section className="grid gap-4 border-t border-outline-variant pt-6 first:border-t-0 first:pt-0">
    <h2 className="flex items-center gap-3 text-xl font-bold"><span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-base text-white tabular-nums">{number}</span>{title}</h2>
    {children}
  </section>
}

/** Four questions: which device, what is wrong, which shop and when, and a phone number (BR-101). */
export function RepairBookingPage({ models, shop, onLookup }: {
  models: DeviceModel[]
  shop: ShopController
  onLookup: (query?: string) => void
}) {
  const [services, setServices] = useState<ServiceItem[]>([])
  const [shops, setShops] = useState<RepairShop[]>([])
  const [device, setDevice] = useState({ name: '', modelId: '' })
  const [kind, setKind] = useState<ServiceTypeDef['code']>('REPAIR')
  const [fault, setFault] = useState('')
  const [shopId, setShopId] = useState('')
  const [pickup, setPickup] = useState(false)
  const [place, setPlace] = useState<Place>({ area: '', address: '' })
  const [visitAt, setVisitAt] = useState('')
  const [phone, setPhone] = useState('')
  const [taken, setTaken] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<BookedVisit>()
  const done = useRef<HTMLDivElement>(null)

  useEffect(() => {
    servicesApi.shops().then(setShops).catch(() => {})
    servicesApi.list(new URLSearchParams({ pageSize: '100' })).then(res => setServices(res.items)).catch(() => {})
  }, [])
  useEffect(() => {
    if (shop.profile?.phone) setPhone(current => current || shop.profile!.phone!)
  }, [shop.profile?.id])
  useEffect(() => { if (created) done.current?.focus() }, [created])

  const asked = KINDS.find(k => k.code === kind)!
  const chosen = shops.find(s => s.id === shopId)
  const collecting = pickup && Boolean(chosen?.pickup?.areas.length)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!shop.profile) return shop.open('login')
    setBusy(true)
    setError('')
    try {
      const res = await servicesApi.book({
        serviceType: kind, deviceModelId: device.modelId || undefined, deviceDescription: device.name.trim(), notes: fault.trim(),
        providerId: shopId, visitAt, contactPhone: phone.replace(/[^\d+]/g, ''),
        pickup: collecting ? { area: place.area, address: place.address.trim() } : undefined,
      })
      setCreated(res.visit)
      setFault('')
      if (!shop.profile.phone) void shop.reload().catch(() => {})
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không gửi được lịch. Hãy thử lại.')
      if (err instanceof ApiError && err.status === 409) setTaken(n => n + 1)
    } finally {
      setBusy(false)
    }
  }

  return <div className="max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-9 flex flex-col gap-6">
    <header className="grid gap-1">
      <h1 className="shop-title">Đặt lịch sửa máy</h1>
      <p className="text-on-surface-variant">Trả lời bốn câu để giữ lịch. Kiểm tra miễn phí, cửa hàng gọi báo giá và chỉ sửa khi bạn đồng ý.</p>
    </header>
    <WarrantyFirst onWarranty={onLookup}/>

    {created ? <div ref={done} tabIndex={-1} role="status" className="shop-sheet outline-none">
      <h2 className="text-xl font-bold">Đã giữ lịch</h2>
      <p className="mt-3">Mã hẹn <strong className="ml-1 text-2xl text-primary tabular-nums">{created.code}</strong></p>
      <p className="mt-2 font-semibold">{created.pickup ? `Cửa hàng tới lấy máy ${windowOf(created.startAt)}` : hourOf(created.startAt)}, {dayOf(created.startAt)}</p>
      <p>{created.pickup ? created.address : `${created.shop}, ${created.address}`}</p>
      <h3 className="mt-5 font-semibold">Việc tiếp theo</h3>
      <ol className="mt-1 list-decimal pl-5 space-y-1">{created.pickup ? <>
        <li>{created.shop} gọi bạn xác nhận địa chỉ trước khi tới.</li><li>Để sẵn máy và sạc, sao lưu dữ liệu quan trọng.</li><li>Nhân viên chụp ảnh máy và gửi bạn phiếu nhận máy ngay lúc lấy.</li></>
        : <><li>Sao lưu dữ liệu quan trọng, mang theo máy và sạc.</li><li>Tới quầy đọc mã hẹn hoặc số điện thoại.</li></>}
        <li>Kiểm tra xong, cửa hàng gọi bạn báo giá. Bạn đồng ý mới sửa.</li></ol>
      <p className="mt-3 text-on-surface-variant">Bận thì đổi hoặc hủy trong mục Đơn hàng, không mất phí.</p>
      <Button type="button" variant="outline" className="mt-4 h-12 text-base" onClick={() => { setCreated(undefined); setTaken(n => n + 1) }}>Đặt lịch cho máy khác</Button>
    </div>
    : <form onSubmit={submit} className="shop-sheet grid gap-7">
      <Question number={1} title="Máy gì?">
        <div className="max-w-xl"><DeviceField models={models} value={device.name} onChange={(name, modelId) => setDevice({ name, modelId })}/></div>
      </Question>

      <Question number={2} title="Cần sửa gì?">
        <fieldset><legend className="sr-only">Loại việc</legend>
          <div className="flex flex-wrap gap-2">{KINDS.map(k => <label key={k.code} className="cursor-pointer">
            <input type="radio" name="kind" className="peer sr-only" checked={kind === k.code} onChange={() => setKind(k.code)}/>
            <span className="grid min-h-11 place-items-center rounded-lg border border-outline-variant px-4 hover:border-primary peer-checked:border-primary peer-checked:bg-primary peer-checked:font-semibold peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">{k.label}</span></label>)}</div></fieldset>
        <label className="shop-label max-w-2xl">{asked.ask}
          <textarea className="shop-input" required minLength={3} maxLength={1200} rows={3} value={fault} placeholder={asked.example} onChange={e => setFault(e.target.value)}/></label>
        {kind === 'MAINTENANCE' && <p className="text-sm text-on-surface-variant">Vệ sinh máy không kèm bảo hành.</p>}
      </Question>

      <Question number={3} title="Cửa hàng và giờ nào?">
        <label className="shop-label max-w-xl">Cửa hàng
          <select className="shop-input" required value={shopId} onChange={e => { setShopId(e.target.value); setPlace(p => ({ ...p, area: '' })) }}>
            <option value="">Chọn cửa hàng</option>
            {shops.map(s => <option key={s.id} value={s.id}>{s.name}, {s.city}</option>)}</select></label>
        {chosen && <PickupChoice shop={chosen} pickup={collecting} place={place} onPickup={setPickup} onPlace={setPlace}/>}
        <TimePicker providerId={shopId} pickup={collecting} value={visitAt} onChange={setVisitAt} refresh={taken}/>
      </Question>

      <Question number={4} title="Số điện thoại?">
        <label className="shop-label max-w-xl">Số điện thoại của bạn
          <input className="shop-input" type="tel" required autoComplete="tel" maxLength={16} pattern="\s*(0|\+84)[0-9 .\-]{9,14}\s*"
            title="Số điện thoại bắt đầu bằng 0 hoặc +84" value={phone} onChange={e => setPhone(e.target.value)} placeholder="0901234567"/>
          <span className="text-sm font-normal text-on-surface-variant">{shop.profile?.phone && phone.replace(/\D/g, '') !== shop.profile.phone.replace(/\D/g, '')
            ? `Cửa hàng gọi số này để báo giá. Tra bảo hành vẫn dùng số trong hồ sơ: ${shop.profile.phone}.`
            : 'Cửa hàng gọi số này để báo giá. Sau khi sửa, bạn tra bảo hành bằng số này.'}</span></label>
      </Question>

      <div className="grid gap-4 rounded-xl bg-surface-container-low p-4 sm:p-5">
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
          <dt className="text-on-surface-variant">Kiểm tra máy</dt><dd className="font-semibold">Miễn phí</dd>
          {collecting && <><dt className="text-on-surface-variant">Lấy và trả máy</dt><dd className="font-semibold">{feeText(chosen!.pickup!)}</dd></>}
          <dt className="text-on-surface-variant">Tiền sửa</dt><dd className="font-semibold">Cửa hàng gọi báo sau khi kiểm tra</dd>
        </dl>
        {error && <p role="alert" className="rounded-xl bg-error-container p-4 text-on-error-container">{error}</p>}
        <Button type="submit" disabled={busy} className="h-12 text-base sm:justify-self-start sm:px-8">{!shop.profile ? 'Đăng nhập để giữ lịch' : busy ? 'Đang giữ lịch…' : 'Giữ lịch'}</Button>
      </div>
    </form>}

    <section className="mt-6"><h2 className="shop-heading">Quy trình sửa chữa</h2><div className="mt-6"><RepairFlow/></div></section>
    <div className="mt-6"><ServicePriceTable services={services}/></div>
    <div className="mt-6"><ShopHotlines shops={shops}/></div>
  </div>
}
