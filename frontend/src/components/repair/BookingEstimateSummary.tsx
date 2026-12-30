import { CalendarCheck2, CheckCircle2, Info, ShieldCheck } from 'lucide-react'
import { money, type BookedVisit } from '@/lib/shop-api'
import { dayOf, hourOf } from '@/lib/visit-hours'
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
  created,
  visiting,
  shopName,
}: {
  activeType?: ServiceTypeDef
  selectedService?: ServiceItem
  addonCleaning: boolean
  loggedIn: boolean
  busy: boolean
  error: string
  created?: { id: string; visit: BookedVisit | null }
  /** The customer picked an hour, so the inspection comes first and costs nothing. */
  visiting: boolean
  shopName?: string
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
            <ShieldCheck size={13} /> Tạm tính
          </Badge>
        </header>

        <div className="flex flex-col gap-2 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-on-surface-variant">Đơn vị thực hiện</span>
            <span className="font-medium text-on-surface">
              {selectedService ? selectedService.provider.name : shopName ?? (visiting ? 'Chưa chọn cửa hàng' : 'Các cửa hàng phù hợp cùng khu vực')}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-on-surface-variant">Nhân công dự kiến</span>
            <span className="text-on-surface tabular-nums">
              {selectedService
                ? `${money(selectedService.laborMin)} – ${money(selectedService.laborMax)}`
                : 'Cần báo giá'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-on-surface-variant">Phí kiểm tra khi sửa</span>
            <span className="text-on-surface tabular-nums">
              {selectedService
                ? (selectedService.inspectionFee === 0 ? 'Miễn phí' : money(selectedService.inspectionFee))
                : visiting ? 'Miễn phí' : 'Theo báo giá cửa hàng'}
            </span>
          </div>
          {addonCleaning && (
            <div className="flex items-center justify-between">
              <span className="text-on-surface-variant">Yêu cầu vệ sinh và keo tản nhiệt</span>
              <span className="text-xs text-primary">Đính kèm trong báo giá</span>
            </div>
          )}
        </div>

        <div className="pt-3 border-t border-outline-variant flex items-center justify-between">
          <span className="font-title text-sm font-semibold text-on-surface">Khoảng dự kiến</span>
          <span className="font-headline text-xl font-bold text-primary tabular-nums">
            {selectedService
              ? `${money(selectedService.laborMin + selectedService.inspectionFee)} – ${money(selectedService.laborMax + selectedService.inspectionFee)}`
              : visiting ? 'Báo sau khi kiểm tra' : 'Chờ báo giá'}
          </span>
        </div>

        {activeType && activeType.recommendedChecklist.length > 0 && (
          <div className="rounded bg-surface p-3.5 border border-outline-variant/70 flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-primary">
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
            Kỹ thuật viên kiểm tra máy rồi gửi báo giá chính thức. Bạn không đồng ý sửa thì được miễn phí kiểm tra.
          </p>
        </div>

        {error && (
          <p role="alert" className="rounded bg-error-container text-on-error-container px-3 py-2 text-xs font-medium">
            {error}
          </p>
        )}

        <Button type="submit" disabled={busy} className="w-full h-11">
          <CalendarCheck2 size={18} />
          <span>{loggedIn ? (busy ? 'Đang gửi yêu cầu...' : visiting ? 'Giữ lịch mang máy tới' : 'Xác nhận gửi yêu cầu sửa chữa') : 'Đăng nhập để đặt lịch'}</span>
        </Button>

        {created && (
          <div role="status" className="rounded-lg bg-secondary-container text-on-secondary-container p-4">
            {created.visit ? <>
              <p>Đã giữ lịch. Mã hẹn của bạn</p>
              <p className="text-2xl font-bold tabular-nums">{created.visit.code}</p>
              <p className="mt-2"><strong>{hourOf(created.visit.startAt)}, {dayOf(created.visit.startAt)}</strong><br/>{created.visit.shop}, {created.visit.address}</p>
              <p className="mt-2 text-sm">Đọc mã này hoặc số điện thoại ở quầy. Bận thì đổi hoặc hủy trong mục Đơn hàng, không mất phí.</p>
            </> : <p className="font-semibold">Đã ghi nhận yêu cầu #{created.id.slice(0, 8).toUpperCase()}. Cửa hàng sẽ gửi báo giá để bạn duyệt rồi chọn giờ hẹn.</p>}
          </div>
        )}
      </article>
    </aside>
  )
}
