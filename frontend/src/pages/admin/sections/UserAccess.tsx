import { useState } from 'react'
import { useAction } from '@/hooks/useAction'
import { adminApi, type AdminProvider, type AdminUser } from '@/lib/admin-api'
import { Button } from '@/components/ui/button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { Message } from '@/components/ui/Field'

const POSITIONS = { owner: 'Chủ cửa hàng', manager: 'Quản lý', staff: 'Nhân viên', technician: 'Kỹ thuật viên' }

/** What one account may do: work for a shop, or administer the site. Never both. */
export function UserAccess({ user, shops, onDone }: { user: AdminUser; shops: AdminProvider[]; onDone: (notice: string) => void }) {
  const action = useAction()
  const [shopId, setShopId] = useState('')
  const [position, setPosition] = useState<'technician' | 'staff' | 'manager'>('technician')
  const admin = user.roles.includes('admin')
  const options = shops.filter(s => (position !== 'technician' || s.isServiceProvider)
    && !user.shops.some(m => m.providerId === s.id && (m.position === 'owner' || m.position === position)))
  const chosen = options.find(s => s.id === shopId)
  const save = async (work: () => Promise<unknown>, notice: string) => { if (await action.run(work)) onDone(notice) }

  return <div className="grid items-start gap-6 whitespace-normal text-left lg:grid-cols-2">
    <section>
      <h3 className="font-semibold">Làm việc tại cửa hàng</h3>
      {user.shops.length > 0 && <ul className="mt-3 divide-y divide-outline-variant rounded-lg border border-outline-variant bg-surface-container-lowest">
        {user.shops.map(s => <li key={s.providerId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
          <span><strong className="font-semibold">{POSITIONS[s.position]}</strong> · {s.name}</span>
          {s.position !== 'owner' && <ConfirmAction label="Gỡ" confirmLabel="Gỡ khỏi cửa hàng" busy={action.busy}
            question={`${user.fullName} sẽ mất quyền vào ${s.name} ngay.`}
            onConfirm={() => void save(() => adminApi.removeFromShop(user.id, s.providerId), `Đã gỡ ${user.email} khỏi ${s.name}.`)} />}
        </li>)}
      </ul>}
      {admin ? <p className="mt-2 text-on-surface-variant">Quản trị viên không làm việc cho cửa hàng, để không tự duyệt cho mình.</p>
        : <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={e => {
          e.preventDefault()
          if (chosen) void save(() => adminApi.assignShop(user.id, chosen.id, position),
            `Đã cấp quyền ${POSITIONS[position].toLowerCase()} tại ${chosen.name} cho ${user.email}.`)
        }}>
          <label className="grid gap-1 font-medium">Vai trò
            <select value={position} onChange={e => setPosition(e.target.value as typeof position)} className="h-11 rounded-lg border border-outline-variant bg-white px-3 font-normal">
              <option value="technician">Kỹ thuật viên</option><option value="staff">Nhân viên</option><option value="manager">Quản lý</option>
            </select></label>
          <label className="grid min-w-48 flex-1 gap-1 font-medium">Cửa hàng
            <select required value={chosen?.id ?? ''} onChange={e => setShopId(e.target.value)} className="h-11 w-full min-w-0 rounded-lg border border-outline-variant bg-white px-3 font-normal">
              <option value="">Chọn cửa hàng</option>
              {options.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
          <Button className="h-11" disabled={action.busy || !chosen}>Cấp quyền</Button>
        </form>}
    </section>
    <section>
      <h3 className="font-semibold">Quản trị hệ thống</h3>
      <p className="mb-3 mt-2 text-on-surface-variant">{admin ? 'Tài khoản này đang có toàn quyền quản trị.'
        : user.shops.length ? 'Gỡ khỏi cửa hàng trước nếu muốn cấp quyền quản trị.'
          : 'Quản trị viên duyệt cửa hàng, linh kiện, tài liệu AI, hoàn tiền và phân quyền.'}</p>
      {admin ? <ConfirmAction label="Thu quyền quản trị" confirmLabel="Thu quyền" busy={action.busy}
        question={`${user.email} sẽ không vào được trang quản trị nữa.`}
        onConfirm={() => void save(() => adminApi.setAdmin(user.id, false), `Đã thu quyền quản trị của ${user.email}.`)} />
        : !user.shops.length && <ConfirmAction label="Cấp quyền quản trị" confirmLabel="Cấp toàn quyền" busy={action.busy} tone="default"
          question={`${user.email} sẽ có toàn quyền quản trị, kể cả phân quyền cho người khác.`}
          onConfirm={() => void save(() => adminApi.setAdmin(user.id, true), `Đã cấp quyền quản trị cho ${user.email}.`)} />}
    </section>
    <div className="empty:hidden lg:col-span-2"><Message error={action.error} notice="" /></div>
  </div>
}
