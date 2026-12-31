import {
  Building2, CalendarClock, ClipboardList, Gauge, History, Package, ShieldCheck, Tags, Truck, Wrench,
} from 'lucide-react'
import type { PortalNavGroup } from '@/components/portal/PortalShell'
import type { Profile } from '@/lib/shop-api'
import { canManage, isTechnician } from '@/lib/shop-access'
import type { ManagedStore } from '@/types/domain'

export type StaffSectionId =
  | 'jobs' | 'history' | 'overview' | 'orders' | 'repairs' | 'trips' | 'warranty' | 'products' | 'prices' | 'store'

const POSITIONS: Record<string, string> = { owner: 'Chủ cửa hàng', manager: 'Quản lý', staff: 'Nhân viên' }

export const positionLabel = (profile: Profile, store?: ManagedStore) => [
  store && (POSITIONS[store.memberRole] ?? store.memberRole), isTechnician(profile) && 'Kỹ thuật viên',
].filter(Boolean).join(', ')

/** The menu holds only what this position may do, so nobody opens a page that then refuses them. */
export function menuFor(profile: Profile, store?: ManagedStore, badges: Partial<Record<StaffSectionId, number>> = {}) {
  const groups: PortalNavGroup<StaffSectionId>[] = []
  if (isTechnician(profile)) {
    groups.push({ heading: 'Việc của tôi', items: [
      { id: 'jobs', label: 'Ca được giao', icon: CalendarClock },
      { id: 'history', label: 'Đã làm xong', icon: History },
    ] })
  }
  if (store) {
    const manager = canManage(store)
    groups.push({ heading: 'Công việc cửa hàng', items: [
      { id: 'overview', label: 'Hôm nay', icon: Gauge },
      ...(store.isSeller ? [{ id: 'orders' as const, label: 'Đơn linh kiện', icon: ClipboardList }] : []),
      ...(store.isServiceProvider ? [{ id: 'repairs' as const, label: 'Sửa chữa', icon: Wrench }, { id: 'trips' as const, label: 'Lấy, trả máy', icon: Truck }] : []),
      { id: 'warranty', label: 'Bảo hành', icon: ShieldCheck },
      ...(store.isSeller ? [{ id: 'products' as const, label: manager ? 'Sản phẩm' : 'Tồn kho', icon: Package }] : []),
    ] })
    if (manager) {
      groups.push({ heading: 'Quản lý cửa hàng', items: [
        ...(store.isServiceProvider ? [{ id: 'prices' as const, label: 'Bảng giá công', icon: Tags }] : []),
        { id: 'store', label: 'Thông tin và nhân sự', icon: Building2 },
      ] })
    }
  }
  return groups.map(g => ({ ...g, items: g.items.map(i => ({ ...i, badge: badges[i.id] })) }))
}
