import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { sellerApi, type IssuedWarranties } from '@/lib/shop-api'
import { coverText, showDay } from '@/lib/warranty'
import { Button } from '@/components/ui/button'
import { Message } from '@/components/ui/Field'
import { Panel, EmptyState, FilterChips, SkeletonRows, StatusBadge } from '@/components/portal/Primitives'

type State = '' | 'active' | 'expiring' | 'expired'

/** Certificates already issued: one shop's, or every shop's for an administrator (BR-090). */
export function IssuedList({ providerId }: { providerId?: string }) {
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

  return <Panel title="Phiếu bảo hành đã cấp" subtitle={providerId ? 'Tra khi khách mang hàng tới quầy' : 'Phiếu của mọi cửa hàng'}
    toolbar={data && <FilterChips value={state} onChange={v => { setState(v); setPage(1) }} options={[
      { value: '', label: 'Tất cả', count: data.counts.all }, { value: 'active', label: 'Còn hạn', count: data.counts.active },
      { value: 'expiring', label: 'Hết hạn trong 30 ngày', count: data.counts.expiring }, { value: 'expired', label: 'Đã hết hạn', count: data.counts.expired }]}/>}>
    <label className="relative block px-5 py-4">
      <Search size={19} className="absolute left-9 top-1/2 -translate-y-1/2 text-on-surface-variant" aria-hidden="true"/>
      <input type="search" aria-label="Tìm phiếu bảo hành" placeholder={`Mã phiếu, sê-ri, số điện thoại, tên khách${providerId ? '' : ', cửa hàng'}`} maxLength={100}
        className="shop-input pl-11" value={query} onChange={e => { setQuery(e.target.value); setPage(1) }}/>
    </label>
    {error ? <div className="px-5 pb-5"><Message error={error}/></div> : !data ? <SkeletonRows rows={4}/> : !data.items.length
      ? <EmptyState title="Không có phiếu nào" hint={query || state ? 'Thử từ khóa hoặc bộ lọc khác.' : 'Phiếu được cấp tự động khi khách nhận hàng hoặc nhận máy đã sửa.'}/>
      : <ul className="divide-y divide-outline-variant/60 border-t border-outline-variant/60">{data.items.map(w => <li key={w.id} className="px-5 py-3.5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <p className="font-semibold">{w.subject}</p>
          <p className="mt-0.5 text-sm text-on-surface-variant">{!providerId && w.shopName + ' · '}{w.code} · {w.customerName}{w.customerPhone && ' · ' + w.customerPhone}</p>
          <p className="mt-0.5 text-sm text-on-surface-variant">{showDay(w.startsAt)} đến {showDay(w.endsAt)}{w.claims > 0 && ` · Khách đã gửi ${w.claims} yêu cầu`}</p>
          <details className="mt-0.5"><summary className="cursor-pointer py-1 text-sm font-medium text-primary">Điều kiện bảo hành</summary><p className="text-sm">{w.terms}</p></details>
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
