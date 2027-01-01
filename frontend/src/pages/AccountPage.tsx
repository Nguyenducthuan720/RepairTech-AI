import { useEffect, useState } from 'react'
import { shopAddress } from '@/components/repair/PickupChoice'
import { Bell, Heart, LogIn, LogOut, MapPin, Store, UserRound } from 'lucide-react'
import { accountApi, type Address, type Membership, type Notice } from '@/lib/shop-api'
import type { ShopController } from '@/hooks/useShop'
import type { PageRoute, Product } from '@/types/domain'
import { useCurrentInView } from '@/hooks/useCurrentInView'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { useFavorites } from '@/hooks/useFavorites'
import { ProductCard } from '@/components/parts/ProductCard'
import { Field, Message } from '@/components/ui/Field'
import { noticeTime } from '@/components/layout/NotificationBell'

const TABS = [
  { id: 'ho-so', label: 'Hồ sơ', icon: UserRound },
  { id: 'dia-chi', label: 'Sổ địa chỉ', icon: MapPin },
  { id: 'yeu-thich', label: 'Yêu thích', icon: Heart },
  { id: 'thong-bao', label: 'Thông báo', icon: Bell },
  { id: 'cua-hang', label: 'Cửa hàng', icon: Store },
] as const
type Tab = typeof TABS[number]['id']

const PHONE = { pattern: '(0|\\+84)[0-9]{9,10}', title: 'Bắt đầu bằng 0 hoặc +84, theo sau là 9 đến 10 chữ số', type: 'tel', autoComplete: 'tel' }
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim()

export function AccountPage({ shop, tab, onTab, onNavigate, onNotice, onSelectProduct }: {
  shop: ShopController
  tab?: string
  onTab: (tab: string) => void
  onNavigate: (route: PageRoute) => void
  onNotice: (notice: Notice) => void
  onSelectProduct?: (product: Product) => void
}) {
  const current: Tab = TABS.find(t => t.id === tab)?.id ?? 'ho-so'
  const tabRow = useCurrentInView<HTMLElement>(current + Boolean(shop.profile))
  if (!shop.ready) return <div className="shop-page" role="status">Đang tải tài khoản…</div>
  if (!shop.profile) return <div className="shop-page">
    <section className="shop-sheet text-center py-14">
      <h1 className="shop-title">Tài khoản của bạn</h1>
      <p className="mt-3 mb-6 text-on-surface-variant">Đăng nhập để xem hồ sơ, địa chỉ nhận hàng và thông báo.</p>
      <Button className="h-12 text-base px-6" onClick={() => shop.open('login')}><LogIn size={19} />Đăng nhập</Button>
    </section>
  </div>
  return (
    <div className="shop-page">
      <h1 className="shop-title">Tài khoản</h1>
      <div className="mt-6 grid lg:grid-cols-[230px_minmax(0,1fr)] gap-6 items-start">
        <nav ref={tabRow} aria-label="Mục tài khoản" className="flex lg:flex-col gap-1 overflow-x-auto">
          {TABS.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={id === current ? 'page' : undefined} onClick={() => onTab(id)}
            className="flex items-center gap-3 px-4 h-12 rounded-lg font-medium whitespace-nowrap text-on-surface-variant hover:bg-surface-container-low aria-[current=page]:bg-primary aria-[current=page]:text-white">
            <Icon size={19} aria-hidden="true" />{label}</button>)}
          <button type="button" disabled={shop.busy} onClick={shop.signOut}
            className="flex items-center gap-3 px-4 h-12 rounded-lg font-medium whitespace-nowrap text-error hover:bg-error-container"><LogOut size={19} aria-hidden="true" />Đăng xuất</button>
        </nav>
        {current === 'ho-so' && <ProfileTab shop={shop} />}
        {current === 'dia-chi' && <AddressTab />}
        {current === 'yeu-thich' && <FavoriteTab shop={shop} onSelect={onSelectProduct} onBrowse={() => onNavigate('store')} />}
        {current === 'thong-bao' && <NoticeTab onSelect={onNotice} />}
        {current === 'cua-hang' && <StoreTab onOpen={() => onNavigate('dashboard')} canOpen={Boolean(shop.profile.stores?.length)} onRefresh={shop.reload} />}
      </div>
    </div>
  )
}

function ProfileTab({ shop }: { shop: ShopController }) {
  const { busy, error, notice, run } = useAction()
  const profile = shop.profile!
  return (
    <section className="shop-sheet">
      <h2 className="shop-heading">Hồ sơ</h2>
      <form className="mt-5 grid sm:grid-cols-2 gap-5" onSubmit={e => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        void run(async () => {
          await accountApi.updateProfile({ fullName: text(form, 'fullName'), phone: text(form, 'phone') || undefined })
          await shop.reload()
        }, 'Đã lưu hồ sơ.')
      }}>
        <Field label="Họ và tên" name="fullName" required maxLength={100} autoComplete="name" defaultValue={profile.fullName} />
        <Field label="Số điện thoại" name="phone" {...PHONE} defaultValue={profile.phone ?? ''} />
        <Field label="Email" value={profile.email} readOnly className="sm:col-span-2" hint="Email dùng để đăng nhập nên không đổi được tại đây." />
        <div className="sm:col-span-2 grid gap-4 justify-items-start"><Message error={error} notice={notice} />
          <Button disabled={busy} className="h-12 px-6 text-base">Lưu hồ sơ</Button></div>
      </form>
    </section>
  )
}

function AddressTab() {
  const [rows, setRows] = useState<Address[]>()
  const [editing, setEditing] = useState<Address | 'new'>()
  const [removing, setRemoving] = useState('')
  const { busy, error, notice, run } = useAction()
  const load = async () => setRows(await accountApi.addresses())
  useEffect(() => { void run(load) }, [])
  const value = editing === 'new' ? undefined : editing

  return (
    <section className="shop-sheet grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="shop-heading">Sổ địa chỉ</h2>
        {!editing && <Button className="h-11" onClick={() => setEditing('new')}>Thêm địa chỉ</Button>}
      </div>
      <Message error={error} notice={notice} />
      {editing && <form key={value?.id ?? 'new'} className="grid sm:grid-cols-2 gap-5 rounded-xl bg-slate-50 p-4 sm:p-5" onSubmit={e => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const body = { recipient: text(form, 'recipient'), phone: text(form, 'phone'), addressLine: text(form, 'addressLine'),
          city: text(form, 'city'), isDefault: form.has('isDefault') }
        void run(async () => { await accountApi.saveAddress(body, value?.id); await load() }, 'Đã lưu địa chỉ.').then(ok => { if (ok) setEditing(undefined) })
      }}>
        <Field label="Người nhận" name="recipient" required minLength={2} maxLength={100} autoComplete="name" defaultValue={value?.recipient} />
        <Field label="Số điện thoại" name="phone" required {...PHONE} defaultValue={value?.phone} />
        <Field label="Số nhà, đường, phường hoặc xã" name="addressLine" required minLength={5} maxLength={200} autoComplete="street-address" defaultValue={value?.addressLine} />
        <Field label="Tỉnh hoặc thành phố" name="city" required minLength={2} maxLength={80} autoComplete="address-level1" defaultValue={value?.city} />
        <label className="flex items-center gap-3 sm:col-span-2"><input type="checkbox" name="isDefault" className="size-5 accent-primary" defaultChecked={value?.isDefault ?? !rows?.length} />Dùng làm địa chỉ mặc định khi thanh toán</label>
        <div className="flex gap-3 sm:col-span-2"><Button disabled={busy} className="h-11 px-5">Lưu địa chỉ</Button>
          <Button type="button" variant="ghost" className="h-11" onClick={() => setEditing(undefined)}>Hủy</Button></div>
      </form>}
      {!rows ? <p role="status">{error ? '' : 'Đang tải địa chỉ…'}</p> : !rows.length && !editing
        ? <p className="py-6 text-on-surface-variant">Chưa có địa chỉ. Thêm một địa chỉ để điền nhanh khi thanh toán.</p>
        : <ul className="divide-y divide-outline-variant">{rows.map(a => <li key={a.id} className="py-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0"><p className="font-semibold">{a.recipient}, {a.phone}{a.isDefault && <span className="ml-2 rounded bg-secondary-container px-2 py-0.5 text-sm text-on-secondary-container">Mặc định</span>}</p>
            <p className="mt-1 text-on-surface-variant">{a.addressLine}, {a.city}</p></div>
          <div className="flex gap-1">
            <Button variant="ghost" className="h-11" onClick={() => setEditing(a)}>Sửa</Button>
            {removing === a.id
              ? <Button variant="danger" className="h-11" disabled={busy} onClick={() => void run(async () => { await accountApi.removeAddress(a.id); await load() }, 'Đã xóa địa chỉ.')}>Xóa địa chỉ này</Button>
              : <Button variant="ghost" className="h-11 text-error" onClick={() => setRemoving(a.id)}>Xóa</Button>}
          </div>
        </li>)}</ul>}
    </section>
  )
}

function FavoriteTab({ shop, onSelect, onBrowse }: { shop: ShopController; onSelect?: (product: Product) => void; onBrowse: () => void }) {
  const { items, loaded } = useFavorites()
  return <section className="shop-sheet grid gap-5">
    <h2 className="shop-heading">Sản phẩm yêu thích</h2>
    {!loaded ? <p role="status">Đang tải…</p> : !items.length ? <div className="py-6">
      <p className="text-on-surface-variant">Bấm hình trái tim ở sản phẩm để lưu vào đây.</p>
      <Button className="mt-4 h-11" onClick={onBrowse}>Xem linh kiện</Button>
    </div> : <div className="grid grid-cols-2 xl:grid-cols-3 part-tray">
      {items.map(p => <ProductCard key={p.id} product={p} onSelect={p => onSelect?.(p)} onQuickAdd={p => shop.add({ id: p.id, price: p.price })} />)}
    </div>}
  </section>
}

/** Seeing the list counts as reading it; what was new stays marked until the page is left. */
function NoticeTab({ onSelect }: { onSelect: (notice: Notice) => void }) {
  const [data, setData] = useState<{ unreadCount: number; items: Notice[] }>()
  const { error, run } = useAction()
  const load = async () => {
    const next = await accountApi.notifications(50)
    setData(next)
    if (!next.unreadCount) return
    await accountApi.readAll()
    window.dispatchEvent(new Event('notifications:changed'))
  }
  useEffect(() => { void run(load) }, [])
  return (
    <section className="shop-sheet grid gap-4">
      <h2 className="shop-heading">Thông báo</h2>
      <Message error={error} />
      {data && (data.items.length ? <ul className="divide-y divide-outline-variant">
        {data.items.map(n => <li key={n.id}><button type="button" onClick={() => onSelect(n)} className="w-full py-4 flex gap-3 text-left hover:bg-surface-container-low">
          <span className={'mt-2 size-2.5 rounded-full shrink-0 ' + (n.readAt ? 'bg-transparent' : 'bg-primary')} aria-label={n.readAt ? undefined : 'Chưa đọc'} />
          <div><p className={n.readAt ? '' : 'font-semibold'}>{n.body}</p><time className="text-sm text-on-surface-variant" dateTime={n.createdAt}>{noticeTime(n.createdAt)}</time></div>
        </button></li>)}
      </ul> : <p className="py-6 text-on-surface-variant">Chưa có thông báo. Cập nhật về đơn hàng, báo giá và lịch hẹn sẽ hiện ở đây.</p>)}
    </section>
  )
}

const STORE_STATUS: Record<string, string> = { pending: 'Đang chờ duyệt', verified: 'Đã xác minh', rejected: 'Bị từ chối', suspended: 'Đang tạm khóa' }

function StoreTab({ canOpen, onOpen, onRefresh }: { canOpen: boolean; onOpen: () => void; onRefresh: () => Promise<unknown> }) {
  const [rows, setRows] = useState<Membership[]>()
  const [adding, setAdding] = useState(false)
  const { busy, error, notice, run } = useAction()
  const load = async () => {
    const next = await accountApi.stores()
    setRows(next)
    if (!canOpen && next.some(s => s.status === 'verified')) await onRefresh()
  }
  useEffect(() => { void run(load) }, [])
  const showForm = adding || rows?.length === 0
  return (
    <section className="shop-sheet grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="shop-heading">Cửa hàng của bạn</h2>
        {!!rows?.length && !adding && <Button variant="outline" className="h-11" onClick={() => setAdding(true)}>Đăng ký thêm</Button>}
      </div>
      <Message error={error} notice={notice} />
      {!!rows?.length && <ul className="divide-y divide-outline-variant">
        {rows.map(s => <li key={s.providerId} className="py-4 flex flex-wrap items-center justify-between gap-3">
          <div><p className="font-semibold text-lg">{s.name}</p><p className="text-on-surface-variant">{shopAddress(s)}</p>
            <p className="mt-1 text-sm">{[s.isSeller && 'Bán linh kiện', s.isServiceProvider && 'Sửa chữa'].filter(Boolean).join(', ')}</p></div>
          <div className="flex items-center gap-3"><span className={'rounded px-2.5 py-1 text-sm font-medium ' + (s.status === 'verified' ? 'bg-secondary-container text-on-secondary-container' : 'bg-tertiary-container text-on-tertiary-container')}>{STORE_STATUS[s.status] ?? s.status}</span>
            {s.status === 'verified' && canOpen && <Button className="h-11" onClick={onOpen}>Vào bảng điều hành</Button>}</div>
        </li>)}
      </ul>}
      {showForm && <form className="grid sm:grid-cols-2 gap-5" onSubmit={e => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const specialties = text(form, 'specialties').split(',').map(v => v.trim()).filter(Boolean)
        void run(async () => {
          await accountApi.registerStore({ name: text(form, 'name'), city: text(form, 'city'), addressLine: text(form, 'addressLine'),
            isSeller: form.has('isSeller'), isServiceProvider: form.has('isServiceProvider'),
            returnPolicy: text(form, 'returnPolicy') || undefined, specialties: specialties.length ? specialties : undefined })
          await load()
        }, 'Đã gửi đăng ký. Quản trị viên sẽ duyệt và báo cho bạn qua thông báo.').then(ok => { if (ok) setAdding(false) })
      }}>
        <p className="sm:col-span-2 text-on-surface-variant max-w-[65ch]">Điền thông tin để bán linh kiện hoặc nhận sửa chữa trên RepairTech. Cửa hàng hoạt động sau khi quản trị viên duyệt.</p>
        <Field label="Tên cửa hàng" name="name" required minLength={2} maxLength={120} />
        <Field label="Tỉnh hoặc thành phố" name="city" required minLength={2} maxLength={80} />
        <Field label="Địa chỉ" name="addressLine" required minLength={5} maxLength={300} className="sm:col-span-2" />
        <fieldset className="sm:col-span-2"><legend className="font-semibold mb-2">Bạn cung cấp gì?</legend>
          <div className="flex flex-wrap gap-x-7 gap-y-3">
            <label className="flex items-center gap-3"><input type="checkbox" name="isSeller" defaultChecked className="size-5 accent-primary" />Bán linh kiện</label>
            <label className="flex items-center gap-3"><input type="checkbox" name="isServiceProvider" className="size-5 accent-primary" />Sửa chữa, lắp đặt</label>
          </div></fieldset>
        <Field label="Chuyên môn sửa chữa" name="specialties" maxLength={300} placeholder="Laptop, PC, thay màn hình" hint="Cách nhau bằng dấu phẩy" />
        <Field label="Chính sách đổi trả" name="returnPolicy" maxLength={1000} placeholder="Đổi trong 7 ngày nếu lỗi nhà sản xuất" />
        <div className="flex gap-3 sm:col-span-2"><Button disabled={busy} className="h-12 px-6 text-base">Gửi đăng ký</Button>
          {adding && <Button type="button" variant="ghost" className="h-12" onClick={() => setAdding(false)}>Hủy</Button>}</div>
      </form>}
    </section>
  )
}
