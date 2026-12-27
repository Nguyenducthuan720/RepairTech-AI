import { useEffect, useState } from 'react'
import { useAction } from '@/hooks/useAction'
import { adminApi, type AdminCompatibilityRow } from '@/lib/admin-api'
import { catalogApi } from '@/lib/shop-api'
import type { DeviceModel } from '@/types/domain'
import { Button } from '@/components/ui/button'
import { Message } from '@/components/ui/Field'
import { ModelPicker } from '@/components/ui/ModelPicker'

type Status = 'verified' | 'incompatible' | 'unknown'
type Part = { id: string; name: string; sku: string }
const input = 'h-11 w-full rounded-lg border border-outline-variant bg-white px-3 font-normal'

/** Records whether one part fits one machine. Editing keeps the pair and changes only the conclusion. */
export function CompatibilityForm({ models, row, onDone, onCancel }: {
  models: DeviceModel[]; row?: AdminCompatibilityRow; onDone: (notice: string) => void; onCancel: () => void
}) {
  const { busy, error, run } = useAction()
  const [modelId, setModelId] = useState('')
  const [query, setQuery] = useState('')
  const [parts, setParts] = useState<Part[]>([])
  const [part, setPart] = useState<Part>()
  const [status, setStatus] = useState<Status>((row?.status as Status) ?? 'verified')
  const [source, setSource] = useState(row?.sourceRef ?? '')

  useEffect(() => {
    const q = query.trim()
    if (part || q.length < 2) { setParts([]); return }
    let active = true
    const timer = setTimeout(() => {
      catalogApi.products(new URLSearchParams({ q, pageSize: '8' })).then(p => { if (active) setParts(p.items) }).catch(() => { if (active) setParts([]) })
    }, 300)
    return () => { active = false; clearTimeout(timer) }
  }, [query, part])

  const productId = row?.productId ?? part?.id
  const deviceModelId = row?.deviceModelId ?? modelId
  return <form className="grid gap-4 border-b border-outline-variant bg-surface-container-low p-5 sm:grid-cols-2" onSubmit={e => {
    e.preventDefault()
    if (!productId || !deviceModelId) return
    void run(() => adminApi.upsertCompatibility({ productId, deviceModelId, status, sourceRef: source.trim() || undefined }))
      .then(ok => { if (ok) onDone('Đã lưu tương thích.') })
  }}>
    <h3 className="font-semibold sm:col-span-2">{row ? `${row.productName} với ${row.deviceBrand} ${row.deviceModel}` : 'Thêm linh kiện tương thích'}</h3>
    {!row && <>
      <div className="grid content-start gap-1 font-medium">Dòng máy
        <ModelPicker models={models} value={modelId} onChange={setModelId} label="Dòng máy" placeholder="Gõ tên máy, ví dụ: Latitude 5420" className={input} /></div>
      <div className="grid content-start gap-1 font-medium"><label htmlFor="compat-part">Linh kiện đang bán</label>
        <input id="compat-part" className={input} autoComplete="off" value={part ? part.name : query} placeholder="Gõ tên hoặc mã hàng"
          onChange={e => { setPart(undefined); setQuery(e.target.value) }} />
        {parts.length > 0 && <ul className="max-h-60 overflow-y-auto rounded-lg border border-outline-variant bg-white">{parts.map(p => <li key={p.id}>
          <button type="button" className="min-h-11 w-full px-3 py-1.5 text-left font-normal hover:bg-surface-container-low" onClick={() => setPart(p)}>
            {p.name}<span className="block text-xs text-on-surface-variant">{p.sku}</span></button></li>)}</ul>}
      </div>
    </>}
    <label className="grid content-start gap-1 font-medium">Kết luận
      <select className={input} value={status} onChange={e => setStatus(e.target.value as Status)}>
        <option value="verified">Lắp vừa, đã xác minh</option><option value="incompatible">Không tương thích</option><option value="unknown">Chưa xác minh</option>
      </select></label>
    <label className="grid content-start gap-1 font-medium">Nguồn đối chiếu
      <input className={input} required={status !== 'unknown'} minLength={2} maxLength={300} value={source} onChange={e => setSource(e.target.value)} placeholder="Trang thông số của hãng" /></label>
    <p className="text-on-surface-variant sm:col-span-2">AI và trang bán hàng chỉ gợi ý linh kiện có kết luận “Lắp vừa, đã xác minh”.</p>
    {error && <div className="sm:col-span-2"><Message error={error} /></div>}
    <div className="flex gap-3 sm:col-span-2"><Button className="h-11" disabled={busy || !productId || !deviceModelId}>Lưu</Button>
      <Button type="button" variant="ghost" className="h-11" onClick={onCancel}>Đóng</Button></div>
  </form>
}
