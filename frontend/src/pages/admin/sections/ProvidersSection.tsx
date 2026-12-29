import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Search, ShieldOff, Wrench, XCircle } from 'lucide-react'
import { adminApi, type AdminProvider, type AdminServicePrice } from '@/lib/admin-api'
import { ApiError, money } from '@/lib/shop-api'
import { Button } from '@/components/ui/button'
import {
  Alert, Panel, SectionHeader, EmptyState, FilterChips, formatDate, SkeletonRows, StatusBadge, partLabel,
} from '@/components/portal/Primitives'

type StatusFilter = 'all' | 'verified' | 'pending' | 'suspended' | 'rejected'

export function ProvidersSection({ refreshKey, onGlobalRefresh }: { refreshKey: number; onGlobalRefresh: () => void }) {
  const [providers, setProviders] = useState<AdminProvider[]>([])
  const [tariffs, setTariffs] = useState<AdminServicePrice[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [search, setSearch] = useState('')
  const [selectedProviderId, setSelectedProviderId] = useState<string>('')
  const [busyId, setBusyId] = useState('')
  const [notice, setNotice] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setErr('')
    Promise.all([
      adminApi.providers(),
      adminApi.servicePrices().catch(() => [] as AdminServicePrice[]),
    ])
      .then(([p, sp]) => {
        if (!active) return
        setProviders(p)
        setTariffs(sp)
        setSelectedProviderId(prev => prev || p[0]?.id || '')
      })
      .catch(e => {
        if (active) setErr(e instanceof ApiError ? e.message : 'Không tải được danh sách cửa hàng.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [refreshKey])

  const counts = useMemo(() => {
    const map: Record<StatusFilter, number> = { all: providers.length, verified: 0, pending: 0, suspended: 0, rejected: 0 }
    for (const p of providers) {
      if (p.status in map) map[p.status as StatusFilter] += 1
    }
    return map
  }, [providers])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return providers.filter(p => {
      if (filter !== 'all' && p.status !== filter) return false
      if (q && !`${p.name} ${p.city} ${p.addressLine}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [providers, filter, search])

  const selectedProvider = providers.find(p => p.id === selectedProviderId)
  const selectedTariffs = useMemo(
    () => tariffs.filter(t => t.providerId === selectedProviderId),
    [tariffs, selectedProviderId],
  )

  async function moderate(provider: AdminProvider, action: 'verify' | 'reject' | 'suspend') {
    setBusyId(provider.id)
    setNotice('')
    setErr('')
    try {
      await adminApi.moderateProvider(provider.id, action)
      const label = action === 'verify' ? 'xác minh' : action === 'suspend' ? 'tạm khóa' : 'từ chối'
      setNotice(`Đã ${label} đơn vị "${provider.name}".`)
      onGlobalRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không cập nhật được trạng thái cửa hàng.')
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Cửa hàng & Bảng giá công"
        description="Xác minh đối tác bán linh kiện/sửa chữa và rà soát bảng giá công niêm yết tại từng khu vực."
      />

      <Alert kind="success" message={notice} />
      <Alert kind="error" message={err} />

      <Panel
        title={`Danh sách đơn vị cung cấp (${filtered.length}/${providers.length})`}
        toolbar={
          <>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-outline" />
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Tìm tên cửa hàng, tỉnh/thành…"
                className="h-9 w-56 rounded-lg border border-outline-variant bg-white pl-8 pr-3 text-xs focus:border-primary focus:outline-none"
              />
            </div>
            <FilterChips
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'Tất cả', count: counts.all },
                { value: 'verified', label: 'Đã xác minh', count: counts.verified },
                { value: 'pending', label: 'Chờ duyệt', count: counts.pending },
                { value: 'suspended', label: 'Tạm khóa', count: counts.suspended },
              ]}
            />
          </>
        }
      >
        {loading ? (
          <SkeletonRows rows={5} />
        ) : filtered.length === 0 ? (
          <EmptyState title="Không tìm thấy cửa hàng phù hợp" hint="Thử đổi bộ lọc trạng thái hoặc từ khóa khu vực." />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="admin-table w-full text-sm border-collapse">
              <thead>
                <tr className="bg-surface-container-low text-left text-xs text-on-surface-variant border-b border-outline-variant">
                  <th className="py-2.5 px-5 font-semibold">Đơn vị / Địa chỉ</th>
                  <th className="py-2.5 px-4 font-semibold">Khu vực</th>
                  <th className="py-2.5 px-4 font-semibold">Loại hình</th>
                  <th className="py-2.5 px-4 font-semibold">Trạng thái</th>
                  <th className="py-2.5 px-4 font-semibold">Ngày tạo</th>
                  <th className="py-2.5 px-5 font-semibold text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/60">
                {filtered.map(p => {
                  const tariffCount = tariffs.filter(t => t.providerId === p.id).length
                  const isSelected = p.id === selectedProviderId
                  return (
                    <tr
                      key={p.id}
                      onClick={() => setSelectedProviderId(p.id)}
                      className={`cursor-pointer transition-colors ${isSelected ? 'bg-surface-container-low' : 'hover:bg-surface-container-low/50'}`}
                    >
                      <td className="py-3 px-5">
                        <p className="font-semibold text-on-surface">{p.name}</p>
                        <p className="text-xs text-on-surface-variant mt-0.5">{p.addressLine}</p>
                      </td>
                      <td data-label="Khu vực" className="py-3 px-4 whitespace-nowrap font-medium text-on-surface">{p.city}</td>
                      <td data-label="Loại hình" className="py-3 px-4">
                        <div className="flex flex-wrap gap-1 text-xs font-medium">
                          {p.isSeller && <span className="px-2 py-0.5 rounded whitespace-nowrap bg-surface-container text-on-surface">Bán linh kiện</span>}
                          {p.isServiceProvider && (
                            <span className="px-2 py-0.5 rounded whitespace-nowrap bg-surface-container text-primary">
                              Sửa chữa ({tariffCount} giá)
                            </span>
                          )}
                        </div>
                      </td>
                      <td data-label="Trạng thái" className="py-3 px-4"><StatusBadge status={p.status} /></td>
                      <td data-label="Ngày tạo" className="py-3 px-4 text-xs text-on-surface-variant tabular-nums whitespace-nowrap">{formatDate(p.createdAt)}</td>
                      <td className="py-3 px-5 text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1.5">
                          {p.status !== 'verified' && (
                            <Button size="sm" disabled={busyId === p.id} onClick={() => moderate(p, 'verify')}>
                              <CheckCircle2 size={13} /> Xác minh
                            </Button>
                          )}
                          {p.status === 'pending' && (
                            <Button size="sm" variant="ghost" disabled={busyId === p.id} onClick={() => moderate(p, 'reject')}>
                              <XCircle size={13} /> Từ chối
                            </Button>
                          )}
                          {p.status === 'verified' && (
                            <Button size="sm" variant="outline" disabled={busyId === p.id} onClick={() => moderate(p, 'suspend')}>
                              <ShieldOff size={13} /> Tạm khóa
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Selected Store Tariffs Inspector */}
      {selectedProvider && (
        <Panel
          title={`Bảng giá công sửa chữa — ${selectedProvider.name}`}
          subtitle={`${selectedProvider.city} · ${selectedTariffs.length} hạng mục niêm yết`}
          toolbar={<span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary"><Wrench size={14} /> Chọn dòng cửa hàng phía trên để đối chiếu</span>}
        >
          {selectedTariffs.length === 0 ? (
            <EmptyState title="Cửa hàng chưa có bảng giá công" hint="Đơn vị này chỉ bán linh kiện hoặc chưa khai báo khung giá dịch vụ sửa chữa." />
          ) : (
            <div className="relative overflow-x-auto">
              <table className="admin-table w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-surface-container-low text-left text-xs text-on-surface-variant border-b border-outline-variant">
                    <th className="py-2.5 px-5 font-semibold">Hạng mục dịch vụ</th>
                    <th className="py-2.5 px-4 font-semibold">Nhóm linh kiện</th>
                    <th className="py-2.5 px-4 font-semibold">Khung tiền công</th>
                    <th className="py-2.5 px-4 font-semibold">Phí kiểm tra</th>
                    <th className="py-2.5 px-5 font-semibold text-right">Duyệt giá</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/60">
                  {selectedTariffs.map(sp => (
                    <tr key={sp.id} className="hover:bg-surface-container-low/40">
                      <td className="py-2.5 px-5 font-medium text-on-surface">{sp.serviceName}</td>
                      <td data-label="Nhóm linh kiện" className="py-2.5 px-4 text-on-surface-variant">{sp.categoryCode ? partLabel(sp.categoryCode) : 'Dịch vụ riêng'}</td>
                      <td data-label="Khung tiền công" className="py-2.5 px-4 tabular-nums font-semibold text-primary whitespace-nowrap">
                        {money(sp.laborMin)} – {money(sp.laborMax)}
                      </td>
                      <td data-label="Phí kiểm tra" className="py-2.5 px-4 tabular-nums text-on-surface-variant">
                        {sp.inspectionFee ? money(sp.inspectionFee) : 'Miễn phí'}
                      </td>
                      <td data-label="Duyệt giá" className="py-2.5 px-5 text-right">
                        <StatusBadge status={sp.approved ? 'approved' : 'pending'} label={sp.approved ? 'Đã duyệt' : 'Chờ duyệt'} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </div>
  )
}
