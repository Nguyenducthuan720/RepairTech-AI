import { useEffect, useState } from 'react'
import {
  BookOpenText, ClipboardList, Cpu, LayoutDashboard, LogOut, Menu, PackageCheck,
  RefreshCw, Scale, ShieldCheck, Store, Users, Wrench, X,
} from 'lucide-react'
import { adminApi, type AdminStats, type AiAdminMetrics } from '@/lib/admin-api'
import { ApiError, type Profile } from '@/lib/shop-api'
import { Button } from '@/components/ui/button'
import { NotificationBell } from '@/components/layout/NotificationBell'
import { cn } from '@/lib/utils'
import { ADMIN_PATH } from '@/lib/routes'
import { AdminAlert } from '@/pages/admin/components/AdminPrimitives'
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

const SECTION_LABELS: Record<AdminSectionId, string> = {
  overview: 'Bảng điều khiển',
  providers: 'Cửa hàng & Bảng giá',
  products: 'Kiểm duyệt linh kiện',
  orders: 'Đơn hàng & Sửa chữa',
  warranties: 'Bảo hành',
  disputes: 'Khiếu nại',
  knowledge: 'Kho tri thức AI',
  'catalog-compat': 'Thiết bị & Tương thích',
  users: 'Tài khoản & Phân quyền',
}

/** Each section has an address, so refresh and Back keep the admin's place. */
const sectionFromAddress = (): AdminSectionId => {
  const id = new URLSearchParams(window.location.search).get('muc') ?? ''
  return id in SECTION_LABELS ? id as AdminSectionId : 'overview'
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
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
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
    const onPop = () => { setSection(sectionFromAddress()); setMobileNavOpen(false) }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const triggerRefresh = () => setRefreshKey(k => k + 1)
  const selectSection = (next: AdminSectionId) => {
    if (next !== section) window.history.pushState(null, '', address(next))
    setSection(next)
    setMobileNavOpen(false)
    window.scrollTo({ top: 0 })
  }

  const sidebarContent = (
    <div className="flex flex-col h-full">
      {/* Brand header */}
      <div className="h-16 px-4 border-b border-outline-variant flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-primary text-on-primary shrink-0">
            <Cpu size={17} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold tracking-[-0.02em] text-on-surface truncate">RepairTech Admin</p>
            <p className="text-xs text-on-surface-variant truncate">Quản trị hệ thống</p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Đóng thanh điều hướng"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden grid size-11 place-items-center rounded-lg text-on-surface-variant hover:bg-surface-container"
        >
          <X size={18} />
        </button>
      </div>

      {/* Navigation groups */}
      <nav aria-label="Danh mục quản trị" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {NAV_GROUPS.map(group => (
          <div key={group.heading} className="space-y-1">
            <p className="px-2.5 text-xs font-semibold text-on-surface-variant">{group.heading}</p>
            {group.items.map(item => {
              const Icon = item.icon
              const active = section === item.id
              const badgeCount = item.badge?.(stats)
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => selectSection(item.id)}
                  className={cn(
                    'w-full flex items-center justify-between gap-2 px-2.5 min-h-11 rounded-lg text-sm font-medium transition-colors',
                    active
                      ? 'bg-primary text-on-primary font-semibold'
                      : 'text-on-surface hover:bg-surface-container',
                  )}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon size={16} className="shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {badgeCount != null && badgeCount > 0 && (
                    <span
                      className={cn(
                        'px-1.5 py-0.5 rounded-full text-xs font-semibold tabular-nums shrink-0',
                        active
                          ? 'bg-white/20 text-on-primary'
                          : 'bg-tertiary-container text-on-tertiary-container',
                      )}
                    >
                      {badgeCount > 999 ? '999+' : badgeCount}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        ))}
      </nav>

      {/* Footer user card + logout */}
      <div className="p-3 border-t border-outline-variant space-y-2 shrink-0 bg-surface-container-low/60">
        <div className="px-2.5 py-2 rounded-lg bg-surface-container-lowest border border-outline-variant">
          <p className="text-xs font-semibold text-on-surface truncate">{profile.fullName}</p>
          <p className="text-xs text-on-surface-variant truncate">{profile.email}</p>
        </div>
        <Button variant="outline" className="h-11 w-full justify-start text-error border-error/30 hover:border-error hover:text-error" onClick={onSignOut}>
          <LogOut size={14} /> Đăng xuất
        </Button>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen flex bg-surface text-on-surface">
      {/* Desktop persistent left rail */}
      <aside className="hidden lg:block w-64 shrink-0 bg-surface-container-low border-r border-outline-variant sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/40" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-surface-container-low border-r border-outline-variant h-full">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact sticky top utility bar */}
        <header className="sticky top-0 z-20 h-16 bg-surface-container-lowest border-b border-outline-variant px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Mở danh mục quản trị"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden inline-flex items-center justify-center size-11 rounded-lg border border-outline-variant text-on-surface hover:bg-surface-container-low"
            >
              <Menu size={18} />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-on-surface-variant hidden sm:inline">Quản trị</span>
              <span className="text-outline hidden sm:inline">/</span>
              <span className="font-semibold text-on-surface truncate">{SECTION_LABELS[section]}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <NotificationBell className="relative inline-flex items-center justify-center size-11 rounded-lg border border-outline-variant text-on-surface hover:bg-surface-container-low" />
            <Button variant="outline" className="h-11" aria-label="Làm mới" onClick={triggerRefresh}>
              <RefreshCw size={14} /> <span className="hidden sm:inline">Làm mới</span>
            </Button>
          </div>
        </header>

        {/* Active management module */}
        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {bootErr && <div className="mb-5"><AdminAlert kind="error" message={bootErr} /></div>}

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
        </main>
      </div>
    </div>
  )
}
