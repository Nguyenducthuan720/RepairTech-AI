import { useEffect, useRef, useState } from 'react'
import {
  accountApi, ApiError, call, confirmEmail, login, loginWithGoogle, logout, paymentsApi, restore,
  type Cart, type CartLine, type Order, type PaymentInitResponse, type PaymentMethod, type Profile,
} from '@/lib/shop-api'

export type ShopScreen = 'login' | 'register' | 'verify' | 'code' | 'forgot' | 'reset'
export type PickedItem = { id: string; price: number | null; quantity?: number; onAdded?: () => void }
export type ToastState = { text: string; failed?: boolean }
export type Credentials = { email: string; password: string; fullName: string }

export function useShop() {
  const [profile, setProfile] = useState<Profile>()
  const [cart, setCart] = useState<Cart>()
  const [screen, setScreen] = useState<ShopScreen>()
  const [message, setMessage] = useState('')
  const [resetEmail, setResetEmail] = useState('')
  const [toast, setToast] = useState<ToastState | null>(null)
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  /** An account waiting for the code from its mailbox. Memory only. */
  const [signUp, setSignUp] = useState({ email: '', password: '' })
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const intent = useRef<PickedItem | undefined>(undefined)
  const attempt = useRef({ payload: '', key: '' })
  const loading = useRef(false)

  function clear() {
    setProfile(undefined)
    setCart(undefined)
    intent.current = undefined
    attempt.current = { payload: '', key: '' }
  }

  async function run(task: () => Promise<void>) {
    if (loading.current) return
    loading.current = true
    setBusy(true)
    setMessage('')
    try {
      await task()
    } catch (error) {
      if (error instanceof ApiError && error.status === 401 && profile) {
        clear()
        setScreen('login')
      }
      if (error instanceof ApiError && error.status === 409 && profile) {
        await call<Cart>('cart').then(setCart).catch(() => {})
      }
      setMessage(error instanceof ApiError ? error.message : 'Mất kết nối. Hãy kiểm tra và thử lại.')
    } finally {
      loading.current = false
      setBusy(false)
    }
  }

  async function loadUser(): Promise<Profile> {
    const [user, current, memberships] = await Promise.all([
      call<Profile>('auth/me'),
      call<Cart>('cart').catch(() => undefined),
      call<NonNullable<Profile['stores']>>('providers/mine').catch(() => []),
    ])
    // A technician who holds no other position works from the assigned visits, not the shop's counter.
    const stores = memberships.filter(m => m.status === 'verified' && !(m.memberRole === 'staff' && m.isTechnician))
    const loaded: Profile = { ...user, stores }
    setProfile(loaded)
    setCart(current)
    return loaded
  }

  useEffect(() => {
    void run(async () => {
      // Inside the task: a second call while it runs is skipped and must not report ready early.
      try { if (await restore()) await loadUser() } finally { setReady(true) }
    })
  }, [])

  function open(next?: ShopScreen) {
    setMessage('')
    setScreen(next)
    if (!next) intent.current = undefined
  }

  function switchTo(next: ShopScreen) {
    setMessage('')
    setScreen(next)
  }

  function showToast(text: string, failed = false) {
    setToast({ text, failed })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), failed ? 7000 : 4000)
  }

  function dismissToast() {
    setToast(null)
    if (toastTimer.current) clearTimeout(toastTimer.current)
  }

  async function insert(item: PickedItem) {
    intent.current = undefined
    setCart(await call<Cart>('cart/items', 'POST', { productId: item.id, quantity: item.quantity ?? 1, price: item.price }))
    setScreen(undefined)
    if (item.onAdded) item.onAdded()
    else showToast('Đã thêm linh kiện vào giỏ hàng.')
  }

  function add(item: PickedItem) {
    if (!profile) {
      intent.current = item
      open('login')
    } else {
      void run(() => insert(item).catch(error => {
        // The product pages have no place for the message, so a refused item would look like a dead button.
        if (!(error instanceof ApiError && error.status === 401)) {
          showToast(error instanceof ApiError ? error.message : 'Mất kết nối. Hãy kiểm tra và thử lại.', true)
        }
        throw error
      }))
    }
  }

  function syncCart(nextCart: Cart) {
    setCart(nextCart)
    showToast('Đã cập nhật giỏ hàng của bạn.')
  }

  function authenticate({ email, password, fullName }: Credentials) {
    void run(async () => {
      if (screen === 'register') {
        const result = await call<{ status: string; codeSent?: boolean }>('auth/register', 'POST', { email, password, fullName })
        if (result.status !== 'active') {
          setSignUp({ email, password })
          setScreen(result.codeSent ? 'code' : 'verify')
          return
        }
      }
      try {
        await login(email, password)
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 403)) throw error
        // The password is right but the mailbox was never confirmed.
        setSignUp({ email, password })
        setScreen('code')
        await accountApi.resendCode(email)
        return
      }
      await enter()
    })
  }

  async function enter() {
    const loaded = await loadUser()
    if (loaded.roles?.includes('admin')) {
      intent.current = undefined
      setScreen(undefined)
      return
    }
    if (intent.current) await insert(intent.current)
    else setScreen(undefined)
  }

  function signInWithGoogle(credential: string) {
    void run(async () => {
      await loginWithGoogle(credential)
      await enter()
    })
  }

  function confirmCode(code: string) {
    void run(async () => {
      await confirmEmail(signUp.email, signUp.password, code)
      setSignUp({ email: '', password: '' })
      await enter()
      showToast('Đã tạo tài khoản. Tin về đơn hàng sẽ được gửi tới email của bạn.')
    })
  }

  function resendCode() {
    void run(async () => {
      await accountApi.resendCode(signUp.email)
      showToast('Đã gửi mã mới. Mã cũ không dùng được nữa.')
    })
  }

  function verifyEmail(token: string) {
    void run(async () => {
      await accountApi.verifyEmail(token)
      setScreen('login')
      showToast('Đã xác thực email. Bạn có thể đăng nhập.')
    })
  }

  /** The code goes to the mailbox only. Asking again replaces it. */
  function forgotPassword(email: string) {
    void run(async () => {
      await accountApi.forgotPassword(email)
      if (screen === 'reset') showToast('Đã gửi mã mới. Mã cũ không dùng được nữa.')
      setResetEmail(email)
      setScreen('reset')
    })
  }

  function resetPassword(code: string, password: string) {
    void run(async () => {
      await accountApi.resetPassword(resetEmail, code, password)
      setResetEmail('')
      setScreen('login')
      showToast('Đã đổi mật khẩu. Đăng nhập bằng mật khẩu mới.')
    })
  }

  function change(item: CartLine, quantity?: number) {
    void run(async () => {
      const body = quantity === undefined ? undefined : { quantity, price: item.price }
      setCart(await call<Cart>('cart/items/' + item.id, body ? 'PATCH' : 'DELETE', body))
    })
  }

  function clearCart() {
    void run(async () => setCart(await call<Cart>('cart', 'DELETE')))
  }

  async function placeOrder(input: {
    recipient: string
    phone: string
    address: string
    method: PaymentMethod
  }): Promise<{ checkoutId: string; orders: Order[]; payment: PaymentInitResponse | null } | null> {
    if (!cart?.canCheckout) return null
    const body = {
      recipient: input.recipient.trim(),
      phone: input.phone.trim(),
      address: input.address.trim(),
      version: cart.version,
    }
    const payload = JSON.stringify(body)
    if (attempt.current.payload !== payload) attempt.current = { payload, key: crypto.randomUUID() }

    if (loading.current) return null
    loading.current = true
    setBusy(true)
    setMessage('')
    try {
      const result = await call<{ checkoutId: string; orders: Order[] }>('checkouts', 'POST', body, attempt.current.key)
      let payment: PaymentInitResponse | null = null
      if (input.method === 'vnpay_sandbox') {
        // The checkout already exists even if the payment gateway is unavailable.
        payment = await paymentsApi.initiate(
          { checkoutGroupId: result.checkoutId, method: 'vnpay_sandbox' },
          `${attempt.current.key}-pay`,
        ).catch(() => null)
      }
      attempt.current = { payload: '', key: '' }
      setCart(undefined)
      return { checkoutId: result.checkoutId, orders: result.orders, payment }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401 && profile) {
        clear()
        setScreen('login')
      }
      if (error instanceof ApiError && error.status === 409) {
        await call<Cart>('cart').then(setCart).catch(() => {})
      }
      setMessage(error instanceof ApiError ? error.message : 'Mất kết nối. Hãy kiểm tra và thử lại.')
      return null
    } finally {
      loading.current = false
      setBusy(false)
    }
  }

  function refreshCart() {
    if (!profile) return
    void run(async () => setCart(await call<Cart>('cart')))
  }

  function signOut() {
    void run(async () => {
      await logout()
      clear()
      setScreen(undefined)
    })
  }

  return {
    ready, profile, cart, screen, message, toast, busy,
    resetEmail, signUpEmail: signUp.email, confirmCode, resendCode, signInWithGoogle, verifyEmail, forgotPassword, resetPassword, reload: loadUser,
    open, switchTo, add, syncCart, dismissToast, authenticate, change, clearCart, placeOrder, refreshCart, signOut,
  }
}

export type ShopController = ReturnType<typeof useShop>
