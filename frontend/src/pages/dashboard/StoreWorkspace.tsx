import { useEffect, useState } from 'react'
import { ApiError, call, money, repairApi, trackingApi, type OpeningHours } from '@/lib/shop-api'
import { QuoteForm } from '@/components/repair/QuoteForm'
import type { RepairOrderSummary, RepairRequestSummary } from '@/types/domain'
import { Button } from '@/components/ui/button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { ShopRating } from '@/components/repair/ShopRating'
import { SellerProducts } from '@/pages/dashboard/SellerProducts'
import { ServicePrices } from '@/pages/dashboard/ServicePrices'
import { ShopOrders, type SellerOrder } from '@/pages/dashboard/ShopOrders'
import { StoreProfile } from '@/pages/dashboard/StoreProfile'
import { WarrantyClaims } from '@/pages/dashboard/WarrantyClaims'
import { AdminAlert, AdminPanel, EmptyState, SkeletonRows, StatusBadge } from '@/pages/admin/components/AdminPrimitives'

type StoreStats = {
  providerId: string
  orders: { total: number; byStatus?: Record<string, number>; completedRevenueVnd: number }
  repairs: { total: number; byStatus?: Record<string, number>; completedRevenueVnd: number }
  serviceRating: { count: number; average: number | null }
  pendingWarrantyClaims: number
  lowStockAlerts: { id: string; name: string; sku: string; available: number }[]
}

export type ProviderDetail = {
  isSeller: boolean
  isServiceProvider: boolean
  returnPolicy: string | null
  specialties: string[]
  openingHours: Partial<OpeningHours>
  id: string
  name: string
  city: string
  addressLine: string
  technicians: { id: string; fullName: string; skills: string[] }[]
  servicePrices: {
    id: string
    categoryCode: string | null
    categoryName: string | null
    serviceName: string
    laborMin: number | null
    laborMax: number | null
    inspectionFee: number | null
  }[]
}

export function StoreWorkspace({
  providerId,
  owner,
  refreshKey,
  onRefresh,
}: {
  providerId: string
  owner: boolean
  refreshKey: number
  onRefresh: () => void
}) {
  const [stats, setStats] = useState<StoreStats | null>(null)
  const [detail, setDetail] = useState<ProviderDetail | null>(null)
  const [orders, setOrders] = useState<SellerOrder[]>([])
  const [requests, setRequests] = useState<RepairRequestSummary[]>([])
  const [repairs, setRepairs] = useState<RepairOrderSummary[]>([])
  const [tab, setTab] = useState<'work' | 'products' | 'warranty' | 'prices' | 'store'>('work')
  const [quoting, setQuoting] = useState('')
  const [busyId, setBusyId] = useState('')
  const [notice, setNotice] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    let active = true
    setErr('')
    Promise.all([
      call<StoreStats>(`providers/${providerId}/dashboard`),
      call<ProviderDetail>(`providers/${providerId}`).catch(() => null),
      call<SellerOrder[]>('seller/orders').catch(() => []),
      trackingApi.repairRequests().catch(() => []),
      trackingApi.repairOrders().catch(() => []),
    ])
      .then(([st, dt, ord, reqs, jobs]) => {
        if (!active) return
        setStats(st)
        setDetail(dt)
        // The API returns every shop this user belongs to.
        setOrders(ord.filter(o => o.providerId === providerId))
        setRequests(reqs.filter(r => r.recipients.some(p => p.providerId === providerId)))
        setRepairs(jobs.filter(j => j.providerId === providerId))
      })
      .catch(e => {
        if (active) setErr(e instanceof ApiError ? e.message : 'Không tải được dữ liệu cửa hàng.')
      })
    return () => { active = false }
  }, [providerId, refreshKey])

  async function act(id: string, work: () => Promise<unknown>, message: string) {
    setBusyId(id)
    setNotice('')
    setErr('')
    try {
      await work()
      setQuoting('')
      setNotice(message)
      onRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Chưa thực hiện được. Hãy thử lại.')
    } finally {
      setBusyId('')
    }
  }

  const dueInCash = repairs.filter(r => r.status === 'awaiting_settlement' && r.payment?.method === 'cash' && r.payment.status === 'unpaid')

  if (err && !stats) return <AdminAlert kind="error" message={err} />
  if (!stats) return <AdminPanel><SkeletonRows rows={5} /></AdminPanel>

  const summaryItems: [string, string | number][] = [
    ['Đơn linh kiện', stats.orders.total],
    ['Đơn sửa chữa', stats.repairs.total],
    ['Doanh thu linh kiện', money(stats.orders.completedRevenueVnd)],
    ['Doanh thu sửa chữa', money(stats.repairs.completedRevenueVnd)],
  ]

  return (
    <div className="flex flex-col gap-5">
      <AdminAlert kind="success" message={notice} />
      <AdminAlert kind="error" message={err} />

      <div role="group" aria-label="Khu vực quản lý" className="flex overflow-x-auto border-b border-outline-variant">
        {([['work', 'Đơn và yêu cầu'], ['products', 'Sản phẩm'], ['warranty', 'Bảo hành' + (stats.pendingWarrantyClaims ? ` (${stats.pendingWarrantyClaims})` : '')], ['prices', 'Bảng giá công'], ['store', 'Cửa hàng']] as const).map(([id, label]) =>
          <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}
            className="px-4 h-12 whitespace-nowrap font-medium text-on-surface-variant border-b-[3px] border-transparent hover:text-primary aria-pressed:text-primary aria-pressed:font-semibold aria-pressed:border-primary">{label}</button>)}
      </div>

      {tab === 'products' && <SellerProducts providerId={providerId} />}

      {tab === 'work' && <><dl className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-outline-variant bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden">
        {summaryItems.map(([label, value]) => (
          <div key={label} className="px-5 py-4">
            <dt className="text-xs font-medium text-on-surface-variant">{label}</dt>
            <dd className="mt-1 text-2xl font-bold text-primary tabular-nums">
              {typeof value === 'number' ? value.toLocaleString('vi-VN') : value}
            </dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-wrap gap-5 text-sm text-on-surface-variant bg-surface-container-lowest border border-outline-variant rounded-xl px-5 py-3.5">
        <span>Bảo hành chờ xử lý: <strong className="text-on-surface tabular-nums">{stats.pendingWarrantyClaims}</strong></span>
        <span>Đánh giá dịch vụ: <strong className="text-on-surface">{stats.serviceRating.count ? `${stats.serviceRating.average}/5 (${stats.serviceRating.count} lượt)` : 'Chưa có'}</strong></span>
        {detail && <span>Kỹ thuật viên: <strong className="text-on-surface">{detail.technicians.length}</strong> ({detail.city})</span>}
      </div>
      {stats.serviceRating.count > 0 && <AdminPanel title="Khách nói về dịch vụ sửa chữa"><div className="px-5 py-3"><ShopRating providerId={providerId} /></div></AdminPanel>}

      </>}

      {tab === 'warranty' && <WarrantyClaims providerId={providerId} onChanged={onRefresh} />}
      {tab === 'prices' && detail && <ServicePrices detail={detail} onChanged={onRefresh} />}
      {tab === 'store' && detail && <StoreProfile key={providerId} detail={detail} owner={owner} onChanged={onRefresh} />}

      {tab === 'work' && <><div className="grid gap-5">
        <ShopOrders orders={orders} onChanged={onRefresh} />

        <AdminPanel title={`Yêu cầu sửa chữa (${requests.length})`}>
          {requests.length === 0 ? (
            <EmptyState title="Chưa có yêu cầu sửa chữa" hint="Yêu cầu báo giá sửa chữa gửi tới cửa hàng sẽ hiển thị ở đây." />
          ) : (
            <ul className="divide-y divide-outline-variant/60">
              {requests.slice(0, 12).map(r => {
                const answer = r.recipients.find(p => p.providerId === providerId)?.status
                return (
                <li key={r.id} className="px-5 py-3.5 text-sm flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-on-surface">{r.deviceDescription} · {r.city}</p>
                    <p className="text-xs text-on-surface-variant mt-0.5 line-clamp-2">{r.symptoms}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {answer === 'declined' ? <StatusBadge status="rejected" label="Đã từ chối" /> : <StatusBadge status={r.status} />}
                    {answer !== 'declined' && ['requested', 'quoted'].includes(r.status) && !r.quotations.some(q => q.status === 'accepted' && new Date(q.expiresAt) > new Date()) && quoting !== r.id && (
                      <Button size="sm" variant="outline" onClick={() => setQuoting(r.id)}>{r.quotations.length ? 'Gửi báo giá mới' : 'Báo giá'}</Button>
                    )}
                  </div>
                  {quoting !== r.id && ['requested', 'quoted'].includes(r.status) && ['sent', 'received'].includes(answer ?? '') &&
                    <ConfirmAction label="Từ chối" confirmLabel="Từ chối yêu cầu" busy={busyId === r.id}
                      question="Khách sẽ được báo là cửa hàng không nhận máy này. Sau đó không báo giá lại được."
                      onConfirm={() => void act(r.id, () => repairApi.declineRequest(r.id, providerId), 'Đã từ chối yêu cầu.')} />}
                  {quoting === r.id && <QuoteForm mode="quote" busy={busyId === r.id} onCancel={() => setQuoting('')}
                    onSubmit={({ quote }) => void act(r.id, () => repairApi.sendQuote(r.id, providerId, quote!), 'Đã gửi báo giá cho khách.')}/>}
                </li>
              )})}
            </ul>
          )}
        </AdminPanel>
      </div>

      {dueInCash.length > 0 && <AdminPanel title={`Đơn sửa chờ thu tiền mặt (${dueInCash.length})`}>
        <ul className="divide-y divide-outline-variant/60">
          {dueInCash.map(r => <li key={r.id} className="px-5 py-3.5 text-sm flex flex-wrap items-center justify-between gap-3">
            <span><span className="font-mono text-xs font-semibold">#{r.id.slice(0, 8).toUpperCase()}</span> · <strong>{money(r.payment!.amount)}</strong></span>
            <Button size="sm" disabled={busyId === r.id}
              onClick={() => void act(r.id, () => repairApi.confirmCash(r.payment!.id), 'Đã ghi nhận thu tiền và hoàn tất đơn.')}>Đã thu đủ tiền</Button>
          </li>)}
        </ul>
      </AdminPanel>}

      <AdminPanel title={`Cảnh báo tồn kho thấp (${stats.lowStockAlerts.length} mã)`}>
        {stats.lowStockAlerts.length === 0 ? (
          <EmptyState title="Tồn kho ổn định" hint="Không có sản phẩm nào còn từ 2 đơn vị trở xuống." />
        ) : (
          <ul className="divide-y divide-outline-variant/60">
            {stats.lowStockAlerts.slice(0, 15).map(p => (
              <li key={p.id} className="px-5 py-3 text-sm flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium truncate">{p.name}</p>
                  <p className="font-mono text-xs text-on-surface-variant">{p.sku}</p>
                </div>
                <span className={p.available === 0 ? 'text-xs font-semibold text-error' : 'text-xs font-semibold text-tertiary tabular-nums'}>
                  {p.available === 0 ? 'Hết hàng' : `Còn ${p.available}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </AdminPanel></>}
    </div>
  )
}
