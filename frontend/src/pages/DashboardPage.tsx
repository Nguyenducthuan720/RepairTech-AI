import { useEffect, useState } from 'react'
import { ArrowLeft, CalendarClock, RefreshCw, Store } from 'lucide-react'
import type { Profile } from '@/lib/shop-api'
import { Button } from '@/components/ui/button'
import { StoreWorkspace } from '@/pages/dashboard/StoreWorkspace'
import { TechnicianWorkspace } from '@/pages/dashboard/TechnicianWorkspace'

export function DashboardPage({
  profile,
  onExitToStore,
}: {
  profile: Profile
  onExitToStore: () => void
}) {
  const operatorViews = [
    ...(profile.roles?.includes('technician')
      ? [{ id: 'technician', label: 'Kỹ thuật viên', icon: CalendarClock, providerId: '', owner: false }]
      : []),
    ...(profile.stores ?? []).map(store => ({
      id: 'store:' + store.providerId,
      label: store.name,
      icon: Store,
      providerId: store.providerId,
      owner: store.memberRole === 'owner',
    })),
  ]

  const [selectedOperator, setSelectedOperator] = useState('')
  const [refresh, setRefresh] = useState(0)
  // A new order appears without pressing refresh.
  useEffect(() => {
    const reload = () => setRefresh(r => r + 1)
    window.addEventListener('notifications:arrived', reload)
    return () => window.removeEventListener('notifications:arrived', reload)
  }, [])
  const current = operatorViews.find(v => v.id === selectedOperator) ?? operatorViews[0]

  if (!current) {
    return (
      <div className="mx-auto max-w-[1280px] px-4 sm:px-6 py-10 space-y-4">
        <p className="rounded-xl bg-surface-container-lowest border border-outline-variant p-6 text-sm text-on-surface-variant">
          Tài khoản hiện chưa có quyền xem bảng điều hành cửa hàng hoặc kỹ thuật viên.
        </p>
        <Button variant="outline" onClick={onExitToStore}>
          <ArrowLeft size={15} /> Quay về trang chủ
        </Button>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-[1280px] px-4 sm:px-6 py-8 flex flex-col gap-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.02em] text-on-surface">Bảng điều hành</h1>
          <p className="text-sm text-on-surface-variant mt-1">
            Đăng nhập với {profile.fullName} ({profile.email})
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setRefresh(r => r + 1)}>
            <RefreshCw size={15} /> Làm mới
          </Button>
          <Button variant="ghost" size="sm" onClick={onExitToStore}>
            <ArrowLeft size={15} /> Về cửa hàng
          </Button>
        </div>
      </div>

      {operatorViews.length > 1 && (
        <nav aria-label="Chọn bảng điều hành" className="flex flex-wrap gap-2">
          {operatorViews.map(({ id, label, icon: Icon }) => (
            <Button
              key={id}
              size="sm"
              variant={id === current.id ? 'default' : 'outline'}
              aria-pressed={id === current.id}
              onClick={() => setSelectedOperator(id)}
            >
              <Icon size={15} /><span className="truncate">{label}</span>
            </Button>
          ))}
        </nav>
      )}

      {current.id === 'technician' && (
        <TechnicianWorkspace refreshKey={refresh} onRefresh={() => setRefresh(r => r + 1)} />
      )}
      {current.id.startsWith('store:') && (
        <StoreWorkspace
          key={current.providerId}
          providerId={current.providerId}
          owner={current.owner}
          refreshKey={refresh}
          onRefresh={() => setRefresh(r => r + 1)}
        />
      )}
    </div>
  )
}
