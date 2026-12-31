import { useEffect, useMemo, useState } from 'react'
import { adminApi, type AdminOrder, type AdminRepairOrder } from '@/lib/admin-api'
import { ApiError, money } from '@/lib/shop-api'
import { RefundForm } from '@/components/shop/RefundForm'
import { Button } from '@/components/ui/button'
import { RefundsPanel } from '@/pages/admin/sections/RefundsPanel'
import {
  Alert, Panel, SectionHeader, EmptyState, FilterChips, formatDateTime, SkeletonRows, StatusBadge,
} from '@/components/portal/Primitives'

type Tab = 'orders' | 'repairs' | 'refunds'

export function OrdersRepairsSection({ refreshKey, onGlobalRefresh }: { refreshKey: number; onGlobalRefresh: () => void }) {
  const [tab, setTab] = useState<Tab>('orders')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [orders, setOrders] = useState<AdminOrder[]>([])
  const [repairs, setRepairs] = useState<AdminRepairOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [refunding, setRefunding] = useState<AdminOrder>()
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setErr('')
    Promise.all([adminApi.orders(), adminApi.repairOrders()])
      .then(([o, r]) => {
        if (!active) return
        setOrders(o)
        setRepairs(r)
      })
      .catch(e => {
        if (active) setErr(e instanceof ApiError ? e.message : 'Không tải được dữ liệu đơn hàng.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [refreshKey])

  const filteredOrders = useMemo(
    () => (statusFilter === 'all' ? orders : orders.filter(o => o.status === statusFilter)),
    [orders, statusFilter],
  )
  const filteredRepairs = useMemo(
    () => (statusFilter === 'all' ? repairs : repairs.filter(r => r.status === statusFilter)),
    [repairs, statusFilter],
  )

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Đơn hàng, sửa chữa và hoàn tiền"
        description="Theo dõi đơn của mọi cửa hàng và xác nhận các phiếu hoàn tiền."
      />

      <Alert kind="error" message={err} />

      <FilterChips value={tab} onChange={v => { setTab(v); setStatusFilter('all'); setRefunding(undefined); setNotice('') }} options={[
        { value: 'orders', label: 'Đơn linh kiện', count: orders.length },
        { value: 'repairs', label: 'Đơn sửa chữa', count: repairs.length },
        { value: 'refunds', label: 'Hoàn tiền' },
      ]} />
      <Alert kind="success" message={notice} />
      {refunding?.payment && <Panel title={`Hoàn tiền đơn #${refunding.id.slice(0, 8).toUpperCase()}`} subtitle="Dùng khi một lần thanh toán gồm nhiều cửa hàng.">
        <RefundForm key={refunding.id} paymentId={refunding.payment.id} onCancel={() => setRefunding(undefined)}
          onDone={() => { setRefunding(undefined); setNotice('Đã lập phiếu. Mở mục Hoàn tiền để xác nhận sau khi chuyển.'); onGlobalRefresh() }} />
      </Panel>}

      {tab === 'refunds' ? <RefundsPanel refreshKey={refreshKey} onChanged={onGlobalRefresh} /> : <Panel
        title={tab === 'orders' ? `Đơn mua linh kiện (${filteredOrders.length})` : `Đơn dịch vụ sửa chữa (${filteredRepairs.length})`}
        toolbar={
          <>
            <select
              aria-label="Lọc theo trạng thái"
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-medium"
            >
              <option value="all">Tất cả trạng thái</option>
              {tab === 'orders' ? (
                <>
                  <option value="pending">Chờ xác nhận</option>
                  <option value="confirmed">Đã xác nhận</option>
                  <option value="processing">Đang đóng gói</option>
                  <option value="shipping">Đang giao</option>
                  <option value="delivered">Đã giao</option>
                  <option value="completed">Hoàn tất</option>
                  <option value="delivery_failed">Giao không thành công</option>
                  <option value="return_requested">Khách xin trả hàng</option>
                  <option value="returned">Đã trả hàng</option>
                  <option value="cancelled">Đã hủy</option>
                </>
              ) : (
                <>
                  <option value="scheduled">Đã đặt lịch</option>
                  <option value="inspecting">Đang kiểm tra</option>
                  <option value="repairing">Đang sửa chữa</option>
                  <option value="testing">Đang kiểm thử</option>
                  <option value="collected">Đang mang máy về</option>
                  <option value="awaiting_acceptance">Chờ giao máy</option>
                  <option value="completed">Hoàn tất</option>
                  <option value="cancelled">Đã hủy</option>
                </>
              )}
            </select>
          </>
        }
      >
        {loading ? (
          <SkeletonRows rows={6} />
        ) : tab === 'orders' ? (
          filteredOrders.length === 0 ? (
            <EmptyState title="Chưa có đơn linh kiện nào" hint="Đơn hàng phát sinh từ giỏ hàng hoặc quy trình đặt hàng AI sẽ hiển thị tại đây." />
          ) : (
            <div className="relative overflow-x-auto">
              <table className="admin-table w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-surface-container-low text-left text-xs text-on-surface-variant border-b border-outline-variant">
                    <th className="py-2.5 px-5 font-semibold">Mã đơn</th>
                    <th className="py-2.5 px-4 font-semibold">Khách hàng</th>
                    <th className="py-2.5 px-4 font-semibold">Cửa hàng</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Tổng tiền</th>
                    <th className="py-2.5 px-4 font-semibold">Trạng thái</th>
                    <th className="py-2.5 px-5 font-semibold text-right">Thời gian tạo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/60">
                  {filteredOrders.map(o => (
                    <tr key={o.id} className="hover:bg-surface-container-low/40">
                      <td className="py-3 px-5 font-mono text-xs font-semibold">#{o.id.slice(0, 8).toUpperCase()}</td>
                      <td data-label="Khách hàng" className="py-3 px-4">
                        <p className="font-medium text-on-surface">{o.customerName}</p>
                        <p className="text-xs text-on-surface-variant">{o.customerEmail}</p>
                      </td>
                      <td data-label="Cửa hàng" className="py-3 px-4 text-xs">
                        <p className="font-medium text-on-surface">{o.sellerName}</p>
                        <p className="text-on-surface-variant">{o.sellerCity} · {o.itemCount} mặt hàng</p>
                      </td>
                      <td data-label="Tổng tiền" className="py-3 px-4 text-right font-semibold text-primary tabular-nums whitespace-nowrap">{money(o.total)}</td>
                      <td data-label="Trạng thái" className="py-3 px-4">
                        <StatusBadge status={o.status} label={o.status === 'pending' ? 'Chờ xác nhận' : undefined} />
                        {o.status === 'returned' && ['paid', 'refund_pending'].includes(o.payment?.status ?? '')
                          && <Button size="sm" variant="link" className="px-1" onClick={() => { setRefunding(o); setNotice('') }}>Hoàn tiền</Button>}
                      </td>
                      <td data-label="Thời gian tạo" className="py-3 px-5 text-right text-xs text-on-surface-variant tabular-nums whitespace-nowrap">
                        {formatDateTime(o.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredRepairs.length === 0 ? (
          <EmptyState title="Chưa có đơn sửa chữa nào" hint="Lịch khách đặt và máy nhận tại quầy sẽ hiện ở đây." />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="admin-table w-full text-sm border-collapse">
              <thead>
                <tr className="bg-surface-container-low text-left text-xs text-on-surface-variant border-b border-outline-variant">
                  <th className="py-2.5 px-5 font-semibold">Mã đơn / Thiết bị</th>
                  <th className="py-2.5 px-4 font-semibold">Khách hàng</th>
                  <th className="py-2.5 px-4 font-semibold">Chi nhánh · KTV</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Tổng cuối</th>
                  <th className="py-2.5 px-4 font-semibold">Trạng thái</th>
                  <th className="py-2.5 px-5 font-semibold text-right">Thời gian tạo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/60">
                {filteredRepairs.map(r => (
                  <tr key={r.id} className="hover:bg-surface-container-low/40">
                    <td className="py-3 px-5">
                      <p className="font-mono text-xs font-semibold">#{r.id.slice(0, 8).toUpperCase()}</p>
                      <p className="text-xs text-on-surface-variant mt-0.5 max-w-xs truncate">{r.deviceDescription}</p>
                    </td>
                    <td data-label="Khách hàng" className="py-3 px-4">
                      <p className="font-medium text-on-surface">{r.customerName}</p>
                      <p className="text-xs text-on-surface-variant">{r.customerEmail}</p>
                    </td>
                    <td data-label="Chi nhánh · KTV" className="py-3 px-4 text-xs">
                      <p className="font-medium text-on-surface">{r.providerName}</p>
                      <p className="text-on-surface-variant">{r.city} · KTV: {r.technicianName ?? 'Chưa gán'}</p>
                    </td>
                    <td data-label="Tổng cuối" className="py-3 px-4 text-right font-semibold text-primary tabular-nums whitespace-nowrap">{money(r.finalTotal)}</td>
                    <td data-label="Trạng thái" className="py-3 px-4"><StatusBadge status={r.status} /></td>
                    <td data-label="Thời gian tạo" className="py-3 px-5 text-right text-xs text-on-surface-variant tabular-nums whitespace-nowrap">
                      {formatDateTime(r.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>}
    </div>
  )
}
