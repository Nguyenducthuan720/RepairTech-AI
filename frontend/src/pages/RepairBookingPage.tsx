import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, servicesApi } from '@/lib/shop-api'
import type { DeviceModel, ServiceItem, ServiceTypeDef } from '@/types/domain'
import type { ShopController } from '@/hooks/useShop'
import { ServiceTypeSelector } from '@/components/repair/ServiceTypeSelector'
import { DeviceAndItemStep } from '@/components/repair/DeviceAndItemStep'
import { ScheduleAndContactStep } from '@/components/repair/ScheduleAndContactStep'
import { BookingEstimateSummary } from '@/components/repair/BookingEstimateSummary'

export function RepairBookingPage({
  models,
  shop,
}: {
  models: DeviceModel[]
  shop: ShopController
}) {
  const [types, setTypes] = useState<ServiceTypeDef[]>([])
  const [services, setServices] = useState<ServiceItem[]>([])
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
  const [createdId, setCreatedId] = useState('')

  useEffect(() => {
    servicesApi.types().then(setTypes).catch(() => {})
    servicesApi.list().then(res => setServices(res.items)).catch(() => {})
  }, [])

  const activeType = types.find(t => t.code === selectedType)
  const selectedService = services.find(s => s.id === selectedServiceId)

  async function handleBook(e: FormEvent) {
    e.preventDefault()
    if (!shop.profile) {
      shop.open('login')
      return
    }
    setBusy(true)
    setError('')
    setCreatedId('')
    const extraParts = [
      notes.trim(),
      addonCleaning ? 'Kèm yêu cầu vệ sinh quạt & thay keo tản nhiệt' : '',
      preferredDate ? `Thời gian dự kiến: ${preferredDate} (${preferredSlot})` : '',
      phone.trim() ? `SĐT: ${phone.trim()}` : '',
    ].filter(Boolean)

    try {
      const res = await servicesApi.book({
        serviceType: selectedType,
        servicePriceId: selectedServiceId || undefined,
        deviceModelId: modelId || undefined,
        deviceDescription: deviceDescription.trim(),
        city: city.trim(),
        notes: extraParts.join(' · ') || undefined,
      })
      setCreatedId(res.id)
      setNotes('')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể gửi yêu cầu dịch vụ.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-[1280px] w-full mx-auto px-6 py-8 flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-headline text-2xl sm:text-3xl font-bold text-on-surface">
          Đặt lịch sửa chữa, bảo trì &amp; Dự toán chi phí
        </h1>
        <p className="text-sm text-on-surface-variant">
          Chi phí hiển thị minh bạch theo bảng giá thực từ các đơn vị đã xác minh. Báo giá chính thức được lập sau kiểm tra thực tế.
        </p>
      </header>

      <form onSubmit={handleBook} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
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
            city={city}
            preferredDate={preferredDate}
            preferredSlot={preferredSlot}
            phone={phone}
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
          createdId={createdId}
        />
      </form>
    </div>
  )
}
