import { useEffect, useState } from 'react'
import { useAction } from '@/hooks/useAction'
import { sellerApi, type StaffMember } from '@/lib/shop-api'
import { Button } from '@/components/ui/button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { Field, Message } from '@/components/ui/Field'
import { Panel, EmptyState } from '@/components/portal/Primitives'
import type { ProviderDetail } from '@/pages/staff/types'

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim()
const list = (value: string) => [...new Set(value.split(',').map(s => s.trim()).filter(Boolean))].slice(0, 20)

const DAYS = [['T2-CN', 'Thứ 2 đến Chủ nhật'], ['T2-T7', 'Thứ 2 đến thứ 7'], ['T2-T6', 'Thứ 2 đến thứ 6']]
const ROLES = { owner: 'Chủ cửa hàng', manager: 'Quản lý', staff: 'Nhân viên' }

export function StoreSection({ detail, owner, onChanged }: { detail: ProviderDetail; owner: boolean; onChanged: () => void }) {
  const profile = useAction()
  const staff = useAction()
  const [members, setMembers] = useState<StaffMember[]>()
  const loadMembers = async () => setMembers(await sellerApi.members(detail.id))
  useEffect(() => { void staff.run(loadMembers) }, [detail.id])
  const [position, setPosition] = useState(detail.position)
  const [locating, setLocating] = useState('')
  const hours = detail.openingHours
  const days = hours.days ?? 'T2-CN'
  return <div className="grid items-start gap-5 lg:grid-cols-2">
    <Panel title="Thông tin cửa hàng" subtitle="Khách thấy các thông tin này khi mua hàng và đặt lịch">
      <form className="grid gap-4 p-5" onSubmit={async e => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const returnPolicy = text(form, 'returnPolicy')
        if (await profile.run(() => sellerApi.updateStore(detail.id, {
          hotline: text(form, 'hotline'), ...(position ? { position } : {}),
          name: text(form, 'name'), city: text(form, 'city'), addressLine: text(form, 'addressLine'),
          ...(detail.isSeller && returnPolicy ? { returnPolicy } : {}),
          ...(detail.isServiceProvider ? { specialties: list(text(form, 'specialties')),
            openingHours: { start: text(form, 'start'), end: text(form, 'end'), days: text(form, 'days') } } : {}),
        }), 'Đã lưu thông tin cửa hàng.')) onChanged()
      }}>
        <Field label="Tên cửa hàng" name="name" defaultValue={detail.name} minLength={2} maxLength={120} required/>
        <Field label="Tỉnh, thành phố" name="city" defaultValue={detail.city} minLength={2} maxLength={80} required/>
        <Field label="Địa chỉ" name="addressLine" defaultValue={detail.addressLine} minLength={5} maxLength={300} required/>
        <Field label="Hotline đặt lịch" name="hotline" type="tel" defaultValue={detail.hotline ?? ''} maxLength={18} hint="Hiện ở trang dịch vụ sửa chữa. Để trống nếu không nhận đặt lịch qua điện thoại."/>
        {detail.isServiceProvider && <div>
          <p className="font-semibold">Vị trí cửa hàng</p>
          <p className="mt-1 text-sm text-on-surface-variant" role="status">{locating || (position ? `Đã có vị trí (${position.latitude.toFixed(4)}, ${position.longitude.toFixed(4)}).` : 'Chưa có vị trí nên chưa đo được khoảng cách sửa tận nơi 20 km.')}</p>
          <Button type="button" variant="outline" className="mt-2 h-11" onClick={() => {
            if (!navigator.geolocation) return setLocating('Trình duyệt không hỗ trợ định vị.')
            setLocating('Đang lấy vị trí…')
            navigator.geolocation.getCurrentPosition(p => { setPosition({ latitude: p.coords.latitude, longitude: p.coords.longitude }); setLocating('') },
              () => setLocating('Không lấy được vị trí. Hãy cho phép định vị rồi thử lại.'), { enableHighAccuracy: true, timeout: 10_000 })
          }}>Lấy vị trí khi đang ở cửa hàng</Button>
        </div>}
        {detail.isServiceProvider && <Field label="Chuyên môn" name="specialties" defaultValue={detail.specialties.join(', ')} hint="Cách nhau bằng dấu phẩy, ví dụ: Laptop, PC, Màn hình"/>}
        {detail.isServiceProvider && <fieldset className="grid gap-4 sm:grid-cols-3">
          <legend className="mb-2 font-semibold">Giờ nhận khách sửa máy</legend>
          <Field label="Mở cửa" name="start" type="time" required defaultValue={hours.start ?? '08:00'}/>
          <Field label="Đóng cửa" name="end" type="time" required defaultValue={hours.end ?? '18:00'}/>
          <label className="shop-label">Ngày làm việc<select name="days" className="shop-input" defaultValue={days}>
            {!DAYS.some(([value]) => value === days) && <option value={days}>{days}</option>}
            {DAYS.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
          <p className="text-sm text-on-surface-variant sm:col-span-3">Khách chỉ đặt được lịch trong khung này.</p>
        </fieldset>}
        {detail.isSeller && <label className="shop-label">Chính sách trả hàng
          <textarea name="returnPolicy" rows={3} maxLength={1000} className="shop-input" defaultValue={detail.returnPolicy ?? ''} placeholder="Ví dụ: đổi trả trong 7 ngày nếu lỗi do nhà sản xuất"/></label>}
        <Message error={profile.error} notice={profile.notice}/>
        <Button className="h-12 text-base justify-self-start" disabled={profile.busy}>Lưu thay đổi</Button>
      </form>
    </Panel>
    <Panel title={`Nhân sự${members ? ` (${members.length})` : ''}`} subtitle="Khách chọn được giờ hẹn khi cửa hàng có kỹ thuật viên">
      {detail.isServiceProvider && !detail.technicians.length && <EmptyState title="Chưa có kỹ thuật viên" hint="Thêm nhân sự bên dưới và chọn vai trò kỹ thuật viên."/>}
      <ul className="divide-y divide-outline-variant/60">{members?.map(m => <li key={m.userId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        <div className="min-w-0"><strong>{m.fullName}</strong>
          <p className="text-sm text-on-surface-variant break-words">{m.isTechnician && m.memberRole === 'staff' ? 'Kỹ thuật viên' : ROLES[m.memberRole] + (m.isTechnician ? ', kỹ thuật viên' : '')} · {m.email}</p>
          {m.skills.length > 0 && <p className="text-sm text-on-surface-variant">{m.skills.join(', ')}</p>}</div>
        {owner && m.memberRole !== 'owner' && <ConfirmAction label="Cho nghỉ" confirmLabel="Xác nhận" busy={staff.busy}
          question={`${m.fullName} sẽ mất quyền vào cửa hàng ngay. Lịch hẹn đang có phải được xử lý trước.`}
          onConfirm={() => void staff.run(async () => { await sellerApi.removeMember(detail.id, m.userId); await loadMembers() }, `Đã gỡ ${m.fullName} khỏi cửa hàng.`).then(ok => { if (ok) onChanged() })}/>}
      </li>)}</ul>
      <div className="px-5 pb-4 empty:hidden"><Message error={staff.error} notice={staff.notice}/></div>
      {!owner ? <p className="border-t border-outline-variant p-5 text-on-surface-variant">Chỉ chủ cửa hàng thêm được nhân sự.</p>
        : <form className="grid gap-4 border-t border-outline-variant p-5" onSubmit={async e => {
          e.preventDefault()
          const target = e.currentTarget
          const form = new FormData(target)
          const role = text(form, 'role')
          if (await staff.run(async () => {
            const member = await sellerApi.addMember(detail.id, text(form, 'email'), role === 'manager' ? 'manager' : 'staff')
            if (role === 'technician') await sellerApi.addTechnician(detail.id, member.userId, list(text(form, 'skills')))
            await loadMembers()
          }, 'Đã thêm nhân sự. Người đó đăng nhập lại là vào được bảng điều hành.')) { target.reset(); onChanged() }
        }}>
          <h3 className="font-semibold">Thêm nhân sự</h3>
          <Field label="Email tài khoản" name="email" type="email" required hint="Người đó cần đăng ký tài khoản RepairTech trước"/>
          <label className="shop-label">Vai trò<select name="role" className="shop-input" defaultValue={detail.isServiceProvider ? 'technician' : 'staff'}>
            {detail.isServiceProvider && <option value="technician">Kỹ thuật viên</option>}
            <option value="staff">Nhân viên</option><option value="manager">Quản lý</option></select>
            <span className="text-sm font-normal text-on-surface-variant">Nhân viên xử lý đơn, bảo hành và tồn kho. Quản lý có thêm giá, báo giá, tiền và doanh thu.</span></label>
          {detail.isServiceProvider && <Field label="Kỹ năng (cho kỹ thuật viên)" name="skills" placeholder="Thay màn hình, Vệ sinh, Nâng cấp SSD"/>}
          <Button className="h-12 text-base justify-self-start" disabled={staff.busy}>Thêm nhân sự</Button>
        </form>}
    </Panel>
  </div>
}
