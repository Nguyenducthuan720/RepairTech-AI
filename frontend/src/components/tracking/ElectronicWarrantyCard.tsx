import { useState } from 'react'
import { MapPin, ShieldCheck } from 'lucide-react'
import type { WarrantyItem } from '@/types/domain'
import { claimLabels, coverText, daysLeft, outcomeLabels, showDay } from '@/lib/warranty'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/button'
import { ClaimSteps } from '@/components/tracking/ClaimSteps'

export function ElectronicWarrantyCard({ warranties, busy, onSubmitClaim }: {
  warranties: WarrantyItem[]
  busy: boolean
  onSubmitClaim: (id: string, description: string) => Promise<boolean>
}) {
  const [claimId, setClaimId] = useState('')
  if (!warranties.length) return <section className="shop-sheet text-center py-12">
    <ShieldCheck size={46} className="mx-auto text-primary mb-4"/>
    <h2 className="shop-heading">Chưa có phiếu bảo hành</h2>
    <p className="text-on-surface-variant mt-3">Phiếu được cấp tự động khi hàng giao thành công hoặc khi bạn nhận máy đã sửa.</p>
  </section>
  return <>{warranties.map(w => {
    const open = w.requests.some(r => ['pending', 'accepted', 'ready'].includes(r.status))
    return <article key={w.id} className="shop-sheet">
      <header className="flex flex-wrap justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <p className="flex items-center gap-2 font-semibold text-primary"><ShieldCheck size={19} aria-hidden="true"/>{w.code}</p>
          <h2 className="mt-1.5 text-xl font-bold">{w.subject}</h2>
          {w.sku && <p className="mt-1 text-sm text-on-surface-variant">Mã hàng {w.sku}</p>}
        </div>
        <Badge variant={!w.active ? 'neutral' : daysLeft(w.endsAt) <= 30 ? 'warning' : 'success'} className="self-start text-sm">{coverText(w.endsAt)}</Badge>
      </header>
      <p className="mt-4">Bảo hành từ {showDay(w.startsAt)} đến <strong>{showDay(w.endsAt)}</strong></p>
      {w.shop && <p className="mt-1.5 flex gap-2 text-on-surface-variant"><MapPin size={18} className="mt-1 shrink-0" aria-hidden="true"/>{w.shop.name}, {w.shop.address}</p>}
      <p className="mt-3 text-on-surface-variant">{w.terms}</p>
      {w.requests.map(req => <section key={req.id} className="border-t border-outline-variant mt-5 pt-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={req.status === 'rejected' ? 'danger' : req.status === 'resolved' ? 'success' : 'warning'} className="text-sm">{claimLabels[req.status] ?? req.status}</Badge>
          {req.outcome && <strong>{outcomeLabels[req.outcome]}</strong>}
          {req.status === 'accepted' && req.dueOn && <span>Hẹn trả <strong>{showDay(req.dueOn)}</strong></span>}
        </div>
        <p className="mt-2">{req.description}</p>
        <ClaimSteps createdAt={req.createdAt} steps={req.steps}/>
        {!req.steps.length && req.resolution && <p className="mt-2">{req.resolution}</p>}
      </section>)}
      {w.active && !open && (claimId === w.id ?
        <form className="mt-5" onSubmit={async e => {
          e.preventDefault()
          const text = String(new FormData(e.currentTarget).get('issue')).trim()
          if (await onSubmitClaim(w.id,text)) setClaimId('')
        }}>
          <label className="shop-label">Mô tả sự cố<textarea name="issue" className="shop-input" rows={3} required minLength={5} maxLength={1000}/></label>
          <div className="flex gap-3 mt-4">
            <Button disabled={busy} className="text-base h-12">Gửi yêu cầu</Button>
            <Button disabled={busy} className="text-base h-12" type="button" variant="outline" onClick={() => setClaimId('')}>Đóng</Button>
          </div>
        </form> :
        <Button disabled={busy} className="mt-5 text-base h-12" variant="outline" onClick={() => setClaimId(w.id)}>Yêu cầu bảo hành</Button>)}
    </article>
  })}</>
}
