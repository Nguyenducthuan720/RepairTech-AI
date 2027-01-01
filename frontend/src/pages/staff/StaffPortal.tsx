import { useEffect, useState } from 'react'
import { ShoppingBag, Wrench } from 'lucide-react'
import type { Notice, Profile } from '@/lib/shop-api'
import { PortalShell } from '@/components/portal/PortalShell'
import { Alert, Panel, SkeletonRows } from '@/components/portal/Primitives'
import { canManage, isTechnician } from '@/lib/shop-access'
import { menuFor, positionLabel, type StaffSectionId } from '@/pages/staff/positions'
import { useSchedule, useStoreData, waitingWork } from '@/pages/staff/useStaffData'
import { JobsSection, JobHistory, needsTechnician } from '@/pages/staff/sections/JobsSection'
import { OverviewSection } from '@/pages/staff/sections/OverviewSection'
import { OrdersSection } from '@/pages/staff/sections/OrdersSection'
import { RepairsSection } from '@/pages/staff/sections/RepairsSection'
import { TripsSection } from '@/pages/staff/sections/TripsSection'
import { WarrantySection } from '@/pages/staff/sections/WarrantySection'
import { ProductsSection } from '@/pages/staff/sections/ProductsSection'
import { StockSection } from '@/pages/staff/sections/StockSection'
import { PricesSection } from '@/pages/staff/sections/PricesSection'
import { StoreSection } from '@/pages/staff/sections/StoreSection'

/** The working area of a shop's people, apart from the storefront. The menu follows their position (BR-073). */
export function StaffPortal({ profile, tab, onTab, onNotice, onExit, onSignOut }: {
  profile: Profile
  tab?: string
  onTab: (tab: StaffSectionId) => void
  onNotice: (notice: Notice) => void
  onExit: () => void
  onSignOut: () => void
}) {
  const stores = profile.stores ?? []
  const [storeId, setStoreId] = useState(stores[0]?.providerId)
  const store = stores.find(s => s.providerId === storeId) ?? stores[0]
  const [refreshKey, setRefreshKey] = useState(0)
  const refresh = () => setRefreshKey(k => k + 1)
  // A new order appears without pressing refresh.
  useEffect(() => {
    window.addEventListener('notifications:arrived', refresh)
    return () => window.removeEventListener('notifications:arrived', refresh)
  }, [])

  const schedule = useSchedule(isTechnician(profile), refreshKey)
  const shop = useStoreData(store, refreshKey)
  const waiting = store && shop.data ? waitingWork(shop.data, store) : undefined
  const groups = menuFor(profile, store, {
    jobs: schedule.data?.appointments.filter(needsTechnician).length,
    orders: waiting?.orders, repairs: waiting?.repairs, trips: waiting?.trips, warranty: waiting?.warranty,
  })
  const allowed = groups.flatMap(g => g.items.map(i => i.id))
  const section = allowed.find(id => id === tab) ?? allowed[0]
  const jobs = section === 'jobs' || section === 'history'
  const { data, error } = jobs ? schedule : shop

  return (
    <PortalShell
      brand={{ icon: Wrench, title: store?.name ?? 'RepairTech AI', subtitle: 'Bảng điều hành',
        className: 'bg-board text-white border-board', iconClassName: 'bg-tag text-on-tag' }}
      area="Điều hành" navLabel="Danh mục công việc" groups={groups} section={section} onSelect={onTab} onNotice={onNotice}
      onRefresh={refresh} onSignOut={onSignOut}
      user={{ name: profile.fullName, detail: positionLabel(profile, store) }}
      extraLink={{ label: 'Về trang mua hàng', icon: ShoppingBag, onClick: onExit }}
      belowBrand={stores.length > 1 && <label className="block px-3 pt-4 text-xs font-semibold text-on-surface-variant">Cửa hàng đang làm việc
        <select className="shop-input mt-1" value={store?.providerId} onChange={e => setStoreId(e.target.value)}>
          {stores.map(s => <option key={s.providerId} value={s.providerId}>{s.name}</option>)}
        </select></label>}
    >
      {/* These sections open on a panel; the page still needs a name for screen readers. */}
      {!['overview', 'trips', 'jobs', 'history'].includes(section) && <h1 className="sr-only">{groups.flatMap(g => g.items).find(i => i.id === section)?.label}</h1>}
      {error && <div className="mb-5"><Alert kind="error" message={error} /></div>}
      {!data && !error && <Panel><SkeletonRows rows={5} /></Panel>}

      {schedule.data && section === 'jobs' && <JobsSection schedule={schedule.data} onChanged={refresh} />}
      {schedule.data && section === 'history' && <JobHistory jobs={schedule.data.history} />}

      {store && shop.data && waiting && <div key={store.providerId} className="contents">
        {section === 'overview' && <OverviewSection data={shop.data} waiting={waiting} store={store} onOpen={onTab} />}
        {section === 'orders' && <OrdersSection orders={shop.data.orders} manager={canManage(store)} onChanged={refresh} />}
        {section === 'repairs' && <RepairsSection providerId={store.providerId} requests={shop.data.requests} repairs={shop.data.repairs}
          manager={canManage(store)} onChanged={refresh} />}
        {section === 'trips' && <TripsSection providerId={store.providerId} repairs={shop.data.repairs} userId={profile.id}
          manager={canManage(store)} onChanged={refresh} />}
        {section === 'warranty' && <WarrantySection providerId={store.providerId} manager={canManage(store)} onChanged={refresh} />}
        {section === 'products' && (canManage(store) ? <ProductsSection providerId={store.providerId} />
          : <StockSection providerId={store.providerId} onChanged={refresh} />)}
        {section === 'prices' && <PricesSection detail={shop.data.detail} onChanged={refresh} />}
        {section === 'store' && <StoreSection detail={shop.data.detail} owner={store.memberRole === 'owner'} onChanged={refresh} />}
      </div>}
    </PortalShell>
  )
}
