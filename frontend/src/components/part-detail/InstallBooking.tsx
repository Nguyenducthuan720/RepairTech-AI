import { useEffect, useRef, useState, type FormEvent } from 'react'
import { shopAddress } from '@/components/repair/PickupChoice'
import { CheckCircle2 } from 'lucide-react'
import { accountApi, ApiError, money, repairApi, servicesApi, type InstallOffer } from '@/lib/shop-api'
import type { BookingSlot, DeviceModel, Product, ProductCompatibility } from '@/types/domain'
import type { ShopController } from '@/hooks/useShop'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { Field, Message } from '@/components/ui/Field'
import { ModelPicker } from '@/components/ui/ModelPicker'

const MINUTES = 60
const zone = { timeZone: 'Asia/Ho_Chi_Minh' } as const
const clock = new Intl.DateTimeFormat('vi-VN', { ...zone, timeStyle: 'short' })
const day = (ahead: number) => new Date(Date.now() + 7 * 3_600_000 + ahead * 86_400_000).toISOString().slice(0, 10)

/** Buys the part and books its installation in one step. The price comes from the shop's own tariff. */
export function InstallBooking({ product, compatibility, models, shop, onRequestQuote, onTrack }: {
  product: Product
  compatibility: ProductCompatibility[]
  models: DeviceModel[]
  shop: ShopController
  onRequestQuote: () => void
  onTrack: () => void
}) {
  const [modelId, setModelId] = useState('')
  const [offer, setOffer] = useState<InstallOffer>()
  const [offerError, setOfferError] = useState('')
  const [date, setDate] = useState(() => day(1))
  const [slots, setSlots] = useState<BookingSlot[]>()
  const [closed, setClosed] = useState(false)
  const [choice, setChoice] = useState('')
  const [contact, setContact] = useState({ recipient: shop.profile?.fullName ?? '', phone: '', address: '', city: '' })
  const [booked, setBooked] = useState(false)
  const { busy, error, run } = useAction()
  // A repeated click or a retry after a lost response must not book twice.
  const attempt = useRef({ payload: '', key: '' })
  const fits = new Set(compatibility.map(c => c.deviceModelId))
  const known = models.filter(m => fits.has(m.id))
  const id = (s: BookingSlot) => s.technicianId + s.startAt
  const slot = slots?.find(s => id(s) === choice)

  useEffect(() => {
    if (!shop.profile) return
    let active = true
    accountApi.addresses().then(rows => {
      const a = rows.find(r => r.isDefault) ?? rows[0]
      if (active && a) setContact(c => c.phone || c.address ? c : { recipient: a.recipient, phone: a.phone, address: a.addressLine, city: a.city })
    }).catch(() => {})
    return () => { active = false }
  }, [shop.profile?.id])

  useEffect(() => {
    setOffer(undefined)
    setOfferError('')
    if (!modelId) return
    let active = true
    servicesApi.installOffer(product.id, modelId).then(o => { if (active) setOffer(o) })
      .catch(e => { if (active) setOfferError(e instanceof ApiError ? e.message : 'Chưa tải được giá lắp đặt.') })
    return () => { active = false }
  }, [product.id, modelId])

  const providerId = offer?.available ? offer.providerId : ''
  useEffect(() => {
    setSlots(undefined)
    setChoice('')
    if (!providerId || !date) return
    let active = true
    repairApi.slots(providerId, date, MINUTES).then(r => { if (active) { setSlots(r.slots); setClosed(r.closed) } }).catch(() => { if (active) setSlots([]) })
    return () => { active = false }
  }, [providerId, date])

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!shop.profile) return shop.open('login')
    if (!offer?.available || !slot || product.price === null) return
    const body = {
      productId: product.id, deviceModelId: modelId, quantity: 1, seenPrice: product.price, technicianId: slot.technicianId,
      startAt: slot.startAt, endAt: slot.endAt, recipient: contact.recipient.trim(), phone: contact.phone.replace(/[\s.-]/g, ''),
      address: contact.address.trim(), city: contact.city.trim(), laborFee: offer.laborFee, inspectionFee: offer.inspectionFee,
    }
    const payload = JSON.stringify(body)
    if (attempt.current.payload !== payload) attempt.current = { payload, key: crypto.randomUUID() }
    void run(async () => { await repairApi.bookInstall(body, attempt.current.key); setBooked(true) })
  }

  if (booked && slot) return <section role="status" className="rounded-xl bg-secondary-container p-5 text-on-secondary-container">
    <h2 className="flex items-center gap-2 text-lg font-bold"><CheckCircle2 size={22} aria-hidden="true"/>Đã đặt linh kiện và lịch lắp</h2>
    <p className="mt-2">Hẹn {clock.format(new Date(slot.startAt))} ngày {date.split('-').reverse().join('/')} với {slot.technicianName}. Mang máy tới cửa hàng đúng giờ, thợ sẽ kiểm tra trước khi thay.</p>
    <Button className="mt-4 h-12 text-base" onClick={onTrack}>Xem lịch hẹn</Button>
  </section>

  return <form onSubmit={submit} className="grid gap-4 rounded-xl bg-surface-container-low p-4 sm:p-5">
    {known.length ? <div className="shop-label"><span>Máy của bạn</span>
      <ModelPicker models={known} value={modelId} onChange={setModelId} label="Chọn model máy cần lắp" placeholder="Tìm trong các máy đã xác minh" className="shop-input"/></div>
      : <p>Linh kiện này chưa xác minh với model nào, nên chưa đặt lắp trực tiếp được. Gửi yêu cầu để thợ kiểm tra máy trước.</p>}
    {offerError && <Message error={offerError}/>}
    {offer && !offer.available && <p>{offer.reason}</p>}
    {(!known.length || offer && !offer.available) && <Button type="button" className="h-12 text-base justify-self-start" onClick={onRequestQuote}>Gửi yêu cầu báo giá</Button>}
    {offer?.available && <>
      <dl className="grid gap-1.5">
        <div className="flex justify-between gap-3"><dt>Linh kiện</dt><dd>{money(product.price)}</dd></div>
        <div className="flex justify-between gap-3"><dt>Công lắp</dt><dd>{money(offer.laborFee)}</dd></div>
        {offer.inspectionFee > 0 && <div className="flex justify-between gap-3"><dt>Phí kiểm tra</dt><dd>{money(offer.inspectionFee)}</dd></div>}
        <div className="flex justify-between gap-3 border-t border-outline-variant pt-2 text-lg font-bold"><dt>Tổng dự kiến</dt><dd>{money(product.price! + offer.laborFee + offer.inspectionFee)}</dd></div>
      </dl>
      <p className="text-on-surface-variant">Lắp tại {offer.providerName}, {shopAddress(offer)}. Trả tiền mặt sau khi lắp xong.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Ngày hẹn" type="date" value={date} min={day(0)} max={day(89)} required onChange={e => setDate(e.target.value)}/>
        <label className="shop-label">Giờ và kỹ thuật viên
          <select className="shop-input" required value={choice} disabled={!slots?.length} onChange={e => setChoice(e.target.value)}>
            <option value="">{!slots ? 'Đang tải giờ trống…' : slots.length ? 'Chọn giờ' : closed ? 'Cửa hàng nghỉ ngày này' : 'Hết giờ trống, chọn ngày khác'}</option>
            {slots?.map(s => <option key={id(s)} value={id(s)}>{clock.format(new Date(s.startAt))} – {clock.format(new Date(s.endAt))} · {s.technicianName}</option>)}
          </select></label>
        <Field label="Người liên hệ" value={contact.recipient} minLength={2} maxLength={100} required autoComplete="name" onChange={e => setContact(c => ({ ...c, recipient: e.target.value }))}/>
        <Field label="Số điện thoại" type="tel" value={contact.phone} pattern="(0|\+84)[0-9\s.\-]{9,14}" required autoComplete="tel" onChange={e => setContact(c => ({ ...c, phone: e.target.value }))}/>
        <Field label="Địa chỉ của bạn" value={contact.address} minLength={8} maxLength={300} required autoComplete="street-address" onChange={e => setContact(c => ({ ...c, address: e.target.value }))}/>
        <Field label="Tỉnh, thành phố" value={contact.city} minLength={2} maxLength={80} required autoComplete="address-level1" onChange={e => setContact(c => ({ ...c, city: e.target.value }))}/>
      </div>
      <Message error={error}/>
      <Button className="h-13 text-base" disabled={busy || (Boolean(shop.profile) && !slot)}>{!shop.profile ? 'Đăng nhập để đặt' : busy ? 'Đang đặt…' : 'Mua và đặt lịch lắp'}</Button>
    </>}
  </form>
}
