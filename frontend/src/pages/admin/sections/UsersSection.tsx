import { useEffect, useMemo, useState } from 'react'
import { Lock, Search, Unlock } from 'lucide-react'
import { adminApi, type AdminUser } from '@/lib/admin-api'
import { ApiError } from '@/lib/shop-api'
import { Button } from '@/components/ui/button'
import {
  AdminAlert, AdminPanel, AdminSectionHeader, EmptyState, FilterChips, formatDate, SkeletonRows, StatusBadge,
} from '@/pages/admin/components/AdminPrimitives'

type StatusFilter = 'all' | 'active' | 'locked' | 'archived'

const ROLE_LABELS: Record<string, string> = {
  admin: 'Quản trị viên',
  seller: 'Nhà bán hàng',
  service_provider: 'Cửa hàng sửa chữa',
  technician: 'Kỹ thuật viên',
  customer: 'Khách hàng',
}

export function UsersSection({ refreshKey, onGlobalRefresh }: { refreshKey: number; onGlobalRefresh: () => void }) {
  const [users, setUsers] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [roleFilter, setRoleFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [busyId, setBusyId] = useState('')
  const [notice, setNotice] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setErr('')
    adminApi.users()
      .then(rows => { if (active) setUsers(rows) })
      .catch(e => { if (active) setErr(e instanceof ApiError ? e.message : 'Không tải được danh sách người dùng.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [refreshKey])

  const counts = useMemo(() => {
    const c: Record<StatusFilter, number> = { all: users.length, active: 0, locked: 0, archived: 0 }
    for (const u of users) {
      if (u.status in c) c[u.status as StatusFilter] += 1
    }
    return c
  }, [users])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return users.filter(u => {
      if (filter !== 'all' && u.status !== filter) return false
      if (roleFilter !== 'all' && !u.roles.includes(roleFilter)) return false
      if (q && !`${u.fullName} ${u.email} ${u.phone ?? ''}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [users, filter, roleFilter, search])

  async function toggleStatus(user: AdminUser) {
    const nextStatus = user.status === 'active' ? 'locked' : 'active'
    setBusyId(user.id)
    setNotice('')
    setErr('')
    try {
      await adminApi.updateUserStatus(user.id, nextStatus)
      setNotice(`Đã chuyển tài khoản ${user.email} sang trạng thái ${nextStatus === 'active' ? 'hoạt động' : 'đã khóa'}.`)
      onGlobalRefresh()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không cập nhật được trạng thái tài khoản.')
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Tài khoản & Phân quyền"
        description="Quản lý tài khoản khách hàng, quản lý chi nhánh, kỹ thuật viên và quyền truy cập hệ thống."
      />

      <AdminAlert kind="success" message={notice} />
      <AdminAlert kind="error" message={err} />

      <AdminPanel
        title={`Danh sách tài khoản (${filtered.length}/${users.length})`}
        toolbar={
          <>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-outline" />
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Tìm email, họ tên, SĐT…"
                className="h-9 w-52 rounded-lg border border-outline-variant bg-white pl-8 pr-3 text-xs focus:border-primary focus:outline-none"
              />
            </div>
            <select
              aria-label="Lọc theo vai trò"
              value={roleFilter}
              onChange={e => setRoleFilter(e.target.value)}
              className="h-9 rounded-lg border border-outline-variant bg-white px-3 text-xs font-medium"
            >
              <option value="all">Mọi vai trò</option>
              <option value="admin">Quản trị viên</option>
              <option value="seller">Nhà bán hàng</option>
              <option value="service_provider">Cửa hàng sửa chữa</option>
              <option value="technician">Kỹ thuật viên</option>
              <option value="customer">Khách hàng</option>
            </select>
            <FilterChips
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'Tất cả', count: counts.all },
                { value: 'active', label: 'Hoạt động', count: counts.active },
                { value: 'locked', label: 'Đã khóa', count: counts.locked },
                { value: 'archived', label: 'Lưu trữ', count: counts.archived },
              ]}
            />
          </>
        }
      >
        {loading ? (
          <SkeletonRows rows={6} />
        ) : filtered.length === 0 ? (
          <EmptyState title="Không tìm thấy tài khoản phù hợp" hint="Thử xóa bộ lọc vai trò hoặc thay đổi từ khóa tìm kiếm." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-surface-container-low text-left text-xs text-on-surface-variant border-b border-outline-variant">
                  <th className="py-2.5 px-5 font-semibold">Người dùng</th>
                  <th className="py-2.5 px-4 font-semibold">Vai trò</th>
                  <th className="py-2.5 px-4 font-semibold">Trạng thái</th>
                  <th className="py-2.5 px-4 font-semibold">Ngày tạo</th>
                  <th className="py-2.5 px-5 font-semibold text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/60">
                {filtered.map(u => (
                  <tr key={u.id} className="hover:bg-surface-container-low/40">
                    <td className="py-3 px-5">
                      <p className="font-semibold text-on-surface">{u.fullName}</p>
                      <p className="text-xs text-on-surface-variant">{u.email}{u.phone ? ` · ${u.phone}` : ''}</p>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap gap-1">
                        {u.roles.length === 0 ? (
                          <span className="text-xs text-on-surface-variant">Hệ thống</span>
                        ) : (
                          u.roles.map(r => (
                            <span
                              key={r}
                              className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                r === 'admin'
                                  ? 'bg-primary text-on-primary'
                                  : 'bg-surface-container text-on-surface'
                              }`}
                            >
                              {ROLE_LABELS[r] ?? r}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4"><StatusBadge status={u.status} /></td>
                    <td className="py-3 px-4 text-xs text-on-surface-variant tabular-nums whitespace-nowrap">{formatDate(u.createdAt)}</td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      {!u.roles.includes('admin') && u.status !== 'archived' ? (
                        <Button size="sm" variant="outline" disabled={busyId === u.id} onClick={() => toggleStatus(u)}>
                          {u.status === 'active' ? <><Lock size={13} /> Khóa</> : <><Unlock size={13} /> Mở khóa</>}
                        </Button>
                      ) : (
                        <span className="text-xs text-on-surface-variant">Bảo vệ</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminPanel>
    </div>
  )
}
