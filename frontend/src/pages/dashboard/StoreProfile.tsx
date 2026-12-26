import { useAction } from '@/hooks/useAction'
import { sellerApi } from '@/lib/shop-api'
import { Button } from '@/components/ui/button'
import { Field, Message } from '@/components/ui/Field'
import { AdminPanel, EmptyState } from '@/pages/admin/components/AdminPrimitives'
import type { ProviderDetail } from '@/pages/dashboard/StoreWorkspace'

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim()
const list = (value: string) => [...new Set(value.split(',').map(s => s.trim()).filter(Boolean))].slice(0, 20)

export function StoreProfile({ detail, owner, onChanged }: { detail: ProviderDetail; owner: boolean; onChanged: () => void }) {
  const profile = useAction()
  const staff = useAction()
  return <div className="grid items-start gap-5 lg:grid-cols-2">
    <AdminPanel title="Thông tin cửa hàng" subtitle="Khách thấy các thông tin này khi mua hàng và đặt lịch">
      <form className="grid gap-4 p-5" onSubmit={async e => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const returnPolicy = text(form, 'returnPolicy')
        if (await profile.run(() => sellerApi.updateStore(detail.id, {
          name: text(form, 'name'), city: text(form, 'city'), addressLine: text(form, 'addressLine'),
          ...(detail.isSeller && returnPolicy ? { returnPolicy } : {}),
          ...(detail.isServiceProvider ? { specialties: list(text(form, 'specialties')) } : {}),
        }), 'Đã lưu thông tin cửa hàng.')) onChanged()
      }}>
        <Field label="Tên cửa hàng" name="name" defaultValue={detail.name} minLength={2} maxLength={120} required/>
        <Field label="Tỉnh, thành phố" name="city" defaultValue={detail.city} minLength={2} maxLength={80} required/>
        <Field label="Địa chỉ" name="addressLine" defaultValue={detail.addressLine} minLength={5} maxLength={300} required/>
        {detail.isServiceProvider && <Field label="Chuyên môn" name="specialties" defaultValue={detail.specialties.join(', ')} hint="Cách nhau bằng dấu phẩy, ví dụ: Laptop, PC, Màn hình"/>}
        {detail.isSeller && <label className="shop-label">Chính sách trả hàng
          <textarea name="returnPolicy" rows={3} maxLength={1000} className="shop-input" defaultValue={detail.returnPolicy ?? ''} placeholder="Ví dụ: đổi trả trong 7 ngày nếu lỗi do nhà sản xuất"/></label>}
        <Message error={profile.error} notice={profile.notice}/>
        <Button className="h-12 text-base justify-self-start" disabled={profile.busy}>Lưu thay đổi</Button>
      </form>
    </AdminPanel>
    <AdminPanel title={`Kỹ thuật viên (${detail.technicians.length})`} subtitle="Khách chọn được giờ hẹn khi cửa hàng có kỹ thuật viên">
      {!detail.technicians.length ? <EmptyState title="Chưa có kỹ thuật viên" hint="Thêm nhân sự bên dưới và chọn vai trò kỹ thuật viên."/>
        : <ul className="divide-y divide-outline-variant/60">{detail.technicians.map(t => <li key={t.id} className="px-5 py-3">
          <strong>{t.fullName}</strong><p className="text-sm text-on-surface-variant">{t.skills.join(', ') || 'Chưa ghi kỹ năng'}</p></li>)}</ul>}
      {!owner ? <p className="border-t border-outline-variant p-5 text-on-surface-variant">Chỉ chủ cửa hàng thêm được nhân sự.</p>
        : <form className="grid gap-4 border-t border-outline-variant p-5" onSubmit={async e => {
          e.preventDefault()
          const target = e.currentTarget
          const form = new FormData(target)
          const role = text(form, 'role')
          if (await staff.run(async () => {
            const member = await sellerApi.addMember(detail.id, text(form, 'email'), role === 'manager' ? 'manager' : 'staff')
            if (role === 'technician') await sellerApi.addTechnician(detail.id, member.userId, list(text(form, 'skills')))
          }, 'Đã thêm nhân sự. Người đó cần đăng nhập lại để thấy bảng điều hành.')) { target.reset(); onChanged() }
        }}>
          <h3 className="font-semibold">Thêm nhân sự</h3>
          <Field label="Email tài khoản" name="email" type="email" required hint="Người đó cần đăng ký tài khoản RepairTech trước"/>
          <label className="shop-label">Vai trò<select name="role" className="shop-input" defaultValue={detail.isServiceProvider ? 'technician' : 'staff'}>
            {detail.isServiceProvider && <option value="technician">Kỹ thuật viên</option>}
            <option value="staff">Nhân viên</option><option value="manager">Quản lý</option></select></label>
          {detail.isServiceProvider && <Field label="Kỹ năng (cho kỹ thuật viên)" name="skills" placeholder="Thay màn hình, Vệ sinh, Nâng cấp SSD"/>}
          <Message error={staff.error} notice={staff.notice}/>
          <Button className="h-12 text-base justify-self-start" disabled={staff.busy}>Thêm nhân sự</Button>
        </form>}
    </AdminPanel>
  </div>
}
