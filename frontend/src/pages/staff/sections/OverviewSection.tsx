import { ArrowRight } from 'lucide-react'
import { money } from '@/lib/shop-api'
import type { ManagedStore } from '@/types/domain'
import { ShopRating } from '@/components/repair/ShopRating'
import { Panel, SectionHeader } from '@/components/portal/Primitives'
import { canManage } from '@/lib/shop-access'
import type { StaffSectionId } from '@/pages/staff/positions'
import type { StoreData, waitingWork } from '@/pages/staff/useStaffData'

/** Opens on what the shop still has to do; figures come after. */
export function OverviewSection({ data: { stats, detail }, waiting, store, onOpen }: {
  data: StoreData
  waiting: ReturnType<typeof waitingWork>
  store: ManagedStore
  onOpen: (id: StaffSectionId) => void
}) {
  const manager = canManage(store)
  const tasks: { id: StaffSectionId; label: string; count: number; hint: string }[] = [
    ...(store.isSeller ? [{ id: 'orders' as const, label: 'Đơn linh kiện cần xử lý', count: waiting.orders, hint: 'Xác nhận, đóng gói, giao hàng, trả hàng' }] : []),
    ...(store.isServiceProvider ? [{ id: 'repairs' as const, label: 'Việc sửa chữa đang chờ', count: waiting.repairs,
      hint: manager ? 'Gọi khách báo giá, giao máy, thu tiền' : 'Gọi khách báo giá và giờ trả máy' },
      { id: 'trips' as const, label: 'Chuyến lấy, trả máy', count: waiting.trips, hint: 'Gọi khách, phân người đi, mang máy trả' }] : []),
    { id: 'warranty', label: 'Yêu cầu bảo hành mới', count: waiting.warranty, hint: 'Quản lý duyệt và hẹn ngày trả' },
    ...(store.isSeller ? [{ id: 'products' as const, label: 'Mặt hàng sắp hết', count: waiting.lowStock, hint: 'Còn từ 2 sản phẩm trở xuống' }] : []),
  ]
  const due = tasks.filter(t => t.count), clear = tasks.filter(t => !t.count)
  const figures: [string, string][] = [
    ...(store.isSeller ? [['Tổng đơn linh kiện', stats.orders.total.toLocaleString('vi-VN')] as [string, string]] : []),
    ...(store.isServiceProvider ? [['Tổng đơn sửa chữa', stats.repairs.total.toLocaleString('vi-VN')] as [string, string]] : []),
    ...(store.isSeller && stats.orders.completedRevenueVnd != null ? [['Doanh thu linh kiện', money(stats.orders.completedRevenueVnd)] as [string, string]] : []),
    ...(store.isServiceProvider && stats.repairs.completedRevenueVnd != null ? [['Doanh thu sửa chữa', money(stats.repairs.completedRevenueVnd)] as [string, string]] : []),
    ...(store.isServiceProvider ? [['Đánh giá dịch vụ', stats.serviceRating.count ? `${stats.serviceRating.average}/5 (${stats.serviceRating.count} lượt)` : 'Chưa có'] as [string, string]] : []),
  ]
  return (
    <div className="grid gap-6">
      <SectionHeader title="Việc cần làm hôm nay" description={`${store.name}, ${detail.city}`} />
      <Panel>
        {due.length > 0 && <ul className="divide-y divide-outline-variant/60">
          {due.map(t => <li key={t.id}>
            <button type="button" onClick={() => onOpen(t.id)} className="flex w-full items-center gap-4 sm:gap-5 px-5 py-4 text-left hover:bg-surface-container-low transition-colors">
              <span className="min-w-10 text-3xl font-bold tabular-nums text-primary">{t.count.toLocaleString('vi-VN')}</span>
              <span className="min-w-0 flex-1"><span className="block font-semibold">{t.label}</span>
                <span className="block text-sm text-on-surface-variant">{t.hint}</span></span>
              <ArrowRight size={18} aria-hidden="true" className="shrink-0 text-primary" />
            </button>
          </li>)}
        </ul>}
        {clear.length > 0 && <p className={'px-5 py-4 text-sm text-on-surface-variant' + (due.length ? ' border-t border-outline-variant/60' : '')}>
          {due.length ? 'Không có việc chờ: ' : 'Đã xong hết việc: '}{clear.map(t => t.label.toLowerCase()).join(', ')}.</p>}
      </Panel>

      <Panel title="Số liệu cửa hàng">
        <dl className="grid gap-x-6 gap-y-4 p-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {figures.map(([label, value]) => <div key={label}>
            <dt className="text-sm text-on-surface-variant">{label}</dt><dd className="mt-0.5 text-lg font-bold tabular-nums">{value}</dd></div>)}
        </dl>
      </Panel>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        {stats.lowStockAlerts.length > 0 && <Panel title="Mặt hàng sắp hết">
            <ul className="divide-y divide-outline-variant/60">
              {stats.lowStockAlerts.slice(0, 8).map(p => <li key={p.id} className="px-5 py-3 text-sm flex items-center justify-between gap-3">
                <div className="min-w-0"><p className="font-medium line-clamp-2">{p.name}</p><p className="text-xs text-on-surface-variant">{p.sku}</p></div>
                <span className={'shrink-0 font-semibold ' + (p.available ? 'text-tertiary' : 'text-error')}>{p.available ? `Còn ${p.available}` : 'Hết hàng'}</span>
              </li>)}
            </ul>
        </Panel>}
        {stats.serviceRating.count > 0 && <Panel title="Khách nói về dịch vụ sửa chữa"><div className="px-5 py-3"><ShopRating providerId={store.providerId} /></div></Panel>}
      </div>
    </div>
  )
}
