import { useEffect, useRef, type FormEvent, type ReactNode } from 'react'
import { LayoutDashboard, LogOut, Package, ShoppingBag, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ShopController, ShopScreen } from '@/hooks/useShop'

const TITLES: Record<ShopScreen, string> = {
  account: 'Tài khoản',
  login: 'Đăng nhập',
  register: 'Tạo tài khoản',
}

function TextField({
  label, name, type = 'text', minLength, maxLength, autoComplete, placeholder,
}: {
  label: string; name: string; type?: string; minLength?: number; maxLength?: number
  autoComplete?: string; placeholder?: string
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-semibold text-on-surface">
      <span>{label}</span>
      <input
        required
        name={name}
        type={type}
        minLength={minLength}
        maxLength={maxLength}
        autoComplete={autoComplete}
        placeholder={placeholder}
        className="h-10 rounded border border-outline-variant bg-surface-container-lowest px-3 text-sm font-normal text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
      />
    </label>
  )
}

export function ShopDialog({ shop, onNavigate }: { shop: ShopController; onNavigate: (next: 'cart' | 'tracking' | 'dashboard') => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const { screen, profile, message, busy } = shop

  useEffect(() => {
    if (screen) {
      if (!ref.current?.open) ref.current?.showModal()
    } else if (ref.current?.open) {
      ref.current.close()
    }
  }, [screen])

  if (!screen) return null

  const submitAuth = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    shop.authenticate({
      email: String(f.get('email') ?? ''),
      password: String(f.get('password') ?? ''),
      fullName: String(f.get('fullName') ?? ''),
    })
  }

  let body: ReactNode
  if (screen === 'login' || screen === 'register') {
    body = (
      <form className="flex flex-col gap-3.5" onSubmit={submitAuth}>
        {screen === 'register' && (
          <TextField label="Họ và tên" name="fullName" minLength={2} maxLength={100} autoComplete="name" />
        )}
        <TextField label="Email" name="email" type="email" maxLength={254} autoComplete="email" />
        <TextField
          label="Mật khẩu"
          name="password"
          type="password"
          minLength={8}
          maxLength={72}
          autoComplete={screen === 'login' ? 'current-password' : 'new-password'}
        />
        <Button disabled={busy} className="w-full h-11 mt-1">
          {screen === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}
        </Button>
        <Button type="button" variant="link" onClick={() => shop.open(screen === 'login' ? 'register' : 'login')}>
          {screen === 'login' ? 'Chưa có tài khoản? Đăng ký ngay' : 'Đã có tài khoản? Đăng nhập'}
        </Button>
      </form>
    )
  } else if (screen === 'account' && profile) {
    body = (
      <div className="flex flex-col gap-3">
        <div className="rounded-lg bg-surface p-4 border border-outline-variant">
          <div className="font-semibold text-on-surface">{profile.fullName}</div>
          <div className="text-sm text-on-surface-variant">{profile.email}</div>
        </div>
        {(!!profile.stores?.length || profile.roles?.some(role => ['admin', 'technician'].includes(role))) && (
          <Button className="w-full justify-start h-12 text-base" onClick={() => onNavigate('dashboard')}>
            <LayoutDashboard size={17} /> Bảng điều hành
          </Button>
        )}
        <Button variant="secondary" className="w-full justify-start h-12 text-base" onClick={() => onNavigate('tracking')}>
          <Package size={17} /> Đơn hàng của tôi
        </Button>
        <Button variant="secondary" className="w-full justify-start h-12 text-base" onClick={() => onNavigate('cart')}>
          <ShoppingBag size={17} /> Giỏ hàng và thanh toán
        </Button>
        <Button variant="ghost" className="w-full justify-start text-error" disabled={busy} onClick={shop.signOut}>
          <LogOut size={17} /> Đăng xuất
        </Button>
      </div>
    )
  }

  return (
    <dialog
      ref={ref}
      onClose={() => shop.open(undefined)}
      aria-labelledby="shop-dialog-title"
      className="m-auto w-[460px] max-w-[94vw] max-h-[88vh] overflow-auto rounded-xl border border-outline-variant bg-surface-container-lowest p-6 shadow-xl"
    >
      <div className="flex items-center justify-between gap-2 mb-4">
        <h2 id="shop-dialog-title" className="font-headline text-xl font-bold text-on-surface">
          {TITLES[screen]}
        </h2>
        <Button variant="ghost" size="icon" onClick={() => ref.current?.close()} aria-label="Đóng">
          <X size={18} />
        </Button>
      </div>
      {message && (
        <p role="alert" className="mb-3 rounded bg-error-container px-3 py-2 text-xs font-medium text-on-error-container">
          {message}
        </p>
      )}
      {body}
    </dialog>
  )
}
