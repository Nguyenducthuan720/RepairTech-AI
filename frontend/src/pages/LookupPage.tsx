import { useEffect, useRef, useState } from 'react'
import { MapPin, Search } from 'lucide-react'
import { ApiError, isPhone, lookupApi, type LookupResult } from '@/lib/shop-api'
import { claimLabels, coverText, showDay } from '@/lib/warranty'
import { useAction } from '@/hooks/useAction'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/button'
import { Field, Message } from '@/components/ui/Field'
import { orderLabels, repairLabels } from '@/components/tracking/TrackingTimelineCard'

const kindOf = (r: LookupResult) => r.type === 'order' ? 'Đơn linh kiện' : r.type === 'repair' ? 'Đơn sửa chữa'
  : r.kind === 'repair' ? 'Bảo hành sửa chữa' : 'Bảo hành linh kiện'

/** Certificates by phone number (FR-100). A code adds orders, repairs and the full terms (FR-097). */
export function LookupPage({ initialPhone = '' }: { initialPhone?: string }) {
  const [results, setResults] = useState<LookupResult[]>()
  const { busy, error, run } = useAction()
  const search = (key: string, code?: string) => {
    setResults(undefined)
    void run(async () => {
      if (code && !isPhone(key)) throw new ApiError('Mã đơn chỉ tra được cùng số điện thoại. Hãy nhập số điện thoại, hoặc bỏ trống ô mã.', 400)
      setResults(await lookupApi(key, code))
    })
  }
  const started = useRef(false)
  useEffect(() => {
    if (!initialPhone || started.current) return
    started.current = true
    search(initialPhone)
  }, [])
  const active = results?.filter(r => r.type === 'warranty' && r.active).length ?? 0
  const listed = results?.every(r => r.type === 'warranty')

  return <div className="shop-page max-w-[860px]">
    <h1 className="shop-title">Tra cứu bảo hành</h1>
    <p className="mt-3 text-on-surface-variant">Nhập số điện thoại đã dùng khi mua hoặc sửa, hoặc số sê-ri, IMEI trên máy. Không cần đăng nhập. Phiếu bảo hành có ngay khi hàng giao thành công hoặc máy sửa xong.</p>
    <form className="shop-sheet mt-6 grid sm:grid-cols-[1fr_1fr_auto] items-start gap-5" onSubmit={e => {
      e.preventDefault()
      const form = new FormData(e.currentTarget)
      search(String(form.get('phone')), String(form.get('code')).trim() || undefined)
    }}>
      <Field label="Số điện thoại, sê-ri hoặc IMEI" name="phone" required placeholder="0901 234 567" minLength={5} maxLength={40} defaultValue={initialPhone}/>
      <Field label="Mã đơn hoặc mã phiếu (nếu có)" name="code" placeholder="BH-1A2B3C4D" autoComplete="off" autoCapitalize="characters"
        pattern="\s*#?([A-Za-z]{2}-)?[0-9A-Fa-f]{8}\s*" title="8 ký tự gồm số và chữ A đến F, có thể kèm BH-, DH- hoặc SC- ở đầu" maxLength={20}
        hint="Thêm mã để xem đơn hàng, đơn sửa và điều kiện bảo hành."/>
      <Button disabled={busy} className="h-12 px-6 text-base sm:mt-8"><Search size={19} aria-hidden="true"/>Tra cứu</Button>
    </form>
    <div className="mt-5 grid gap-5" aria-live="polite">
      <Message error={error}/>
      {busy && !results && <p role="status">Đang tra cứu…</p>}
      {results && listed && <p className="font-semibold">Có {results.length} phiếu bảo hành, {active} phiếu còn hạn</p>}
      {results?.map((r, i) => <article key={r.code + i} className="shop-sheet">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <p className="font-semibold text-primary">{kindOf(r)} {r.code}</p>
            <h2 className="mt-1.5 text-xl font-bold">{r.type === 'order' ? r.items.join(', ') : r.subject}</h2>
          </div>
          {r.type === 'warranty' ? <Badge variant={r.active ? 'success' : 'neutral'} className="text-sm">{coverText(r.endsAt)}</Badge>
            : <Badge variant={r.status === 'completed' ? 'success' : r.status === 'cancelled' ? 'neutral' : 'warning'} className="text-sm">
              {(r.type === 'order' ? orderLabels : repairLabels)[r.status] ?? r.status}</Badge>}
        </div>
        {r.type === 'warranty' ? <>
          <p className="mt-3">Từ {showDay(r.startsAt)} đến <strong>{showDay(r.endsAt)}</strong></p>
          {r.terms && <p className="mt-1.5 text-on-surface-variant">{r.terms}</p>}
          {r.claim && <p className="mt-3">Yêu cầu bảo hành gần nhất: <strong>{claimLabels[r.claim.status]}</strong>
            {r.claim.status === 'accepted' && r.claim.dueOn && <>, hẹn trả {showDay(r.claim.dueOn)}</>}</p>}
        </> : <p className="mt-3">Tạo ngày {showDay(r.createdAt)}</p>}
        <p className="mt-3 flex gap-2 text-on-surface-variant"><MapPin size={18} className="mt-1 shrink-0" aria-hidden="true"/>{r.shop.name}, {r.shop.address}</p>
      </article>)}
    </div>
    <section className="mt-10 grid sm:grid-cols-2 gap-x-10 gap-y-7">
      <div><h2 className="shop-heading">Khi mang máy đi bảo hành</h2>
        <ul className="mt-3 list-disc pl-5 space-y-1.5 text-on-surface-variant">
          <li>Gửi yêu cầu trong mục Đơn hàng, tab Bảo hành để cửa hàng hẹn trước.</li>
          <li>Sao lưu dữ liệu. Bảo hành thường không gồm dữ liệu trong máy.</li>
          <li>Mang theo số điện thoại, mã phiếu hoặc số sê-ri, và phụ kiện liên quan.</li>
        </ul></div>
      <div><h2 className="shop-heading">Trường hợp thường bị từ chối</h2>
        <ul className="mt-3 list-disc pl-5 space-y-1.5 text-on-surface-variant">
          <li>Rơi vỡ, vào nước, cháy nổ hoặc côn trùng làm hỏng.</li>
          <li>Tem hoặc số sê-ri bị rách, mờ hay không khớp.</li>
          <li>Tự tháo sửa hoặc lắp linh kiện không phù hợp.</li>
        </ul>
        <p className="mt-3 text-sm text-on-surface-variant">Điều kiện áp dụng là nội dung ghi trên phiếu của bạn.</p></div>
    </section>
  </div>
}
