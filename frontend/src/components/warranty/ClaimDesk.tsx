import { useEffect, useState } from 'react'
import { sellerApi, type ClaimAnswer, type WarrantyClaim } from '@/lib/shop-api'
import { outcomeLabels, showDay } from '@/lib/warranty'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { Message } from '@/components/ui/Field'
import { ClaimBadge } from '@/components/tracking/ClaimBadge'
import { ClaimSteps } from '@/components/tracking/ClaimSteps'
import { Panel, EmptyState, FilterChips, SkeletonRows } from '@/components/portal/Primitives'

type Step = { status: ClaimAnswer['status']; label: string; note: string; due?: boolean; outcome?: boolean }
const NEXT: Record<string, Step[]> = {
  pending: [
    { status: 'accepted', label: 'Duyệt bảo hành', note: 'Hướng dẫn cho khách, ví dụ mang máy tới cửa hàng khi nào', due: true },
    { status: 'rejected', label: 'Từ chối', note: 'Lý do từ chối' },
  ],
  accepted: [
    { status: 'ready', label: 'Đã xong, mời khách nhận', note: 'Cửa hàng đã sửa hay đổi gì cho khách', outcome: true },
    { status: 'accepted', label: 'Dời ngày hẹn', note: 'Lý do dời hẹn', due: true },
  ],
  ready: [{ status: 'resolved', label: 'Khách đã nhận lại', note: 'Ghi chú khi giao lại cho khách' }],
}
const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10)

const PAGE = 10
const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')
type Filter = 'open' | 'pending' | 'late' | 'all'

/** Claims of one shop, or of every shop for an administrator. Clerks see the ones waiting for approval but cannot decide them (BR-090). */
export function ClaimDesk({ providerId, canApprove, refreshKey = 0, onChanged }: {
  providerId?: string; canApprove: boolean; refreshKey?: number; onChanged?: () => void
}) {
  const [claims, setClaims] = useState<WarrantyClaim[]>()
  const [step, setStep] = useState<Step & { id: string }>()
  const [filter, setFilter] = useState<Filter>('open')
  const [term, setTerm] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const { busy, error, notice, run } = useAction()
  const load = async () => setClaims((await sellerApi.warrantyClaims()).filter(c => !providerId || c.providerId === providerId))
  useEffect(() => { void run(load) }, [providerId, refreshKey])
  const found = claims?.filter(c => plain([c.warrantyCode, c.subject, c.customerName, c.customerPhone, c.serialNumber, c.shopName].join(' ')).includes(plain(term.trim())))
  const open = found?.filter(c => NEXT[c.status]).sort((a, b) => Number(b.late) - Number(a.late)) ?? []
  const groups: Record<Filter, WarrantyClaim[]> = { open, pending: open.filter(c => c.status === 'pending'), late: open.filter(c => c.late), all: found ?? [] }
  const shown = groups[filter]

  return <div className="grid gap-5">
    <Message error={error} notice={notice}/>
    <Panel title="Yêu cầu bảo hành" subtitle="Khách nhận được thông báo sau mỗi lần cập nhật"
      toolbar={claims && <FilterChips value={filter} onChange={value => { setFilter(value); setLimit(PAGE) }} options={[
        { value: 'open', label: 'Cần xử lý', count: open.length }, { value: 'pending', label: 'Chờ duyệt', count: groups.pending.length },
        { value: 'late', label: 'Trễ hẹn', count: groups.late.length }, { value: 'all', label: 'Tất cả', count: groups.all.length }]}/>}>
      {claims && claims.length > PAGE && <div className="border-b border-outline-variant/60 px-5 py-4">
        <input type="search" value={term} onChange={e => { setTerm(e.target.value); setLimit(PAGE) }} className="shop-input" aria-label="Tìm yêu cầu bảo hành"
          placeholder={`Mã phiếu, tên khách, số điện thoại${providerId ? '' : ', cửa hàng'}`}/></div>}
      {!claims ? !error && <SkeletonRows rows={4}/> : !shown.length ? <EmptyState title="Không có yêu cầu trong mục này" hint="Yêu cầu khách gửi từ phiếu bảo hành sẽ hiện ở đây."/>
        : <ul className="divide-y divide-outline-variant/60">{shown.slice(0, limit).map(c => <li key={c.id} className="px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-60">
              <p className="flex flex-wrap items-center gap-2"><strong>{c.subject}</strong><ClaimBadge claim={c}/></p>
              <p className="mt-1">{c.description}</p>
              <p className="mt-1 text-sm text-on-surface-variant">{!providerId && c.shopName + ' · '}{c.warrantyCode} · {c.customerName}{c.customerPhone && <> · <a className="text-primary underline" href={'tel:' + c.customerPhone}>{c.customerPhone}</a></>}</p>
              <CertificateCheck claim={c}/>
              {c.dueOn && c.status === 'accepted' && <p className="mt-1 text-sm">Hẹn trả <strong>{showDay(c.dueOn)}</strong></p>}
              {c.outcome && <p className="mt-1 text-sm">Kết quả: <strong>{outcomeLabels[c.outcome]}</strong></p>}
              {c.steps.length > 0 ? <details className="mt-2"><summary className="cursor-pointer py-1 text-sm font-medium text-primary">Xem quá trình xử lý</summary><ClaimSteps createdAt={c.createdAt} steps={c.steps}/></details>
                : c.resolution && <p className="mt-1 text-sm"><strong>Đã trả lời:</strong> {c.resolution}</p>}
            </div>
            {c.status === 'pending' && !canApprove ? <p className="text-sm text-on-surface-variant">Chờ quản lý duyệt</p>
              : step?.id !== c.id && <div className="flex flex-wrap gap-2">{NEXT[c.status]?.map((n, i) => <Button key={n.label} className="h-11"
              variant={i ? 'outline' : 'default'} disabled={busy} onClick={() => setStep({ id: c.id, ...n })}>{n.label}</Button>)}</div>}
          </div>
          {step?.id === c.id && <form className="mt-3 grid sm:grid-cols-2 gap-4 rounded-xl bg-surface-container-low p-4" onSubmit={async e => {
            e.preventDefault()
            const form = new FormData(e.currentTarget)
            const text = (name: string) => String(form.get(name) ?? '').trim() || undefined
            const answer = { status: step.status, resolution: text('resolution') ?? '', dueOn: text('dueOn'), outcome: text('outcome') }
            if (await run(async () => { await sellerApi.answerClaim(c.id, answer); await load() }, 'Đã cập nhật và báo cho khách.')) { setStep(undefined); onChanged?.() }
          }}>
            {step.due && <label className="shop-label">Ngày hẹn trả<input type="date" name="dueOn" required min={today()} defaultValue={c.dueOn && c.dueOn > today() ? c.dueOn : ''} className="shop-input"/></label>}
            {step.outcome && <label className="shop-label">Kết quả<select name="outcome" required defaultValue="" className="shop-input">
              <option value="" disabled>Chọn kết quả</option>{Object.entries(outcomeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
            <label className="shop-label sm:col-span-2">{step.note}<textarea name="resolution" rows={2} required minLength={3} maxLength={1000} className="shop-input"/></label>
            <div className="flex flex-wrap gap-3 sm:col-span-2"><Button className="h-11" variant={step.status === 'rejected' ? 'danger' : 'default'} disabled={busy}>{step.label}</Button>
              <Button type="button" variant="ghost" className="h-11" onClick={() => setStep(undefined)}>Quay lại</Button></div>
          </form>}
        </li>)}</ul>}
      {shown.length > limit && <div className="border-t border-outline-variant/60 px-5 py-4"><Button variant="outline" className="h-11" onClick={() => setLimit(limit + PAGE)}>Xem thêm ({shown.length - limit})</Button></div>}
    </Panel>
  </div>
}

/** What to compare with the device before approving. */
function CertificateCheck({ claim: c }: { claim: WarrantyClaim }) {
  const inTime = c.createdAt >= c.startsAt && c.createdAt < c.endsAt
  const rows = [
    ['Thời hạn', `${showDay(c.startsAt)} đến ${showDay(c.endsAt)}, ${inTime ? 'gửi yêu cầu khi còn hạn' : 'gửi yêu cầu khi đã hết hạn'}`],
    ['Số sê-ri', c.serialNumber ?? 'Chưa ghi, hãy đối chiếu hóa đơn'],
    ['Yêu cầu khác', c.otherClaims ? `${c.otherClaims} yêu cầu khác trên phiếu này` : 'Không có'],
    ['Điều kiện', c.terms],
  ]
  return <details className="mt-1" open={c.status === 'pending'}><summary className="cursor-pointer py-1 text-sm font-medium text-primary">Kiểm tra phiếu</summary>
    <dl className="grid gap-x-4 gap-y-1 text-sm min-[420px]:grid-cols-[7rem_1fr]">{rows.map(([name, value]) => <div key={name} className="contents">
      <dt className="text-on-surface-variant">{name}</dt><dd className="min-w-0 break-words">{value}</dd></div>)}</dl></details>
}
