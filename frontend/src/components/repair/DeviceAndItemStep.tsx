import type { DeviceModel, ServiceItem } from '@/types/domain'
import { money } from '@/lib/shop-api'
import { ModelPicker } from '@/components/ui/ModelPicker'

export function DeviceAndItemStep({
  models,
  services,
  modelId,
  deviceDescription,
  selectedServiceId,
  addonCleaning,
  notes,
  onModelChange,
  onDeviceDescChange,
  onServiceChange,
  onAddonCleaningChange,
  onNotesChange,
}: {
  models: DeviceModel[]
  services: ServiceItem[]
  modelId: string
  deviceDescription: string
  selectedServiceId: string
  addonCleaning: boolean
  notes: string
  onModelChange: (v: string) => void
  onDeviceDescChange: (v: string) => void
  onServiceChange: (v: string) => void
  onAddonCleaningChange: (v: boolean) => void
  onNotesChange: (v: string) => void
}) {
  return (
    <section className="bg-surface-container-lowest border border-outline-variant rounded-lg p-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-headline text-lg font-bold text-on-surface">2. Thiết bị &amp; Hạng mục dịch vụ</h2>
        <span className="font-mono text-xs text-primary">Tương thích Laptop &amp; PC</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="flex flex-col gap-1.5">
          <span className="font-label text-sm font-semibold text-on-surface">Model thiết bị (nếu có)</span>
          <ModelPicker models={models} value={modelId} onChange={onModelChange}
            label="Model thiết bị" placeholder="Tìm theo mã máy, VD: Inspiron 3530"
            className="h-10 rounded border border-outline-variant bg-surface px-3 text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"/>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="font-label text-sm font-semibold text-on-surface">Tên máy / Cấu hình *</span>
          <input
            required
            type="text"
            value={deviceDescription}
            onChange={e => onDeviceDescChange(e.target.value)}
            placeholder="VD: Dell Inspiron 15 3511, ThinkPad T14, PC ATX..."
            className="w-full h-10 rounded border border-outline-variant bg-surface px-3 text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="font-label text-sm font-semibold text-on-surface">Gói dịch vụ từ cửa hàng đã xác minh</span>
        <select
          value={selectedServiceId}
          onChange={e => onServiceChange(e.target.value)}
          className="w-full h-10 rounded border border-outline-variant bg-surface px-3 text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
        >
          <option value="">Gửi yêu cầu nhận &amp; so sánh báo giá từ nhiều cửa hàng</option>
          {services.map(s => (
            <option key={s.id} value={s.id}>
              {s.serviceName} — {s.provider.name} ({money(s.laborMin)}–{money(s.laborMax)})
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="font-label text-sm font-semibold text-on-surface">Mô tả tình trạng &amp; yêu cầu chi tiết</span>
        <textarea
          rows={3}
          value={notes}
          onChange={e => onNotesChange(e.target.value)}
          placeholder="Triệu chứng gặp phải, yêu cầu giữ dữ liệu, tình trạng nguồn/pin..."
          className="w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
        />
      </label>

      <label className="flex items-center gap-2.5 text-sm text-on-surface cursor-pointer pt-1">
        <input
          type="checkbox"
          checked={addonCleaning}
          onChange={e => onAddonCleaningChange(e.target.checked)}
          className="rounded border-outline-variant text-primary focus:ring-primary"
        />
        <span>Đính kèm yêu cầu vệ sinh quạt, tra keo tản nhiệt &amp; kiểm tra pin/SSD (báo giá kèm trong phiếu)</span>
      </label>
    </section>
  )
}
