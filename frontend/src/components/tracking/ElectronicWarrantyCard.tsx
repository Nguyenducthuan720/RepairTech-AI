import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import type { WarrantyItem } from '@/types/domain'
import { Button } from '@/components/ui/button'

const requestStatus: Record<string,string> = {
  pending: 'Đang chờ', submitted: 'Đã gửi', accepted: 'Đã tiếp nhận', approved: 'Đã duyệt',
  rejected: 'Từ chối', processing: 'Đang xử lý', resolved: 'Đã giải quyết', completed: 'Hoàn tất',
}

export function ElectronicWarrantyCard({ warranties, busy, onSubmitClaim }: {
  warranties: WarrantyItem[]
  busy: boolean
  onSubmitClaim: (id: string, description: string) => Promise<boolean>
}) {
  const [claimId, setClaimId] = useState('')
  if (!warranties.length) return <section className="shop-sheet text-center py-12">
    <ShieldCheck size={46} className="mx-auto text-primary mb-4"/>
    <h2 className="shop-heading">Chưa có phiếu bảo hành</h2>
    <p className="text-on-surface-variant mt-3">Phiếu bảo hành sẽ xuất hiện tại đây khi đơn đủ điều kiện.</p>
  </section>
  return <>{warranties.map(w => <article key={w.id} className="shop-sheet">
    <header className="flex flex-wrap justify-between gap-3">
      <h2 className="text-xl flex items-center gap-3 font-semibold"><ShieldCheck className="text-primary"/>BH-{w.id.slice(0,8).toUpperCase()}</h2>
      <span className={w.active ? 'font-semibold text-secondary' : 'text-slate-600'}>{w.active ? 'Còn hiệu lực' : 'Ngoài thời hạn'}</span>
    </header>
    <p className="my-3 text-on-surface-variant">{new Date(w.startsAt).toLocaleDateString('vi-VN')} – {new Date(w.endsAt).toLocaleDateString('vi-VN')}</p>
    <p>{w.terms}</p>
    {w.requests.map(req => <div key={req.id} className="border-t border-slate-200 mt-4 pt-4">
      <strong>{requestStatus[req.status] || req.status}</strong> · {new Date(req.createdAt).toLocaleDateString('vi-VN')}
      <p>{req.description}</p>{req.resolution && <p>{req.resolution}</p>}
    </div>)}
    {w.active && (claimId === w.id ?
      <form className="mt-4" onSubmit={async e => {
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
      <Button disabled={busy} className="mt-4 text-base h-12" variant="outline" onClick={() => setClaimId(w.id)}>Yêu cầu bảo hành</Button>)}
  </article>)}</>
}
