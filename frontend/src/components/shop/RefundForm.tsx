import { useEffect, useState } from 'react'
import { money, paymentsApi, type PaymentDetail } from '@/lib/shop-api'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { Field, Message } from '@/components/ui/Field'

/** Records a refund for a collected payment. An administrator confirms it once the money has been returned. */
export function RefundForm({ paymentId, onDone, onCancel }: { paymentId: string; onDone: () => void; onCancel: () => void }) {
  const [payment, setPayment] = useState<PaymentDetail>()
  const [reference] = useState(() => 'RF-' + crypto.randomUUID().slice(0, 8).toUpperCase())
  const { busy, error, run } = useAction()
  useEffect(() => { void run(async () => setPayment(await paymentsApi.detail(paymentId))) }, [paymentId])

  const left = payment ? payment.amount - payment.refundAllocated : 0
  return <form className="w-full rounded-xl bg-surface-container-low p-4 grid gap-4 text-base" onSubmit={async e => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    if (await run(() => paymentsApi.refund(paymentId, {
      amount: Number(form.get('amount')), reason: String(form.get('reason')).trim(), reference: String(form.get('reference')).trim(),
    }))) onDone()
  }}>
    {payment && (left > 0 ? <>
      <p>Đã thu {money(payment.amount)}{payment.refundAllocated > 0 && ` · Đã lập hoàn ${money(payment.refundAllocated)}`}. Còn hoàn được <strong>{money(left)}</strong>.</p>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Số tiền hoàn (VND)" name="amount" type="number" min={1} max={left} step={1} defaultValue={left} required />
        <Field label="Mã giao dịch hoàn" name="reference" defaultValue={reference} minLength={3} maxLength={100} pattern="[A-Za-z0-9._\-]+" required
          hint="Dùng mã chuyển khoản nếu có" />
        <Field label="Lý do" name="reason" className="sm:col-span-2" minLength={3} maxLength={300} defaultValue="Khách trả hàng" required />
      </div>
    </> : <p>Khoản thanh toán này đã lập hoàn đủ.</p>)}
    <Message error={error} />
    <div className="flex flex-wrap gap-3">
      {left > 0 && <Button className="h-11" disabled={busy}>Lập phiếu hoàn tiền</Button>}
      <Button type="button" variant="ghost" className="h-11" onClick={onCancel}>Đóng</Button>
    </div>
  </form>
}
