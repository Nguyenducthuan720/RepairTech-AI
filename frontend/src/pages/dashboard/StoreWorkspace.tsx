import { useEffect, useState, type FormEvent } from 'react'
import { Wrench } from 'lucide-react'
import { ApiError, call, money, repairApi, trackingApi } from '@/lib/shop-api'
import { QuoteForm } from '@/components/repair/QuoteForm'
import type { RepairOrderSummary, RepairRequestSummary } from '@/types/domain'
import { Button } from '@/components/ui/button'
import { SellerProducts } from '@/pages/dashboard/SellerProducts'
import { AdminAlert, AdminPanel, EmptyState, formatDate, SkeletonRows, StatusBadge } from '@/pages/admin/components/AdminPrimitives'

type StoreStats = {
  providerId: string
  orders: { total: number; byStatus?: Record<string, number>; completedRevenueVnd: number }
  repairs: { total: number; byStatus?: Record<string, number>; completedRevenueVnd: number }
  serviceRating: { count: number; average: number | null }
  pendingWarrantyClaims: number
  lowStockAlerts: { id: string; name: string; sku: string; available: number }[]
}

type ProviderDetail = {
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

type SellerOrder = {
  id: string
  providerId: string
  status: string
  total?: number
  createdAt: string
  payment: { method: string; status: string } | null
}

const NEXT_ORDER_STATUS: Record<string, { next: string; label: string }> = {
  pending: { next: 'confirmed', label: 'Xác nhận đơn' },
  confirmed: { next: 'processing', label: 'Đóng gói' },
  processing: { next: 'shipping', label: 'Giao vận chuyển' },
  shipping: { next: 'delivered', label: 'Xác nhận đã giao' },
}

export function StoreWorkspace({
  providerId,
  refreshKey,
  onRefresh,
}: {
  providerId: string
  refreshKey: number
  onRefresh: () => void
}) {
  const [stats, setStats] = useState<StoreStats | null>(null)
  const [detail, setDetail] = useState<ProviderDetail | null>(null)
  const [orders, setOrders] = useState<SellerOrder[]>([])
  const [requests, setRequests] = useState<RepairRequestSummary[]>([])
  const [repairs, setRepairs] = useState<RepairOrderSummary[]>([])
  const [tab, setTab] = useState<'work' | 'products' | 'prices'>('work')
  const [quoting, setQuoting] = useState('')
  const [busyId, setBusyId] = useState('')
  const [notice, setNotice] = useState('')
  const [err, setErr] = useState('')
  const [newName, setNewName] = useState('')
  const [newMin, setNewMin] = useState('200000')
  const [newMax, setNewMax] = useState('350000')
  const [newInsp, setNewInsp] = useState('0')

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

  async function advanceOrder(orderId: string, nextStatus: string) {
    setBusyId(orderId)
    setNotice('')
    setErr('')
    try {
      await call(`seller/orders/${orderId}/status`, 'POST', { status: nextStatus })
      setNotice(`Đã cập nhật đơn #${orderId.slice(0, 8).toUpperCase()}.`)
      onRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không cập nhật được trạng thái đơn hàng.')
    } finally {
      setBusyId('')
    }
  }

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

  async function handleAddTariff(e: FormEvent) {
    e.preventDefault()
    if (!newName.trim()) return
    setBusyId('add-tariff')
    setNotice('')
    setErr('')
    try {
      await call(`providers/${providerId}/service-prices`, 'POST', {
        serviceName: newName.trim(),
        laborMin: Number(newMin),
        laborMax: Number(newMax),
        inspectionFee: Number(newInsp),
        sourceRef: 'Bảng giá do cửa hàng nhập',
      })
      setNewName('')
      setNotice('Đã thêm hạng mục bảng giá công sửa chữa cho cửa hàng.')
      onRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không thêm được bảng giá.')
    } finally {
      setBusyId('')
    }
  }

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
        {([['work', 'Đơn và yêu cầu'], ['products', 'Sản phẩm'], ['prices', 'Bảng giá công']] as const).map(([id, label]) =>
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

      </>}

      {tab === 'prices' && <AdminPanel
        title={`Bảng giá công sửa chữa (${detail?.servicePrices.length ?? 0} hạng mục)`}
        subtitle={detail?.addressLine}
        toolbar={<span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary"><Wrench size={14} /> Giá công áp dụng trực tiếp</span>}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-surface-container-low text-left text-xs text-on-surface-variant border-b border-outline-variant">
                <th className="py-2.5 px-4 font-semibold">Hạng mục dịch vụ</th>
                <th className="py-2.5 px-4 font-semibold">Nhóm</th>
                <th className="py-2.5 px-4 font-semibold">Khung tiền công</th>
                <th className="py-2.5 px-4 font-semibold">Phí kiểm tra</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/60">
              {(detail?.servicePrices ?? []).map(sp => (
                <tr key={sp.id} className="hover:bg-surface-container-low/50">
                  <td className="py-2.5 px-4 font-medium">{sp.serviceName}</td>
                  <td className="py-2.5 px-4 font-mono text-xs text-on-surface-variant">{sp.categoryCode ?? 'DICH_VU_LE'}</td>
                  <td className="py-2.5 px-4 tabular-nums font-semibold text-primary whitespace-nowrap">
                    {money(sp.laborMin)} – {money(sp.laborMax)}
                  </td>
                  <td className="py-2.5 px-4 tabular-nums text-on-surface-variant">
                    {sp.inspectionFee ? money(sp.inspectionFee) : 'Miễn phí'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <form onSubmit={handleAddTariff} className="p-4 border-t border-outline-variant bg-surface-container-low grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
          <label className="sm:col-span-5 text-xs font-semibold flex flex-col gap-1">
            Thêm hạng mục mới
            <input required value={newName} onChange={e => setNewName(e.target.value)} placeholder="VD: Thay bản lề laptop gaming"
              className="h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal" />
          </label>
          <label className="sm:col-span-2 text-xs font-semibold flex flex-col gap-1">
            Công tối thiểu
            <input type="number" min={0} step={10000} value={newMin} onChange={e => setNewMin(e.target.value)}
              className="h-11 rounded-lg border border-slate-300 bg-white px-2.5 text-sm tabular-nums font-normal" />
          </label>
          <label className="sm:col-span-2 text-xs font-semibold flex flex-col gap-1">
            Công tối đa
            <input type="number" min={0} step={10000} value={newMax} onChange={e => setNewMax(e.target.value)}
              className="h-11 rounded-lg border border-slate-300 bg-white px-2.5 text-sm tabular-nums font-normal" />
          </label>
          <label className="sm:col-span-1 text-xs font-semibold flex flex-col gap-1">
            Kiểm tra
            <input type="number" min={0} step={10000} value={newInsp} onChange={e => setNewInsp(e.target.value)}
              className="h-11 rounded-lg border border-slate-300 bg-white px-2 text-sm tabular-nums font-normal" />
          </label>
          <div className="sm:col-span-2">
            <Button type="submit" size="sm" className="w-full h-11" disabled={busyId === 'add-tariff'}>Thêm giá</Button>
          </div>
        </form>
      </AdminPanel>}

      {tab === 'work' && <><div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <AdminPanel title={`Đơn linh kiện cửa hàng (${orders.length})`}>
          {orders.length === 0 ? (
            <EmptyState title="Chưa có đơn linh kiện" hint="Đơn đặt mua linh kiện thuộc cửa hàng sẽ xuất hiện tại đây." />
          ) : (
            <ul className="divide-y divide-outline-variant/60">
              {orders.slice(0, 12).map(o => {
                // An online order is confirmed by the payment gateway, not by the shop.
                const step = o.status === 'pending' && o.payment?.method !== 'cod' ? undefined : NEXT_ORDER_STATUS[o.status]
                return (
                  <li key={o.id} className="flex flex-wrap gap-3 justify-between items-center px-5 py-3.5 text-sm">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-xs">#{o.id.slice(0, 8).toUpperCase()}</span>
                        <StatusBadge status={o.status} />
                      </div>
                      <p className="text-xs text-on-surface-variant mt-1">
                        {formatDate(o.createdAt)}{o.total != null ? ` · ${money(o.total)}` : ''}
                      </p>
                    </div>
                    {step && (
                      <Button size="sm" variant="outline" disabled={busyId === o.id} onClick={() => advanceOrder(o.id, step.next)}>
                        {step.label}
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </AdminPanel>

        <AdminPanel title={`Yêu cầu sửa chữa (${requests.length})`}>
          {requests.length === 0 ? (
            <EmptyState title="Chưa có yêu cầu sửa chữa" hint="Yêu cầu báo giá sửa chữa gửi tới cửa hàng sẽ hiển thị ở đây." />
          ) : (
            <ul className="divide-y divide-outline-variant/60">
              {requests.slice(0, 12).map(r => (
                <li key={r.id} className="px-5 py-3.5 text-sm flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-on-surface">{r.deviceDescription} · {r.city}</p>
                    <p className="text-xs text-on-surface-variant mt-0.5 line-clamp-2">{r.symptoms}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={r.status} />
                    {['requested', 'quoted'].includes(r.status) && !r.quotations.some(q => q.status === 'accepted') && quoting !== r.id && (
                      <Button size="sm" variant="outline" onClick={() => setQuoting(r.id)}>{r.quotations.length ? 'Gửi báo giá mới' : 'Báo giá'}</Button>
                    )}
                  </div>
                  {quoting === r.id && <QuoteForm mode="quote" busy={busyId === r.id} onCancel={() => setQuoting('')}
                    onSubmit={({ quote }) => void act(r.id, () => repairApi.sendQuote(r.id, providerId, quote!), 'Đã gửi báo giá cho khách.')}/>}
                </li>
              ))}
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
