import { useEffect, useRef, type FormEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/Field'
import { GoogleButton } from './GoogleButton'
import type { ShopController, ShopScreen } from '@/hooks/useShop'

const TITLES: Record<ShopScreen, string> = {
  login: 'Đăng nhập',
  register: 'Tạo tài khoản',
  verify: 'Xác thực email',
  code: 'Xác nhận email',
  forgot: 'Quên mật khẩu',
  reset: 'Đặt mật khẩu mới',
}

export function ShopDialog({ shop }: { shop: ShopController }) {
  const ref = useRef<HTMLDialogElement>(null)
  const { screen, message, busy } = shop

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

  const submit = (work: (form: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    work(new FormData(e.currentTarget))
  }
  const value = (form: FormData, name: string) => String(form.get(name) ?? '').trim()

  let body: ReactNode
  if (screen === 'login' || screen === 'register') {
    body = (
      <form className="grid gap-4" onSubmit={submitAuth}>
        {screen === 'register' && <Field label="Họ và tên" name="fullName" required minLength={2} maxLength={100} autoComplete="name" />}
        <Field label="Email" name="email" type="email" required maxLength={254} autoComplete="email"
          hint={screen === 'register' ? 'Gmail hoặc email khác bạn đang dùng. Mã xác nhận và tin về đơn hàng được gửi tới đây.' : undefined} />
        <Field label="Mật khẩu" name="password" type="password" required minLength={8} maxLength={72}
          autoComplete={screen === 'login' ? 'current-password' : 'new-password'} hint={screen === 'register' ? 'Ít nhất 8 ký tự' : undefined} />
        {screen === 'login' && <button type="button" className="justify-self-start py-1 text-sm font-semibold text-primary hover:underline" onClick={() => shop.switchTo('forgot')}>Quên mật khẩu?</button>}
        <Button disabled={busy} className="w-full h-12 text-base">{screen === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}</Button>
        <Button type="button" variant="link" className="h-11" onClick={() => shop.switchTo(screen === 'login' ? 'register' : 'login')}>
          {screen === 'login' ? 'Chưa có tài khoản? Đăng ký' : 'Đã có tài khoản? Đăng nhập'}
        </Button>
      </form>
    )
  } else if (screen === 'code') {
    body = <form key="code" className="grid gap-4" onSubmit={submit(form => shop.confirmCode(value(form, 'code')))}>
      <p className="text-on-surface-variant">Chúng tôi đã gửi mã 6 số tới <strong className="break-all text-on-surface">{shop.signUpEmail}</strong>. Mã có hiệu lực 15 phút. Chưa thấy thì xem mục Thư rác.</p>
      <Field label="Mã xác nhận" name="code" required inputMode="numeric" pattern="[0-9]{6}" title="Mã gồm 6 chữ số" maxLength={6} autoComplete="one-time-code" />
      <Button disabled={busy} className="h-12 text-base">Xác nhận</Button>
      <div className="flex flex-wrap justify-between gap-x-4">
        <Button type="button" variant="link" className="h-11 px-0" disabled={busy} onClick={shop.resendCode}>Gửi lại mã</Button>
        <Button type="button" variant="link" className="h-11 px-0" onClick={() => shop.switchTo('register')}>Dùng email khác</Button>
      </div>
    </form>
  } else if (screen === 'forgot') {
    body = <form key="forgot" className="grid gap-4" onSubmit={submit(form => shop.forgotPassword(value(form, 'email')))}>
      <p className="text-on-surface-variant">Nhập email đã đăng ký để nhận mã đặt lại mật khẩu trong hộp thư.</p>
      <Field label="Email" name="email" type="email" required maxLength={254} autoComplete="email" />
      <Button disabled={busy} className="h-12 text-base">Gửi mã tới email</Button>
      <Button type="button" variant="link" className="h-11" onClick={() => shop.switchTo('login')}>Quay lại đăng nhập</Button>
    </form>
  } else if (screen === 'reset') {
    body = <form key="reset" className="grid gap-4" onSubmit={submit(form => shop.resetPassword(value(form, 'code'), String(form.get('password') ?? '')))}>
      <p className="text-on-surface-variant">Nếu <strong className="break-all text-on-surface">{shop.resetEmail}</strong> đã đăng ký, hộp thư này sẽ nhận được mã 6 số, có hiệu lực 15 phút. Chưa thấy thì xem mục Thư rác.</p>
      <Field label="Mã đặt lại" name="code" required inputMode="numeric" pattern="[0-9]{6}" title="Mã gồm 6 chữ số" maxLength={6} autoComplete="one-time-code" />
      <Field label="Mật khẩu mới" name="password" type="password" required minLength={8} maxLength={72} autoComplete="new-password" hint="Ít nhất 8 ký tự" />
      <Button disabled={busy} className="h-12 text-base">Đổi mật khẩu</Button>
      <div className="flex flex-wrap justify-between gap-x-4">
        <Button type="button" variant="link" className="h-11 px-0" disabled={busy} onClick={() => shop.forgotPassword(shop.resetEmail)}>Gửi lại mã</Button>
        <Button type="button" variant="link" className="h-11 px-0" onClick={() => shop.switchTo('forgot')}>Dùng email khác</Button>
      </div>
    </form>
  } else {
    body = <form key="verify" className="grid gap-4" onSubmit={submit(form => shop.verifyEmail(value(form, 'token')))}>
      <p className="text-on-surface-variant">Nhập mã xác thực đã gửi cho bạn để kích hoạt tài khoản.</p>
      <Field label="Mã xác thực" name="token" required minLength={32} maxLength={128} autoComplete="one-time-code" />
      <Button disabled={busy} className="h-12 text-base">Xác thực</Button>
    </form>
  }

  return (
    <dialog
      ref={ref}
      onClose={() => shop.open(undefined)}
      aria-labelledby="shop-dialog-title"
      className="m-auto w-[460px] max-w-[94vw] max-h-[88vh] overflow-auto rounded-2xl bg-white text-on-surface p-5 sm:p-7 shadow-xl"
    >
      <div className="flex items-center justify-between gap-2 mb-4">
        <h2 id="shop-dialog-title" className="shop-heading">
          {TITLES[screen]}
        </h2>
        <Button variant="ghost" size="icon" onClick={() => ref.current?.close()} aria-label="Đóng">
          <X size={18} />
        </Button>
      </div>
      {message && (
        <p role="alert" className="mb-4 rounded-xl bg-error-container p-3.5 text-[15px] text-on-error-container">
          {message}
        </p>
      )}
      {(screen === 'login' || screen === 'register') && <GoogleButton onCredential={shop.signInWithGoogle} />}
      {body}
    </dialog>
  )
}
