import { useState } from 'react'
import { MapPin, Search } from 'lucide-react'
import { lookupApi, type LookupResult } from '@/lib/shop-api'
import { claimLabels, coverText, showDay } from '@/lib/warranty'
import { useAction } from '@/hooks/useAction'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/button'
import { Field, Message } from '@/components/ui/Field'
import { orderLabels, repairLabels } from '@/components/tracking/TrackingTimelineCard'

const KIND = { warranty: 'Phiếu bảo hành', order: 'Đơn linh kiện', repair: 'Đơn sửa chữa' }

/** Warranty, order and repair status for people without an account at hand (FR-097). */
export function LookupPage() {
  const [results, setResults] = useState<LookupResult[]>()
  const { busy, error, run } = useAction()
  return <div className="shop-page max-w-[860px]">
    <h1 className="shop-title">Tra cứu bảo hành, đơn hàng</h1>
    <p className="mt-3 text-on-surface-variant">Không cần đăng nhập. Mã nằm trong phiếu bảo hành hoặc trang đơn hàng. Với đơn sửa chữa, dùng số điện thoại trong hồ sơ tài khoản.</p>
    <form className="shop-sheet mt-6 grid sm:grid-cols-[1fr_1fr_auto] items-start gap-5" onSubmit={e => {
      e.preventDefault()
      const form = new FormData(e.currentTarget)
      setResults(undefined)
      void run(async () => setResults(await lookupApi(String(form.get('code')), String(form.get('phone')))))
    }}>
      <Field label="Mã tra cứu" name="code" required placeholder="BH-1A2B3C4D" autoComplete="off" autoCapitalize="characters"
        pattern="\s*#?([A-Za-z]{2}-)?[0-9A-Fa-f]{8}\s*" title="8 ký tự gồm số và chữ A đến F, có thể kèm BH-, DH- hoặc SC- ở đầu" maxLength={20}/>
      <Field label="Số điện thoại đã đặt" name="phone" required type="tel" autoComplete="tel" placeholder="0901 234 567" maxLength={16}/>
      <Button disabled={busy} className="h-12 px-6 text-base sm:mt-8"><Search size={19} aria-hidden="true"/>Tra cứu</Button>
    </form>
    <div className="mt-5 grid gap-5" aria-live="polite">
      <Message error={error}/>
      {results?.map(r => <article key={r.code} className="shop-sheet">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <p className="font-semibold text-primary">{KIND[r.type]} {r.code}</p>
            <h2 className="mt-1.5 text-xl font-bold">{r.type === 'order' ? r.items.join(', ') : r.subject}</h2>
          </div>
          {r.type === 'warranty' ? <Badge variant={r.active ? 'success' : 'neutral'} className="text-sm">{coverText(r.endsAt)}</Badge>
            : <Badge variant={r.status === 'completed' ? 'success' : r.status === 'cancelled' ? 'neutral' : 'warning'} className="text-sm">
              {(r.type === 'order' ? orderLabels : repairLabels)[r.status] ?? r.status}</Badge>}
        </div>
        {r.type === 'warranty' ? <>
          <p className="mt-3">Từ {showDay(r.startsAt)} đến <strong>{showDay(r.endsAt)}</strong></p>
          <p className="mt-1.5 text-on-surface-variant">{r.terms}</p>
          {r.claim && <p className="mt-3">Yêu cầu bảo hành gần nhất: <strong>{claimLabels[r.claim.status]}</strong>
            {r.claim.status === 'accepted' && r.claim.dueOn && <>, hẹn trả {showDay(r.claim.dueOn)}</>}</p>}
        </> : <p className="mt-3">Tạo ngày {showDay(r.createdAt)}</p>}
        <p className="mt-3 flex gap-2 text-on-surface-variant"><MapPin size={18} className="mt-1 shrink-0" aria-hidden="true"/>{r.shop.name}, {r.shop.address}</p>
      </article>)}
    </div>
  </div>
}
