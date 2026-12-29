import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { sellerApi, type ClaimAnswer, type IssuedWarranties, type WarrantyClaim } from '@/lib/shop-api'
import { claimLabels, coverText, outcomeLabels, showDay } from '@/lib/warranty'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { Message } from '@/components/ui/Field'
import { ClaimBadge } from '@/components/tracking/ClaimBadge'
import { ClaimSteps } from '@/components/tracking/ClaimSteps'
import { Panel, EmptyState, FilterChips, SkeletonRows, StatusBadge } from '@/components/portal/Primitives'

type Step = { status: ClaimAnswer['status']; label: string; note: string; due?: boolean; outcome?: boolean }
const NEXT: Record<string, Step[]> = {
  pending: [
    { status: 'accepted', label: 'Tiếp nhận', note: 'Hướng dẫn cho khách, ví dụ mang máy tới cửa hàng khi nào', due: true },
    { status: 'rejected', label: 'Từ chối', note: 'Lý do từ chối' },
  ],
  accepted: [
    { status: 'ready', label: 'Đã xong, mời khách nhận', note: 'Cửa hàng đã sửa hay đổi gì cho khách', outcome: true },
    { status: 'accepted', label: 'Dời ngày hẹn', note: 'Lý do dời hẹn', due: true },
  ],
  ready: [{ status: 'resolved', label: 'Khách đã nhận lại', note: 'Ghi chú khi giao lại cho khách' }],
}
const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10)
export function WarrantySection({ providerId, onChanged }: { providerId: string; onChanged: () => void }) {
  const [claims, setClaims] = useState<WarrantyClaim[]>()
  const [step, setStep] = useState<Step & { id: string }>()
  const [filter, setFilter] = useState<'open' | 'all'>('open')
  const { busy, error, notice, run } = useAction()
  const load = async () => setClaims((await sellerApi.warrantyClaims()).filter(c => c.providerId === providerId))
  useEffect(() => { setClaims(undefined); void run(load) }, [providerId])
  const open = claims?.filter(c => NEXT[c.status]).sort((a, b) => Number(b.late) - Number(a.late)) ?? []
  const shown = filter === 'open' ? open : claims ?? []

  return <div className="grid gap-5">
    <Message error={error} notice={notice}/>
    <Panel title="Yêu cầu bảo hành" subtitle="Khách nhận được thông báo sau mỗi lần cập nhật"
      toolbar={claims && <FilterChips value={filter} onChange={setFilter} options={[
        { value: 'open', label: 'Cần xử lý', count: open.length }, { value: 'all', label: 'Tất cả', count: claims.length }]}/>}>
      {!claims ? !error && <SkeletonRows rows={4}/> : !shown.length ? <EmptyState title="Không có yêu cầu cần xử lý" hint="Yêu cầu khách gửi từ phiếu bảo hành sẽ hiện ở đây."/>
        : <ul className="divide-y divide-outline-variant/60">{shown.map(c => <li key={c.id} className="px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-60">
              <p className="flex flex-wrap items-center gap-2"><strong>{c.subject}</strong><ClaimBadge claim={c}/></p>
              <p className="mt-1">{c.description}</p>
              <p className="mt-1 text-sm text-on-surface-variant">{c.warrantyCode} · {c.customerName}{c.customerPhone && <> · <a className="text-primary underline" href={'tel:' + c.customerPhone}>{c.customerPhone}</a></>} · Bảo hành đến {showDay(c.endsAt)}</p>
              {c.dueOn && c.status === 'accepted' && <p className="mt-1 text-sm">Hẹn trả <strong>{showDay(c.dueOn)}</strong></p>}
              {c.outcome && <p className="mt-1 text-sm">Kết quả: <strong>{outcomeLabels[c.outcome]}</strong></p>}
              {c.steps.length > 0 ? <details className="mt-2"><summary className="cursor-pointer py-1 text-sm font-medium text-primary">Xem quá trình xử lý</summary><ClaimSteps createdAt={c.createdAt} steps={c.steps}/></details>
                : c.resolution && <p className="mt-1 text-sm"><strong>Đã trả lời:</strong> {c.resolution}</p>}
            </div>
            {step?.id !== c.id && <div className="flex flex-wrap gap-2">{NEXT[c.status]?.map((n, i) => <Button key={n.label} className="h-11"
              variant={i ? 'outline' : 'default'} disabled={busy} onClick={() => setStep({ id: c.id, ...n })}>{n.label}</Button>)}</div>}
          </div>
          {step?.id === c.id && <form className="mt-3 grid sm:grid-cols-2 gap-4 rounded-xl bg-surface-container-low p-4" onSubmit={async e => {
            e.preventDefault()
            const form = new FormData(e.currentTarget)
            const text = (name: string) => String(form.get(name) ?? '').trim() || undefined
            const answer = { status: step.status, resolution: text('resolution') ?? '', dueOn: text('dueOn'), outcome: text('outcome') }
            if (await run(async () => { await sellerApi.answerClaim(c.id, answer); await load() }, 'Đã cập nhật và báo cho khách.')) { setStep(undefined); onChanged() }
          }}>
            {step.due && <label className="shop-label">Ngày hẹn trả<input type="date" name="dueOn" required min={today()} defaultValue={c.dueOn && c.dueOn > today() ? c.dueOn : ''} className="shop-input"/></label>}
            {step.outcome && <label className="shop-label">Kết quả<select name="outcome" required defaultValue="" className="shop-input">
              <option value="" disabled>Chọn kết quả</option>{Object.entries(outcomeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
            <label className="shop-label sm:col-span-2">{step.note}<textarea name="resolution" rows={2} required minLength={3} maxLength={1000} className="shop-input"/></label>
            <div className="flex flex-wrap gap-3 sm:col-span-2"><Button className="h-11" variant={step.status === 'rejected' ? 'danger' : 'default'} disabled={busy}>{step.label}</Button>
              <Button type="button" variant="ghost" className="h-11" onClick={() => setStep(undefined)}>Quay lại</Button></div>
          </form>}
        </li>)}</ul>}
    </Panel>
    <IssuedList providerId={providerId}/>
  </div>
}

type State = '' | 'active' | 'expiring' | 'expired'

function IssuedList({ providerId }: { providerId: string }) {
  const [data, setData] = useState<IssuedWarranties>()
  const [state, setState] = useState<State>('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState('')
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let active = true
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ page: String(page) })
      if (query.trim()) params.set('q', query.trim())
      if (state) params.set('state', state)
      sellerApi.issuedWarranties(providerId, params).then(d => { if (active) { setData(d); setError('') } })
        .catch(() => { if (active) setError('Không tải được danh sách phiếu bảo hành.') })
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [providerId, query, state, page, version])
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 1)))

  return <Panel title="Phiếu bảo hành đã cấp" subtitle="Tra khi khách mang hàng tới quầy"
    toolbar={data && <FilterChips value={state} onChange={v => { setState(v); setPage(1) }} options={[
      { value: '', label: 'Tất cả', count: data.counts.all }, { value: 'active', label: 'Còn hạn', count: data.counts.active },
      { value: 'expiring', label: 'Hết hạn trong 30 ngày', count: data.counts.expiring }, { value: 'expired', label: 'Đã hết hạn', count: data.counts.expired }]}/>}>
    <label className="relative block px-5 py-4">
      <Search size={19} className="absolute left-9 top-1/2 -translate-y-1/2 text-on-surface-variant" aria-hidden="true"/>
      <input type="search" aria-label="Tìm phiếu bảo hành" placeholder="Mã phiếu, sê-ri, tên khách, số điện thoại hoặc sản phẩm" maxLength={100}
        className="shop-input pl-11" value={query} onChange={e => { setQuery(e.target.value); setPage(1) }}/>
    </label>
    {error ? <div className="px-5 pb-5"><Message error={error}/></div> : !data ? <SkeletonRows rows={4}/> : !data.items.length
      ? <EmptyState title="Không có phiếu nào" hint={query || state ? 'Thử từ khóa hoặc bộ lọc khác.' : 'Phiếu được cấp tự động khi khách nhận hàng hoặc nghiệm thu máy.'}/>
      : <ul className="divide-y divide-outline-variant/60 border-t border-outline-variant/60">{data.items.map(w => <li key={w.id} className="px-5 py-3.5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <p className="font-semibold">{w.subject}</p>
          <p className="mt-0.5 text-sm text-on-surface-variant">{w.code} · {w.customerName}{w.customerPhone && ' · ' + w.customerPhone}</p>
          <p className="mt-0.5 text-sm text-on-surface-variant">{showDay(w.startsAt)} đến {showDay(w.endsAt)}{w.claims > 0 && ` · Đã bảo hành ${w.claims} lần`}</p>
          {editing === w.id ? <form className="mt-2 flex flex-wrap gap-2" onSubmit={e => {
            e.preventDefault()
            sellerApi.setSerial(providerId, w.id, String(new FormData(e.currentTarget).get('serial')).trim())
              .then(() => { setEditing(''); setVersion(v => v + 1) }).catch(() => setError('Chưa lưu được số sê-ri. Hãy thử lại.'))
          }}><input name="serial" autoFocus required defaultValue={w.serialNumber ?? ''} aria-label="Số sê-ri hoặc IMEI" maxLength={40}
              pattern="\s*[A-Za-z0-9][A-Za-z0-9 \-]{3,38}[A-Za-z0-9]\s*" title="5 đến 40 chữ, số" className="shop-input min-w-0 flex-1 basis-48"/>
            <Button className="h-12">Lưu</Button><Button type="button" variant="ghost" className="h-12" onClick={() => setEditing('')}>Đóng</Button></form>
            : <button type="button" className="min-h-11 text-sm font-semibold text-primary underline underline-offset-4" onClick={() => setEditing(w.id)}>
              {w.serialNumber ? `S/N ${w.serialNumber}` : 'Ghi số sê-ri'}</button>}
        </div>
        <StatusBadge status={w.active ? 'active' : 'expired'} label={coverText(w.endsAt)}/>
      </li>)}</ul>}
    {pages > 1 && <div className="flex items-center justify-center gap-4 border-t border-outline-variant/60 p-4">
      <Button variant="outline" className="h-11" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Trước</Button>
      <span className="tabular-nums">{page}/{pages}</span>
      <Button variant="outline" className="h-11" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Sau</Button>
    </div>}
  </Panel>
}
