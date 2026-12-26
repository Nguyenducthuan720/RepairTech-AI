import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { adminApi, type AdminDispute } from '@/lib/admin-api'
import { ApiError } from '@/lib/shop-api'
import { Button } from '@/components/ui/button'
import {
  AdminAlert, AdminPanel, AdminSectionHeader, EmptyState, FilterChips, formatDateTime, SkeletonRows, StatusBadge,
} from '@/pages/admin/components/AdminPrimitives'

type DisputeFilter = 'all' | 'open' | 'investigating' | 'resolved' | 'closed'

export function DisputesSection({ refreshKey, onGlobalRefresh }: { refreshKey: number; onGlobalRefresh: () => void }) {
  const [disputes, setDisputes] = useState<AdminDispute[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<DisputeFilter>('all')
  const [activeId, setActiveId] = useState('')
  const [nextStatus, setNextStatus] = useState<'investigating' | 'resolved' | 'closed'>('resolved')
  const [resolution, setResolution] = useState('')
  const [busyId, setBusyId] = useState('')
  const [notice, setNotice] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setErr('')
    adminApi.disputes()
      .then(rows => { if (active) setDisputes(rows) })
      .catch(e => { if (active) setErr(e instanceof ApiError ? e.message : 'Không tải được danh sách khiếu nại.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [refreshKey])

  const filtered = useMemo(
    () => (filter === 'all' ? disputes : disputes.filter(d => d.status === filter)),
    [disputes, filter],
  )

  async function handleResolve(e: FormEvent, id: string) {
    e.preventDefault()
    setBusyId(id)
    setNotice('')
    setErr('')
    try {
      await adminApi.resolveDispute(id, nextStatus, resolution)
      setNotice(`Đã cập nhật trạng thái khiếu nại #${id.slice(0, 8).toUpperCase()}.`)
      setActiveId('')
      setResolution('')
      onGlobalRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không cập nhật được khiếu nại.')
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Khiếu nại & Tranh chấp"
        description="Tiếp nhận, xác minh và ghi nhận phương án giải quyết tranh chấp đơn hàng hoặc dịch vụ sửa chữa."
      />

      <AdminAlert kind="success" message={notice} />
      <AdminAlert kind="error" message={err} />

      <AdminPanel
        title={`Danh sách khiếu nại (${filtered.length}/${disputes.length})`}
        toolbar={
          <FilterChips
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'Tất cả', count: disputes.length },
              { value: 'open', label: 'Mới mở', count: disputes.filter(d => d.status === 'open').length },
              { value: 'investigating', label: 'Đang xác minh', count: disputes.filter(d => d.status === 'investigating').length },
              { value: 'resolved', label: 'Đã giải quyết', count: disputes.filter(d => d.status === 'resolved').length },
              { value: 'closed', label: 'Đã đóng', count: disputes.filter(d => d.status === 'closed').length },
            ]}
          />
        }
      >
        {loading ? (
          <SkeletonRows rows={4} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="Không có khiếu nại tồn đọng"
            hint="Khi khách hàng mở tranh chấp cho đơn hàng linh kiện hoặc đơn sửa chữa, hồ sơ sẽ xuất hiện tại đây."
          />
        ) : (
          <div className="divide-y divide-outline-variant/60">
            {filtered.map(d => {
              const editing = activeId === d.id
              return (
                <div key={d.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold">#{d.id.slice(0, 8).toUpperCase()}</span>
                        <StatusBadge status={d.status} />
                        <span className="text-xs text-on-surface-variant">
                          {d.orderId ? `Đơn linh kiện #${d.orderId.slice(0, 8).toUpperCase()}` : `Đơn sửa #${d.repairOrderId?.slice(0, 8).toUpperCase()}`}
                        </span>
                        <span className="text-xs text-on-surface-variant tabular-nums">· {formatDateTime(d.createdAt)}</span>
                      </div>
                      {d.customerName && <p className="text-sm font-semibold">{d.customerName} <span className="font-normal text-on-surface-variant">{d.customerEmail}</span></p>}
                      <p className="text-sm text-on-surface">{d.description}</p>
                      {d.resolution && (
                        <p className="text-xs text-on-secondary-container bg-secondary-container/60 rounded-lg px-3 py-2">
                          <strong>Kết quả xử lý:</strong> {d.resolution}
                        </p>
                      )}
                    </div>
                    {['open', 'investigating'].includes(d.status) && <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setActiveId(editing ? '' : d.id)
                        setResolution('')
                        setNextStatus(d.status === 'open' ? 'investigating' : 'resolved')
                      }}
                    >
                      {editing ? 'Đóng' : 'Xử lý'}
                    </Button>}
                  </div>

                  {editing && (
                    <form onSubmit={e => handleResolve(e, d.id)} className="rounded-lg bg-surface-container-low border border-outline-variant p-4 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <label className="sm:col-span-4 flex flex-col gap-1 text-xs font-semibold">
                          Trạng thái mới
                          <select
                            value={nextStatus}
                            onChange={e => setNextStatus(e.target.value as 'investigating' | 'resolved' | 'closed')}
                            className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal"
                          >
                            {d.status === 'open' && <option value="investigating">Đang xác minh</option>}
                            <option value="resolved">Đã giải quyết</option>
                            <option value="closed">Đóng hồ sơ</option>
                          </select>
                        </label>
                        <label className="sm:col-span-8 flex flex-col gap-1 text-xs font-semibold">
                          Nội dung xử lý (gửi cho khách, kết quả cuối gửi cả cửa hàng)
                          <input
                            required
                            minLength={5}
                            maxLength={2000}
                            value={resolution}
                            onChange={e => setResolution(e.target.value)}
                            placeholder="VD: Đã xác nhận đổi linh kiện bảo hành miễn phí tại chi nhánh."
                            className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal"
                          />
                        </label>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button type="button" size="sm" variant="ghost" onClick={() => setActiveId('')}>Hủy</Button>
                        <Button type="submit" size="sm" disabled={busyId === d.id}>Lưu xử lý</Button>
                      </div>
                    </form>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </AdminPanel>
    </div>
  )
}
