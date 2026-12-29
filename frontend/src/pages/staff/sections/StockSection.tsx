import { useEffect, useMemo, useState } from 'react'
import { Pencil, Search } from 'lucide-react'
import { sellerApi, type SellerProduct } from '@/lib/shop-api'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { Field, Message } from '@/components/ui/Field'
import { PartImage } from '@/components/ui/PartImage'
import { EmptyState, FilterChips, Panel, SkeletonRows } from '@/components/portal/Primitives'

const PAGE = 20

/** Staff count stock; names, prices and photos stay with the manager (BR-073). */
export function StockSection({ providerId, onChanged }: { providerId: string; onChanged: () => void }) {
  const [rows, setRows] = useState<SellerProduct[]>()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'low'>('all')
  const [limit, setLimit] = useState(PAGE)
  const [editing, setEditing] = useState('')
  const { busy, error, notice, run } = useAction()
  const load = async () => setRows((await sellerApi.products(providerId)).filter(p => p.status === 'published'))
  useEffect(() => { void run(load) }, [providerId])

  const low = rows?.filter(p => p.available <= 2) ?? []
  const shown = useMemo(() => {
    const term = query.trim().toLowerCase()
    return (rows ?? []).filter(p => (filter === 'all' || p.available <= 2) && (!term || [p.name, p.sku, p.brand].some(v => v.toLowerCase().includes(term))))
  }, [rows, query, filter])

  return <div className="grid gap-5">
    <Message error={error} notice={notice} />
    <Panel title="Tồn kho" subtitle="Sửa khi kiểm đếm thực tế khác với số trên hệ thống"
      toolbar={rows && <FilterChips value={filter} onChange={f => { setFilter(f); setLimit(PAGE) }} options={[
        { value: 'all', label: 'Tất cả', count: rows.length }, { value: 'low', label: 'Sắp hết', count: low.length }]} />}>
      <label className="relative block p-4 border-b border-outline-variant"><Search size={18} className="absolute left-8 top-1/2 -translate-y-1/2 text-on-surface-variant" />
        <input type="search" aria-label="Tìm mặt hàng" className="shop-input pl-11" placeholder="Tên, SKU hoặc hãng" value={query} onChange={e => { setQuery(e.target.value); setLimit(PAGE) }} /></label>
      {!rows ? !error && <SkeletonRows rows={5} /> : !shown.length ? <EmptyState title="Không có mặt hàng phù hợp" hint="Thử từ khóa khác hoặc chọn Tất cả." />
        : <ul className="divide-y divide-outline-variant/60">{shown.slice(0, limit).map(p => <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
          <PartImage imageUrl={p.imageUrl} categoryCode={p.categoryCode} alt="" className="size-12 object-contain shrink-0" />
          <div className="min-w-0 flex-1 basis-48"><p className="font-medium line-clamp-2">{p.name}</p>
            <p className="text-sm text-on-surface-variant">{p.sku}{p.reserved > 0 && ` · đang giữ ${p.reserved} cho đơn hàng`}</p></div>
          {editing !== p.id ? <>
            <strong className={'tabular-nums ' + (p.available <= 2 ? 'text-error' : '')}>Còn {p.available}</strong>
            <Button variant="outline" className="h-11" aria-label={'Sửa số lượng ' + p.name} onClick={() => setEditing(p.id)}><Pencil size={16} />Sửa</Button>
          </> : <form className="flex w-full flex-wrap items-end gap-3 rounded-xl bg-surface-container-low p-4" onSubmit={async e => {
            e.preventDefault()
            const onHand = Number(new FormData(e.currentTarget).get('onHand'))
            if (await run(async () => { await sellerApi.stock(p.id, onHand); await load() }, `Đã cập nhật số lượng ${p.name}.`)) { setEditing(''); onChanged() }
          }}>
            <Field label="Số lượng đếm được trong kho" name="onHand" type="number" min={p.reserved} max={1000000} required defaultValue={p.onHand}
              hint={p.reserved ? `Gồm cả ${p.reserved} chiếc đang giữ cho đơn hàng` : undefined} className="min-w-48 flex-1" />
            <Button className="h-12" disabled={busy}>Lưu</Button>
            <Button type="button" variant="ghost" className="h-12" onClick={() => setEditing('')}>Đóng</Button>
          </form>}
        </li>)}</ul>}
      {shown.length > limit && <div className="p-4 text-center"><Button variant="outline" className="h-11" onClick={() => setLimit(n => n + PAGE)}>Xem thêm</Button></div>}
    </Panel>
  </div>
}
