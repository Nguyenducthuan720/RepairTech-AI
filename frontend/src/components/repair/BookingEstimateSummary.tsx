import { CalendarCheck2, CheckCircle2, Info, ShieldCheck } from 'lucide-react'
import { money } from '@/lib/shop-api'
import type { ServiceItem, ServiceTypeDef } from '@/types/domain'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/button'

export function BookingEstimateSummary({
  activeType,
  selectedService,
  addonCleaning,
  loggedIn,
  busy,
  error,
  createdId,
}: {
  activeType?: ServiceTypeDef
  selectedService?: ServiceItem
  addonCleaning: boolean
  loggedIn: boolean
  busy: boolean
  error: string
  createdId: string
}) {
  return (
    <aside className="lg:col-span-5 lg:sticky lg:top-24">
      <article className="bg-surface-container-lowest border border-outline-variant rounded-lg p-6 flex flex-col gap-4 shadow-md">
        <header className="flex items-start justify-between gap-3 pb-4 border-b border-outline-variant">
          <div className="flex flex-col gap-1">
            <h2 className="font-headline text-lg font-bold text-on-surface">Bảng ước tính dịch vụ</h2>
            <p className="text-sm text-on-surface-variant">
              {selectedService ? selectedService.serviceName : (activeType?.name ?? 'Yêu cầu báo giá dịch vụ')}
            </p>
          </div>
          <Badge variant="success">
            <ShieldCheck size={13} /> Minh bạch
          </Badge>
        </header>

        <div className="flex flex-col gap-2 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-on-surface-variant">Đơn vị thực hiện</span>
            <span className="font-medium text-on-surface">
              {selectedService ? selectedService.provider.name : 'Các cửa hàng phù hợp cùng khu vực'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-on-surface-variant">Nhân công dự kiến</span>
            <span className="font-mono text-on-surface tabular-nums">
              {selectedService
                ? `${money(selectedService.laborMin)} – ${money(selectedService.laborMax)}`
                : 'Cần báo giá'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-on-surface-variant">Phí kiểm tra công bố</span>
            <span className="font-mono text-on-surface tabular-nums">
              {selectedService
                ? (selectedService.inspectionFee === 0 ? 'Miễn phí' : money(selectedService.inspectionFee))
                : 'Theo báo giá cửa hàng'}
            </span>
          </div>
          {addonCleaning && (
            <div className="flex items-center justify-between">
              <span className="text-on-surface-variant">Yêu cầu vệ sinh &amp; keo tản nhiệt</span>
              <span className="font-mono text-xs text-primary">Đính kèm trong báo giá</span>
            </div>
          )}
        </div>

        <div className="pt-3 border-t border-outline-variant flex items-center justify-between">
          <span className="font-title text-sm font-semibold text-on-surface">Khoảng dự kiến</span>
          <span className="font-headline text-xl font-bold text-primary tabular-nums">
            {selectedService
              ? `${money(selectedService.laborMin + selectedService.inspectionFee)} – ${money(selectedService.laborMax + selectedService.inspectionFee)}`
              : 'Chờ báo giá'}
          </span>
        </div>

        {activeType && activeType.recommendedChecklist.length > 0 && (
          <div className="rounded bg-surface p-3.5 border border-outline-variant/70 flex flex-col gap-1.5">
            <span className="font-mono text-[11px] font-semibold text-primary">
              CHECKLIST · {activeType.code}
            </span>
            {activeType.recommendedChecklist.map(step => (
              <div key={step} className="flex items-start gap-1.5 text-xs text-on-surface-variant">
                <CheckCircle2 size={13} className="text-secondary shrink-0 mt-0.5" />
                <span>{step}</span>
              </div>
            ))}
          </div>
        )}

        <div className="p-3 rounded bg-surface-container-low text-on-surface flex items-start gap-2.5">
          <Info size={16} className="text-primary shrink-0 mt-0.5" />
          <p className="text-xs text-on-surface-variant">
            Kỹ thuật viên kiểm tra trực tiếp và lập báo giá chính thức. Mọi chi phí phát sinh chỉ thực hiện sau khi bạn duyệt.
          </p>
        </div>

        {error && (
          <p role="alert" className="rounded bg-error-container text-on-error-container px-3 py-2 text-xs font-medium">
            {error}
          </p>
        )}

        <Button type="submit" disabled={busy} className="w-full h-11">
          <CalendarCheck2 size={18} />
          <span>{loggedIn ? (busy ? 'Đang gửi yêu cầu...' : 'Xác nhận gửi yêu cầu sửa chữa') : 'Đăng nhập để đặt lịch'}</span>
        </Button>

        {createdId && (
          <div className="rounded bg-secondary-container text-on-secondary-container p-3 text-xs font-semibold text-center">
            Đã ghi nhận yêu cầu #{createdId.slice(0, 8)}! Cửa hàng sẽ gửi báo giá để bạn duyệt và chốt lịch hẹn.
          </div>
        )}
      </article>
    </aside>
  )
}
