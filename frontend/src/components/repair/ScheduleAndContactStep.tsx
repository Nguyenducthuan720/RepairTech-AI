import type { ReactNode } from 'react'

export function ScheduleAndContactStep({
  visit,
  city,
  preferredDate,
  preferredSlot,
  phone,
  profilePhone,
  onCityChange,
  onDateChange,
  onSlotChange,
  onPhoneChange,
}: {
  /** Only when the customer brings the device in. */
  visit?: { askFirst: boolean; onAskFirst: (ask: boolean) => void; picker: ReactNode }
  city: string
  preferredDate: string
  preferredSlot: string
  phone: string
  profilePhone?: string | null
  onCityChange: (v: string) => void
  onDateChange: (v: string) => void
  onSlotChange: (v: string) => void
  onPhoneChange: (v: string) => void
}) {
  const picking = visit && !visit.askFirst
  return (
    <section className="bg-surface-container-lowest border border-outline-variant rounded-lg p-6 flex flex-col gap-4">
      <h2 className="font-headline text-lg font-bold text-on-surface">3. {picking ? 'Giờ mang máy tới' : 'Khu vực và thời gian'}</h2>
      {visit && <fieldset className="flex flex-wrap gap-x-8 gap-y-1">
        <legend className="sr-only">Cách hẹn</legend>
        {([[false, 'Chọn giờ ngay'], [true, 'Hỏi giá trước rồi mới hẹn']] as const).map(([ask, name]) => <label key={name} className="flex min-h-11 items-center gap-2.5">
          <input type="radio" name="booking" className="size-5 accent-primary" checked={visit.askFirst === ask} onChange={() => visit.onAskFirst(ask)}/>{name}</label>)}
      </fieldset>}
      {picking && visit.picker}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {!picking && <><label className="flex flex-col gap-1.5">
          <span className="font-label text-sm font-semibold text-on-surface">Ngày hẹn dự kiến</span>
          <input
            type="date"
            value={preferredDate}
            onChange={e => onDateChange(e.target.value)}
            className="w-full h-10 rounded border border-outline-variant bg-surface px-3 text-sm text-on-surface focus:border-primary focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="font-label text-sm font-semibold text-on-surface">Khung giờ ưu tiên (UTC+7)</span>
          <select
            value={preferredSlot}
            onChange={e => onSlotChange(e.target.value)}
            className="w-full h-10 rounded border border-outline-variant bg-surface px-3 text-sm text-on-surface focus:border-primary focus:outline-none"
          >
            <option value="09:00 – 10:30">09:00 – 10:30</option>
            <option value="10:30 – 12:00">10:30 – 12:00</option>
            <option value="14:00 – 15:30">14:00 – 15:30</option>
            <option value="16:00 – 17:30">16:00 – 17:30</option>
          </select>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="font-label text-sm font-semibold text-on-surface">Thành phố / Khu vực *</span>
          <input
            required
            type="text"
            value={city}
            onChange={e => onCityChange(e.target.value)}
            placeholder="TP. Hồ Chí Minh, Hà Nội, Đà Nẵng..."
            className="w-full h-10 rounded border border-outline-variant bg-surface px-3 text-sm text-on-surface focus:border-primary focus:outline-none"
          />
        </label></>}

        <label className="flex flex-col gap-1.5">
          <span className="font-label text-sm font-semibold text-on-surface">Số điện thoại liên hệ</span>
          <input
            type="tel"
            required
            autoComplete="tel"
            maxLength={16}
            pattern="\s*(0|\+84)[0-9 .\-]{9,14}\s*"
            title="Số điện thoại bắt đầu bằng 0 hoặc +84"
            value={phone}
            onChange={e => onPhoneChange(e.target.value)}
            placeholder="0901234567"
            className="w-full h-10 rounded border border-outline-variant bg-surface px-3 text-sm text-on-surface focus:border-primary focus:outline-none"
          />
          <span className="text-sm text-on-surface-variant">{profilePhone && phone.replace(/\D/g, '') !== profilePhone.replace(/\D/g, '')
            ? `Cửa hàng liên hệ số này. Tra cứu bảo hành vẫn dùng số trong hồ sơ: ${profilePhone}.`
            : 'Dùng để cửa hàng liên hệ và tra cứu bảo hành sau khi sửa.'}</span>
        </label>
      </div>
    </section>
  )
}
