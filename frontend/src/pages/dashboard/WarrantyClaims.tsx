import { useEffect, useState } from 'react'
import { sellerApi, type WarrantyClaim } from '@/lib/shop-api'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { Message } from '@/components/ui/Field'
import { AdminPanel, EmptyState, formatDate, SkeletonRows, StatusBadge } from '@/pages/admin/components/AdminPrimitives'

const NEXT: Record<string, { status: 'accepted' | 'rejected' | 'resolved'; label: string; note: string }[]> = {
  pending: [
    { status: 'accepted', label: 'Tiếp nhận', note: 'Hướng dẫn cho khách, ví dụ mang máy tới cửa hàng khi nào' },
    { status: 'rejected', label: 'Từ chối', note: 'Lý do từ chối' },
  ],
  accepted: [{ status: 'resolved', label: 'Đã xử lý xong', note: 'Cửa hàng đã đổi hay sửa gì cho khách' }],
}

export function WarrantyClaims({ providerId, onChanged }: { providerId: string; onChanged: () => void }) {
  const [claims, setClaims] = useState<WarrantyClaim[]>()
  const [step, setStep] = useState<{ id: string; status: 'accepted' | 'rejected' | 'resolved'; note: string; label: string }>()
  const { busy, error, notice, run } = useAction()
  const load = async () => setClaims((await sellerApi.warrantyClaims()).filter(c => c.providerId === providerId))
  useEffect(() => { setClaims(undefined); void run(load) }, [providerId])

  return <div className="grid gap-4">
    <Message error={error} notice={notice}/>
    <AdminPanel title="Yêu cầu bảo hành" subtitle="Khách nhận được thông báo sau mỗi lần cập nhật">
      {!claims ? !error && <SkeletonRows rows={4}/> : !claims.length ? <EmptyState title="Chưa có yêu cầu bảo hành" hint="Yêu cầu khách gửi từ phiếu bảo hành sẽ hiện ở đây."/>
        : <ul className="divide-y divide-outline-variant/60">{claims.map(c => <li key={c.id} className="px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-60">
              <p className="flex flex-wrap items-center gap-2"><strong>{c.subject}</strong><StatusBadge status={c.status} label={c.status === 'pending' ? 'Chờ tiếp nhận' : c.status === 'resolved' ? 'Đã xử lý' : undefined}/></p>
              <p className="mt-1">{c.description}</p>
              <p className="mt-1 text-sm text-on-surface-variant">{c.customerName}{c.customerPhone && <> · <a className="text-primary underline" href={'tel:' + c.customerPhone}>{c.customerPhone}</a></>} · Gửi {formatDate(c.createdAt)} · Bảo hành đến {formatDate(c.endsAt)}</p>
              {c.resolution && <p className="mt-1 text-sm"><strong>Đã trả lời:</strong> {c.resolution}</p>}
            </div>
            {step?.id !== c.id && <div className="flex flex-wrap gap-2">{NEXT[c.status]?.map(n => <Button key={n.status} className="h-11"
              variant={n.status === 'rejected' ? 'outline' : 'default'} disabled={busy} onClick={() => setStep({ id: c.id, ...n })}>{n.label}</Button>)}</div>}
          </div>
          {step?.id === c.id && <form className="mt-3 grid gap-3 rounded-xl bg-surface-container-low p-4" onSubmit={async e => {
            e.preventDefault()
            const resolution = String(new FormData(e.currentTarget).get('resolution')).trim()
            if (await run(async () => { await sellerApi.answerClaim(c.id, step.status, resolution); await load() }, 'Đã cập nhật và báo cho khách.')) { setStep(undefined); onChanged() }
          }}>
            <label className="shop-label">{step.note}<textarea name="resolution" rows={2} required minLength={3} maxLength={1000} defaultValue={c.resolution ?? ''} className="shop-input"/></label>
            <div className="flex flex-wrap gap-3"><Button className="h-11" variant={step.status === 'rejected' ? 'danger' : 'default'} disabled={busy}>{step.label}</Button>
              <Button type="button" variant="ghost" className="h-11" onClick={() => setStep(undefined)}>Quay lại</Button></div>
          </form>}
        </li>)}</ul>}
    </AdminPanel>
  </div>
}
