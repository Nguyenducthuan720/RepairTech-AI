import { useState } from 'react'
import { Star } from 'lucide-react'
import { reviewsApi } from '@/lib/shop-api'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { Message } from '@/components/ui/Field'

const WORDS = ['', 'Rất tệ', 'Chưa hài lòng', 'Tạm được', 'Hài lòng', 'Rất hài lòng']

export function ReviewForm({ target, reviewed, label }: {
  target: { orderItemId: string } | { repairOrderId: string }
  reviewed: boolean
  label: string
}) {
  const [open, setOpen] = useState(false)
  const [sent, setSent] = useState(reviewed)
  const [rating, setRating] = useState(5)
  const { busy, error, run } = useAction()
  if (sent) return <p className="text-sm font-medium text-primary">Bạn đã đánh giá</p>
  if (!open) return <Button type="button" variant="outline" className="h-11" onClick={() => setOpen(true)}><Star size={17} />{label}</Button>
  return (
    <form className="w-full rounded-xl bg-slate-50 p-4 grid gap-4" onSubmit={async e => {
      e.preventDefault()
      const comment = String(new FormData(e.currentTarget).get('comment')).trim()
      if (await run(() => reviewsApi.create({ ...target, rating, comment: comment || undefined }))) setSent(true)
    }}>
      <fieldset>
        <legend className="font-semibold">{label}</legend>
        <div className="mt-1 flex flex-wrap items-center">
          {[1, 2, 3, 4, 5].map(n => <label key={n} className="grid place-items-center size-11 cursor-pointer rounded-lg has-focus-visible:outline-2 has-focus-visible:outline-primary">
            <input type="radio" name="rating" className="sr-only" checked={rating === n} onChange={() => setRating(n)} aria-label={n + ' sao, ' + WORDS[n]} />
            <Star size={28} aria-hidden="true" className={n <= rating ? 'fill-tag text-[#B38600]' : 'text-slate-300'} />
          </label>)}
          <span className="ml-2 font-medium">{WORDS[rating]}</span>
        </div>
      </fieldset>
      <label className="shop-label">Nhận xét (không bắt buộc)
        <textarea name="comment" rows={3} maxLength={1000} className="shop-input" placeholder="Chất lượng, đóng gói, thái độ phục vụ" /></label>
      <Message error={error} />
      <div className="flex flex-wrap gap-3">
        <Button disabled={busy} className="h-11">Gửi đánh giá</Button>
        <Button type="button" variant="ghost" className="h-11" onClick={() => setOpen(false)}>Để sau</Button>
      </div>
    </form>
  )
}
