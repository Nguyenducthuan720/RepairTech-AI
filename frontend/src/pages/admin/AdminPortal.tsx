import { useEffect, useState } from 'react'
import {
  BookOpenText, ClipboardList, Cpu, LayoutDashboard, PackageCheck, Scale, ShieldCheck, Store, Users, Wrench,
} from 'lucide-react'
import { adminApi, type AdminStats, type AiAdminMetrics } from '@/lib/admin-api'
import { ApiError, type Profile } from '@/lib/shop-api'
import { PortalShell } from '@/components/portal/PortalShell'
import { adminNoticeSection } from '@/lib/notices'
import { ADMIN_PATH } from '@/lib/routes'
import { Alert } from '@/components/portal/Primitives'
import { OverviewSection, type AdminSectionId } from '@/pages/admin/sections/OverviewSection'
import { ProvidersSection } from '@/pages/admin/sections/ProvidersSection'
import { ProductsSection } from '@/pages/admin/sections/ProductsSection'
import { OrdersRepairsSection } from '@/pages/admin/sections/OrdersRepairsSection'
import { UsersSection } from '@/pages/admin/sections/UsersSection'
import { AiKnowledgeSection } from '@/pages/admin/sections/AiKnowledgeSection'
import { CatalogCompatSection } from '@/pages/admin/sections/CatalogCompatSection'
import { WarrantiesSection } from '@/pages/admin/sections/WarrantiesSection'
import { DisputesSection } from '@/pages/admin/sections/DisputesSection'

type NavGroup = {
  heading: string
  items: {
    id: AdminSectionId
    label: string
    icon: typeof LayoutDashboard
    badge?: (stats: AdminStats | null) => number | undefined
  }[]
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: 'Tổng quan',
    items: [
      { id: 'overview', label: 'Bảng điều khiển', icon: LayoutDashboard },
    ],
  },
  {
    heading: 'Vận hành & Thương mại',
    items: [
      { id: 'providers', label: 'Cửa hàng & Bảng giá', icon: Store, badge: s => s?.providers.pending || undefined },
      { id: 'products', label: 'Kiểm duyệt linh kiện', icon: PackageCheck, badge: s => s?.products.pending || undefined },
      { id: 'orders', label: 'Đơn hàng & Sửa chữa', icon: ClipboardList },
      { id: 'warranties', label: 'Bảo hành', icon: ShieldCheck },
      { id: 'disputes', label: 'Khiếu nại', icon: Scale, badge: s => s?.openDisputes || undefined },
    ],
  },
  {
    heading: 'Trí tuệ nhân tạo & Dữ liệu',
    items: [
      { id: 'knowledge', label: 'Kho tri thức AI', icon: BookOpenText, badge: s => s?.knowledgeDocuments.draft || undefined },
      { id: 'catalog-compat', label: 'Thiết bị & Tương thích', icon: Wrench },
    ],
  },
  {
    heading: 'Hệ thống',
    items: [
      { id: 'users', label: 'Tài khoản & Phân quyền', icon: Users },
    ],
  },
]

/** Each section has an address, so refresh and Back keep the admin's place. */
const sectionFromAddress = (): AdminSectionId => {
  const id = new URLSearchParams(window.location.search).get('muc') ?? ''
  return NAV_GROUPS.flatMap(g => g.items).find(i => i.id === id)?.id ?? 'overview'
}
const address = (id: AdminSectionId) => ADMIN_PATH + (id === 'overview' ? '' : '?muc=' + id)

export function AdminPortal({
  profile,
  onSignOut,
}: {
  profile: Profile
  onSignOut: () => void
}) {
  const [section, setSection] = useState<AdminSectionId>(sectionFromAddress)
  const [refreshKey, setRefreshKey] = useState(0)
  const [stats, setStats] = useState<AdminStats | null>(null)
  const [aiMetrics, setAiMetrics] = useState<AiAdminMetrics | null>(null)
  const [bootLoading, setBootLoading] = useState(true)
  const [bootErr, setBootErr] = useState('')

  useEffect(() => {
    let active = true
    setBootLoading(true)
    setBootErr('')
    Promise.all([
      adminApi.stats(),
      adminApi.aiMetrics().catch(() => null),
    ])
      .then(([st, metrics]) => {
        if (!active) return
        setStats(st)
        setAiMetrics(metrics)
      })
      .catch(e => {
        if (active) setBootErr(e instanceof ApiError ? e.message : 'Không tải được dữ liệu tổng quan quản trị.')
      })
      .finally(() => { if (active) setBootLoading(false) })
    return () => { active = false }
  }, [refreshKey])

  useEffect(() => {
    window.history.replaceState(null, '', address(section))
    const onPop = () => setSection(sectionFromAddress())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const triggerRefresh = () => setRefreshKey(k => k + 1)
  const selectSection = (next: AdminSectionId) => {
    if (next !== section) window.history.pushState(null, '', address(next))
    setSection(next)
    window.scrollTo({ top: 0 })
  }

  return (
    <PortalShell
      brand={{ icon: Cpu, title: 'RepairTech Admin', subtitle: 'Quản trị hệ thống', className: 'border-outline-variant text-on-surface', iconClassName: 'bg-primary text-on-primary' }}
      area="Quản trị" navLabel="Danh mục quản trị" section={section} onSelect={selectSection}
      onNotice={notice => selectSection(adminNoticeSection(notice.kind))}
      groups={NAV_GROUPS.map(g => ({ ...g, items: g.items.map(i => ({ ...i, badge: i.badge?.(stats) })) }))}
      onRefresh={triggerRefresh} onSignOut={onSignOut} user={{ name: profile.fullName, detail: profile.email }}
    >
      {bootErr && <div className="mb-5"><Alert kind="error" message={bootErr} /></div>}

      {section === 'overview' && (
        <OverviewSection
          stats={stats}
          aiMetrics={aiMetrics}
          loading={bootLoading}
          refreshKey={refreshKey}
          onJump={selectSection}
        />
      )}
      {section === 'providers' && <ProvidersSection refreshKey={refreshKey} onGlobalRefresh={triggerRefresh} />}
      {section === 'products' && <ProductsSection refreshKey={refreshKey} onGlobalRefresh={triggerRefresh} />}
      {section === 'orders' && <OrdersRepairsSection refreshKey={refreshKey} onGlobalRefresh={triggerRefresh} />}
      {section === 'warranties' && <WarrantiesSection refreshKey={refreshKey} />}
      {section === 'disputes' && <DisputesSection refreshKey={refreshKey} onGlobalRefresh={triggerRefresh} />}
      {section === 'knowledge' && <AiKnowledgeSection refreshKey={refreshKey} onGlobalRefresh={triggerRefresh} />}
      {section === 'catalog-compat' && <CatalogCompatSection refreshKey={refreshKey} onGlobalRefresh={triggerRefresh} />}
      {section === 'users' && <UsersSection adminId={profile.id} refreshKey={refreshKey} onGlobalRefresh={triggerRefresh} />}
    </PortalShell>
  )
}
