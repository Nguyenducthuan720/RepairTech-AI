import { useEffect, useState } from 'react'
import { CheckCircle2, CircleAlert, Clock } from 'lucide-react'
import type { PageRoute } from '@/types/domain'
import { ApiError, money, paymentsApi, type PaymentMethod, type PaymentResult } from '@/lib/shop-api'
import type { ShopController } from '@/hooks/useShop'
import { Button } from '@/components/ui/button'

const TEXT = {
  paid: ['Thanh toán thành công', 'Cửa hàng đã nhận được thông báo và sẽ chuẩn bị cho bạn.'],
  failed: ['Chưa thanh toán được', 'Giao dịch bị hủy hoặc ngân hàng từ chối. Đơn vẫn được giữ, bạn có thể thử lại.'],
  late: ['Đơn đã hết hạn khi tiền tới', 'Chúng tôi đã ghi nhận giao dịch để đối soát và hoàn tiền cho bạn.'],
  invalid: ['Không xác minh được kết quả', 'Địa chỉ này không đúng chữ ký của VNPAY. Hãy kiểm tra trạng thái trong trang Đơn hàng.'],
} as const

/** VNPAY sends the customer back here. The server checks the signature; this page never trusts the address. */
export function PaymentResultPage({ shop, onNavigate }: { shop: ShopController; onNavigate: (page: PageRoute, tab?: string, orderId?: string) => void }) {
  const [result, setResult] = useState<PaymentResult>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const check = () => {
    setError('')
    paymentsApi.result(window.location.search).then(setResult)
      .catch(() => setError('Chưa kiểm tra được kết quả. Giao dịch không bị mất, hãy thử lại.'))
  }
  useEffect(check, [])

  const track = () => result?.repairOrderId ? onNavigate('tracking', 'repairs') : onNavigate('tracking', 'orders', result?.orderId ?? undefined)
  const pay = async (method: PaymentMethod) => {
    setBusy(true)
    setError('')
    try {
      const { paymentUrl } = await paymentsApi.initiate({ method,
        ...(result?.repairOrderId ? { repairOrderId: result.repairOrderId } : { checkoutGroupId: result?.checkoutId ?? '' }) })
      if (paymentUrl) window.location.assign(paymentUrl)
      else track()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Chưa thực hiện được. Hãy thử lại.')
      setBusy(false)
    }
  }

  const status = result?.status
  return <div className="shop-page">
    <section className="shop-sheet max-w-2xl mx-auto text-center sm:py-10" aria-live="polite">
      {!status ? <>
        <Clock className="mx-auto mb-5 text-primary" size={60} strokeWidth={1.6} />
        <h1 className="shop-title">{error ? 'Chưa có kết quả' : 'Đang kiểm tra giao dịch…'}</h1>
        {error && <Button className="mt-6 h-12 px-6 text-base" onClick={check}>Kiểm tra lại</Button>}
      </> : <>
        {status === 'paid' ? <CheckCircle2 className="mx-auto mb-5 text-secondary" size={60} strokeWidth={1.6} />
          : <CircleAlert className="mx-auto mb-5 text-error" size={60} strokeWidth={1.6} />}
        <h1 className="shop-title">{TEXT[status][0]}</h1>
        {result.amount && status !== 'invalid' ? <p className="mt-3 text-2xl font-bold tabular-nums">{money(result.amount)}</p> : null}
        <p className="mt-3 text-lg text-on-surface-variant">{TEXT[status][1]}</p>
        <div className="mt-7 grid gap-3 max-w-md mx-auto">
          {status === 'failed' && shop.profile && <>
            <Button className="h-12 text-base" disabled={busy} onClick={() => void pay('vnpay_sandbox')}>Thanh toán lại</Button>
            {!result.repairOrderId && <Button variant="outline" className="h-12 text-base" disabled={busy} onClick={() => void pay('cod')}>Trả khi nhận hàng</Button>}
          </>}
          <Button variant={status === 'failed' ? 'ghost' : 'default'} className="h-12 text-base" onClick={track}>
            {result.repairOrderId ? 'Xem đơn sửa chữa' : 'Xem đơn hàng'}</Button>
        </div>
      </>}
      {error && <p role="alert" className="mt-5 text-error">{error}</p>}
    </section>
  </div>
}
