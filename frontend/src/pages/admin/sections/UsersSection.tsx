import { Fragment, useEffect, useMemo, useState } from 'react'
import { Lock, Search, ShieldCheck, Unlock } from 'lucide-react'
import { adminApi, type AdminProvider, type AdminUser } from '@/lib/admin-api'
import { ApiError } from '@/lib/shop-api'
import { Button } from '@/components/ui/button'
import { UserAccess } from '@/pages/admin/sections/UserAccess'
import {
  Alert, Panel, SectionHeader, EmptyState, FilterChips, formatDate, SkeletonRows, StatusBadge, ROLE_LABELS,
} from '@/components/portal/Primitives'

type StatusFilter = 'all' | 'active' | 'locked' | 'archived'

export function UsersSection({ adminId, refreshKey, onGlobalRefresh }: { adminId: string; refreshKey: number; onGlobalRefresh: () => void }) {
  const [users, setUsers] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [roleFilter, setRoleFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [shops, setShops] = useState<AdminProvider[]>([])
  const [openId, setOpenId] = useState('')
  const [busyId, setBusyId] = useState('')
  const [notice, setNotice] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    let active = true
    adminApi.providers()
      .then(rows => { if (active) setShops(rows.filter(p => p.status === 'verified')) })
      .catch(() => { if (active) setErr('Không tải được danh sách cửa hàng.') })
    return () => { active = false }
  }, [refreshKey])

  useEffect(() => {
    let active = true
    setErr('')
    adminApi.users(query)
      .then(rows => { if (active) setUsers(rows) })
      .catch(e => { if (active) setErr(e instanceof ApiError ? e.message : 'Không tải được danh sách người dùng.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [refreshKey, query])

  const counts = useMemo(() => {
    const c: Record<StatusFilter, number> = { all: users.length, active: 0, locked: 0, archived: 0 }
    for (const u of users) {
      if (u.status in c) c[u.status as StatusFilter] += 1
    }
    return c
  }, [users])

  const filtered = useMemo(() => {
    return users.filter(u => {
      if (filter !== 'all' && u.status !== filter) return false
      if (roleFilter !== 'all' && !u.roles.includes(roleFilter)) return false
      return true
    })
  }, [users, filter, roleFilter])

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
      <SectionHeader
        title="Tài khoản & Phân quyền"
        description="Tìm tài khoản theo email rồi bấm Phân quyền để cấp quyền quản trị, quản lý hoặc kỹ thuật viên."
      />

      <Alert kind="success" message={notice} />
      <Alert kind="error" message={err} />

      <Panel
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
                className="h-11 w-60 rounded-lg border border-outline-variant bg-white pl-8 pr-3 text-sm focus:border-primary focus:outline-none"
              />
            </div>
            <select
              aria-label="Lọc theo vai trò"
              value={roleFilter}
              onChange={e => setRoleFilter(e.target.value)}
              className="h-11 rounded-lg border border-outline-variant bg-white px-3 text-sm font-medium"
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
        {loading && !users.length ? (
          <SkeletonRows rows={6} />
        ) : filtered.length === 0 ? (
          <EmptyState title="Không tìm thấy tài khoản phù hợp" hint="Thử xóa bộ lọc vai trò hoặc thay đổi từ khóa tìm kiếm." />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="admin-table w-full text-sm border-collapse">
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
                  <Fragment key={u.id}>
                  <tr className="hover:bg-surface-container-low/40">
                    <td className="py-3 px-5">
                      <p className="font-semibold text-on-surface">{u.fullName}</p>
                      <p className="text-xs text-on-surface-variant">{u.email}{u.phone ? ` · ${u.phone}` : ''}</p>
                    </td>
                    <td data-label="Vai trò" className="py-3 px-4">
                      <div className="flex flex-wrap gap-1">
                        {u.roles.length === 0 ? (
                          <span className="text-xs text-on-surface-variant">Chưa có vai trò</span>
                        ) : (
                          u.roles.map(r => (
                            <span
                              key={r}
                              className={`px-2 py-0.5 rounded text-xs font-semibold whitespace-nowrap ${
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
                    <td data-label="Trạng thái" className="py-3 px-4"><StatusBadge status={u.status} /></td>
                    <td data-label="Ngày tạo" className="py-3 px-4 text-xs text-on-surface-variant tabular-nums whitespace-nowrap">{formatDate(u.createdAt)}</td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      {u.status === 'active' && u.id !== adminId && (
                        <Button size="sm" variant="outline" className="mr-2" aria-expanded={openId === u.id} onClick={() => setOpenId(openId === u.id ? '' : u.id)}>
                          <ShieldCheck size={13} /> Phân quyền
                        </Button>
                      )}
                      {!u.roles.includes('admin') && u.status !== 'archived' ? (
                        <Button size="sm" variant="outline" disabled={busyId === u.id} onClick={() => toggleStatus(u)}>
                          {u.status === 'active' ? <><Lock size={13} /> Khóa</> : <><Unlock size={13} /> Mở khóa</>}
                        </Button>
                      ) : (
                        u.id === adminId && <span className="text-xs text-on-surface-variant">Tài khoản của bạn</span>
                      )}
                    </td>
                  </tr>
                  {openId === u.id && (
                    <tr>
                      <td colSpan={5} className="bg-surface-container-low p-5">
                        <UserAccess user={u} shops={shops} onDone={text => { setErr(''); setNotice(text); onGlobalRefresh() }} />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  )
}
