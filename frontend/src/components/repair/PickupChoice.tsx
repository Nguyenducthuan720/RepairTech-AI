import type { ReactNode } from 'react'
import { money } from '@/lib/shop-api'
import type { RepairShop } from '@/types/domain'

export type Place = { area: string; address: string }
/** Some shops already wrote the city in their street address. */
export const shopAddress = (s: { addressLine: string; city: string }) => s.addressLine.includes(s.city) ? s.addressLine : `${s.addressLine}, ${s.city}`
/** Said before booking, because it is owed even when the customer declines the repair (BR-105). */
export const feeText = (p: { fee: number; freeFrom: number | null }) => p.fee === 0 ? 'Miễn phí đi lại.'
  : `Phí ${money(p.fee)} mỗi lượt, lấy và trả là ${money(p.fee * 2)}.${p.freeFrom ? ` Miễn phí khi tiền sửa từ ${money(p.freeFrom)}.` : ''}`

/** The customer comes, or the shop fetches the device where it has staff for that (BR-103). */
export function PickupChoice({ shop, pickup, place, onPickup, onPlace }: {
  shop: RepairShop; pickup: boolean; place: Place; onPickup: (pickup: boolean) => void; onPlace: (place: Place) => void
}) {
  const offer = shop.pickup
  if (!offer?.areas.length) return <p className="text-on-surface-variant">Bạn mang máy tới {shopAddress(shop)}. Cửa hàng này chưa tới lấy máy tận nơi.</p>
  const option = (value: boolean, title: string, detail: ReactNode) => <label className="cursor-pointer">
    <input type="radio" name="bring" className="peer sr-only" checked={pickup === value} onChange={() => onPickup(value)}/>
    <span className="block h-full rounded-xl border border-outline-variant p-4 hover:border-primary peer-checked:border-primary peer-checked:bg-surface-container-low peer-checked:ring-1 peer-checked:ring-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">
      <strong>{title}</strong><span className="mt-1 block text-on-surface-variant">{detail}</span></span></label>
  return <>
    <fieldset className="grid gap-3 sm:grid-cols-2"><legend className="mb-2 font-semibold">Đưa máy tới cửa hàng bằng cách nào</legend>
      {option(false, 'Tôi mang máy tới', `${shopAddress(shop)}. Không mất phí.`)}
      {option(true, 'Cửa hàng tới lấy máy', feeText(offer))}
    </fieldset>
    {pickup && <div className="grid gap-4 sm:grid-cols-[14rem_1fr]">
      <label className="shop-label">Khu vực
        <select className="shop-input" required value={place.area} onChange={e => onPlace({ ...place, area: e.target.value })}>
          <option value="">Chọn khu vực</option>{offer.areas.map(a => <option key={a}>{a}</option>)}</select></label>
      <label className="shop-label">Số nhà, đường, phường
        <input className="shop-input" required minLength={5} maxLength={200} autoComplete="street-address" value={place.address}
          onChange={e => onPlace({ ...place, address: e.target.value })}/></label>
      <p className="text-sm text-on-surface-variant sm:col-span-2">Không có khu vực của bạn thì hãy tự mang máy tới. Cửa hàng gọi xác nhận trước khi đi. Không gặp thì hẹn lại, không mất phí.
        {offer.fee > 0 && ' Nghe báo giá xong mà không sửa, bạn vẫn trả phí đi lại, còn kiểm tra thì miễn phí.'}</p>
    </div>}
  </>
}
