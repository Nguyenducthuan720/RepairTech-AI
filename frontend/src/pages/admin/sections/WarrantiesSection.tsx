import { useEffect, useState } from 'react'
import { ApiError, sellerApi, type WarrantyClaim } from '@/lib/shop-api'
import { outcomeLabels, showDay } from '@/lib/warranty'
import { ClaimSteps } from '@/components/tracking/ClaimSteps'
import { AdminAlert, AdminPanel, AdminSectionHeader, EmptyState, FilterChips, SkeletonRows } from '@/pages/admin/components/AdminPrimitives'
import { ClaimBadge } from '@/pages/dashboard/WarrantyClaims'

/** Read-only: the shop that sold the item answers. The administrator sees who is late. */
export function WarrantiesSection({ refreshKey }: { refreshKey: number }) {
  const [claims, setClaims] = useState<WarrantyClaim[]>()
  const [filter, setFilter] = useState<'late' | 'open' | 'all'>('all')
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setError('')
    sellerApi.warrantyClaims().then(rows => { if (active) setClaims(rows) })
      .catch(e => { if (active) setError(e instanceof ApiError ? e.message : 'Không tải được yêu cầu bảo hành.') })
    return () => { active = false }
  }, [refreshKey])
  const open = claims?.filter(c => ['pending', 'accepted', 'ready'].includes(c.status)) ?? []
  const late = open.filter(c => c.late)
  const shown = filter === 'late' ? late : filter === 'open' ? open : claims ?? []
  return <div className="space-y-6">
    <AdminSectionHeader title="Bảo hành" description="Theo dõi yêu cầu bảo hành ở mọi cửa hàng. Cửa hàng tự xử lý, bạn liên hệ khi họ trễ hẹn."/>
    <AdminAlert kind="error" message={error}/>
    <AdminPanel title={`Yêu cầu bảo hành (${shown.length})`} toolbar={claims && <FilterChips value={filter} onChange={setFilter} options={[
      { value: 'all', label: 'Tất cả', count: claims.length }, { value: 'open', label: 'Đang xử lý', count: open.length }, { value: 'late', label: 'Trễ hẹn', count: late.length }]}/>}>
      {!claims ? !error && <SkeletonRows rows={4}/> : !shown.length ? <EmptyState title="Không có yêu cầu nào" hint="Yêu cầu bảo hành khách gửi tới cửa hàng sẽ hiện ở đây."/>
        : <ul className="divide-y divide-outline-variant/60">{shown.map(c => <li key={c.id} className="px-5 py-4 text-sm">
          <p className="flex flex-wrap items-center gap-2"><strong className="text-base">{c.subject}</strong><ClaimBadge claim={c}/></p>
          <p className="mt-1 text-on-surface-variant">{c.shopName} · {c.warrantyCode} · Khách {c.customerName}{c.dueOn && ` · Hẹn trả ${showDay(c.dueOn)}`}{c.outcome && ` · ${outcomeLabels[c.outcome]}`}</p>
          <p className="mt-1">{c.description}</p>
          {c.steps.length > 0 && <details className="mt-1"><summary className="cursor-pointer py-1 font-medium text-primary">Xem quá trình xử lý</summary><ClaimSteps createdAt={c.createdAt} steps={c.steps}/></details>}
        </li>)}</ul>}
    </AdminPanel>
  </div>
}
