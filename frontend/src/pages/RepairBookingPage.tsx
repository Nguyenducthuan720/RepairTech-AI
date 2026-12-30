import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, servicesApi, type BookedVisit } from '@/lib/shop-api'
import type { DeviceModel, RepairShop, ServiceItem, ServiceTypeDef } from '@/types/domain'
import type { ShopController } from '@/hooks/useShop'
import { ServiceTypeSelector } from '@/components/repair/ServiceTypeSelector'
import { DeviceAndItemStep } from '@/components/repair/DeviceAndItemStep'
import { ScheduleAndContactStep } from '@/components/repair/ScheduleAndContactStep'
import { VisitTime } from '@/components/repair/VisitTime'
import { shopIn } from '@/lib/visit-hours'
import { BookingEstimateSummary } from '@/components/repair/BookingEstimateSummary'
import { RepairFlow } from '@/components/repair/RepairFlow'
import { ServicePriceTable } from '@/components/repair/ServicePriceTable'
import { ServiceScope, type Channel } from '@/components/repair/ServiceScope'

export function RepairBookingPage({
  models,
  shop,
  onLookup,
}: {
  models: DeviceModel[]
  shop: ShopController
  onLookup: (query?: string) => void
}) {
  const [types, setTypes] = useState<ServiceTypeDef[]>([])
  const [services, setServices] = useState<ServiceItem[]>([])
  const [shops, setShops] = useState<RepairShop[]>([])
  const [channel, setChannel] = useState<Channel>({ mode: 'at_store', address: '', serial: '' })
  const [selectedType, setSelectedType] = useState<ServiceTypeDef['code']>('MAINTENANCE')
  const [selectedServiceId, setSelectedServiceId] = useState('')
  const [modelId, setModelId] = useState('')
  const [deviceDescription, setDeviceDescription] = useState('')
  const [city, setCity] = useState('TP. Hồ Chí Minh')
  const [preferredDate, setPreferredDate] = useState(() => new Date(Date.now() + 86400000).toISOString().slice(0, 10))
  const [preferredSlot, setPreferredSlot] = useState('10:30 – 12:00')
  const [phone, setPhone] = useState('')
  const [addonCleaning, setAddonCleaning] = useState(false)
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<{ id: string; visit: BookedVisit | null }>()
  // Bringing the device in books an hour at once. Asking for a price first, or a home visit, waits for the shop (BR-086).
  const [askFirst, setAskFirst] = useState(false)
  const [shopId, setShopId] = useState('')
  const [visitAt, setVisitAt] = useState('')
  const [taken, setTaken] = useState(0)

  useEffect(() => {
    servicesApi.types().then(setTypes).catch(() => {})
    servicesApi.shops().then(setShops).catch(() => {})
    servicesApi.list(new URLSearchParams({ pageSize: '100' })).then(res => setServices(res.items)).catch(() => {})
  }, [])

  useEffect(() => {
    if (shop.profile?.phone) setPhone(current => current || shop.profile!.phone!)
  }, [shop.profile?.id])

  const activeType = types.find(t => t.code === selectedType)
  const selectedService = services.find(s => s.id === selectedServiceId)
  const visiting = channel.mode === 'at_store' && !askFirst
  const visitShopId = selectedService?.provider.id ?? shopId

  async function handleBook(e: FormEvent) {
    e.preventDefault()
    if (!shop.profile) {
      shop.open('login')
      return
    }
    setBusy(true)
    setError('')
    setCreated(undefined)
    const extraParts = [
      notes.trim(),
      addonCleaning ? 'Kèm yêu cầu vệ sinh quạt & thay keo tản nhiệt' : '',
      !visiting && preferredDate ? `Thời gian dự kiến: ${preferredDate} (${preferredSlot})` : '',
      phone.trim() ? `SĐT: ${phone.replace(/[^\d+]/g, '')}` : '',
    ].filter(Boolean)

    try {
      const res = await servicesApi.book({
        serviceType: selectedType,
        servicePriceId: selectedServiceId || undefined,
        deviceModelId: modelId || undefined,
        deviceDescription: deviceDescription.trim(),
        city: visiting ? shops.find(s => s.id === visitShopId)?.city ?? city.trim() : city.trim(),
        ...(visiting ? { providerIds: [visitShopId], visitAt } : {}),
        notes: extraParts.join(' · ') || undefined,
        contactPhone: phone.replace(/[^\d+]/g, ''),
        serviceMode: channel.mode,
        visitAddress: channel.mode === 'on_site' ? channel.address.trim() : undefined,
        position: channel.mode === 'on_site' ? channel.position : undefined,
        serialNumber: channel.serial.trim() || undefined,
      })
      setCreated(res)
      if (res.visit) setTaken(n => n + 1)
      if (!shop.profile.phone) void shop.reload().catch(() => {})
      setNotes('')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể gửi yêu cầu dịch vụ.')
      if (visiting && err instanceof ApiError && err.status === 409) setTaken(n => n + 1)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-9 flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="shop-title">
          Dịch vụ sửa chữa
        </h1>
        <p className="text-sm text-on-surface-variant">
          Chọn giờ rồi mang máy tới cửa hàng, hoặc gọi kỹ thuật viên tới tận nơi. Không đặt trước vẫn mang máy tới được. Không sửa thì miễn phí kiểm tra.
        </p>
      </header>

      <form onSubmit={handleBook} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-12"><ServiceScope value={channel} onChange={setChannel} onWarranty={onLookup} shops={shops}/></div>
        <div className="lg:col-span-7 flex flex-col gap-6">
          <ServiceTypeSelector
            types={types}
            selected={selectedType}
            onSelect={code => { setSelectedType(code); setSelectedServiceId('') }}
          />
          <DeviceAndItemStep
            models={models}
            services={services}
            modelId={modelId}
            deviceDescription={deviceDescription}
            selectedServiceId={selectedServiceId}
            addonCleaning={addonCleaning}
            notes={notes}
            onModelChange={id => {
              setModelId(id)
              const m = models.find(item => item.id === id)
              if (m && !deviceDescription) setDeviceDescription(`${m.brand} ${m.model}`)
            }}
            onDeviceDescChange={setDeviceDescription}
            onServiceChange={setSelectedServiceId}
            onAddonCleaningChange={setAddonCleaning}
            onNotesChange={setNotes}
          />
          <ScheduleAndContactStep
            visit={channel.mode === 'at_store' ? {
              askFirst, onAskFirst: ask => { setAskFirst(ask); const near = shopIn(shops, city); if (!ask && !shopId && near) setShopId(near.id) },
              picker: <VisitTime shops={shops} providerId={visitShopId} fixed={Boolean(selectedService)} value={visitAt}
                onShop={id => { setShopId(id); const at = shops.find(s => s.id === id); if (at) setCity(at.city) }} onChange={setVisitAt} refresh={taken}/>,
            } : undefined}
            city={city}
            preferredDate={preferredDate}
            preferredSlot={preferredSlot}
            phone={phone}
            profilePhone={shop.profile?.phone}
            onCityChange={setCity}
            onDateChange={setPreferredDate}
            onSlotChange={setPreferredSlot}
            onPhoneChange={setPhone}
          />
        </div>

        <BookingEstimateSummary
          activeType={activeType}
          selectedService={selectedService}
          addonCleaning={addonCleaning}
          loggedIn={Boolean(shop.profile)}
          busy={busy}
          error={error}
          created={created}
          visiting={visiting}
          shopName={visiting ? shops.find(s => s.id === visitShopId)?.name : undefined}
        />
      </form>

      <div className="mt-6"><ServicePriceTable services={services}/></div>

      <section className="mt-6">
        <h2 className="shop-heading">Quy trình sửa chữa</h2>
        <div className="mt-6"><RepairFlow /></div>
        <h2 className="shop-heading mt-10">Trước khi mang máy tới</h2>
        <ul className="mt-3 list-disc pl-5 space-y-1.5 text-on-surface-variant">
          <li>Sao lưu dữ liệu quan trọng, vì sửa ổ cứng hoặc cài lại máy có thể làm mất dữ liệu.</li>
          <li>Mang theo sạc và phụ kiện liên quan tới lỗi.</li>
          <li>Máy còn bảo hành thì <button type="button" className="font-semibold text-primary underline underline-offset-4" onClick={() => onLookup()}>tra cứu phiếu</button> trước, vì lỗi thuộc bảo hành có thể được sửa miễn phí.</li>
        </ul>
      </section>
    </div>
  )
}
