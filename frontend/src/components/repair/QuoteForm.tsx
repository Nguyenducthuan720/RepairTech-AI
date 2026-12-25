import { useState, type FormEvent } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { money } from '@/lib/shop-api'
import type { QuoteItem } from '@/types/domain'
import { Button } from '@/components/ui/button'

const field = 'h-10 w-full min-w-0 rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal'
const label = 'flex flex-col gap-1 text-xs font-semibold min-w-0'
export type QuoteFormMode = 'quote' | 'inspection' | 'change'
export type QuoteFormValue = {
  note: string
  quote?: { terms: string; warrantyTerms: string; durationMinutes: number; expiresAt: string; items: QuoteItem[] }
}

/** One form for the shop's quote, the technician's inspection (quote optional) and extra work found during repair. */
export function QuoteForm({ mode, busy, onSubmit, onCancel }: {
  mode: QuoteFormMode; busy: boolean; onSubmit: (value: QuoteFormValue) => void; onCancel: () => void
}) {
  const [note, setNote] = useState('')
  const [terms, setTerms] = useState('')
  const [warranty, setWarranty] = useState('')
  const [minutes, setMinutes] = useState('60')
  const [days, setDays] = useState('3')
  const [items, setItems] = useState<QuoteItem[]>([{ kind: 'labor', description: '', unitPrice: 0, quantity: 1 }])
  const [priced, setPriced] = useState(mode !== 'inspection')
  const change = (index: number, value: Partial<QuoteItem>) => setItems(list => list.map((i, n) => n === index ? { ...i, ...value } : i))

  function submit(e: FormEvent) {
    e.preventDefault()
    onSubmit({
      note: note.trim(),
      quote: priced ? {
        terms: terms.trim(), warrantyTerms: warranty.trim(), durationMinutes: Number(minutes),
        expiresAt: new Date(Date.now() + Number(days) * 86_400_000).toISOString(),
        items: items.map(i => ({ ...i, description: i.description.trim() })),
      } : undefined,
    })
  }

  return <form onSubmit={submit} className="w-full rounded-xl border border-outline-variant bg-surface-container-low p-4 grid gap-3">
    {mode !== 'quote' && <label className={label}>{mode === 'inspection' ? 'Kết quả kiểm tra' : 'Lý do phát sinh'}
      <textarea required minLength={3} maxLength={mode === 'inspection' ? 2000 : 1000} rows={3} value={note} onChange={e => setNote(e.target.value)}
        className={field + ' h-auto py-2'}/></label>}
    {mode === 'inspection' && <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={priced} onChange={e => setPriced(e.target.checked)}/>Giá thay đổi so với báo giá đã đặt</label>}
    {priced && <>
      {items.map((item, index) => <div key={index} className="grid grid-cols-2 sm:grid-cols-[110px_1fr_130px_70px_auto] gap-2 items-end">
        {mode !== 'change' && <label className={label}>Loại
          <select value={item.kind} onChange={e => change(index, { kind: e.target.value as QuoteItem['kind'] })} className={field}>
            <option value="labor">Tiền công</option><option value="part">Linh kiện</option><option value="fee">Phí kiểm tra</option>
          </select></label>}
        <label className={label + (mode === 'change' ? ' col-span-2' : '')}>Nội dung
          <input required minLength={2} maxLength={200} value={item.description} onChange={e => change(index, { description: e.target.value })} className={field}/></label>
        <label className={label}>Đơn giá (đ)
          <input required type="number" min={0} step={1000} value={item.unitPrice || ''} onChange={e => change(index, { unitPrice: Number(e.target.value) })} className={field}/></label>
        <label className={label}>SL
          <input required type="number" min={1} max={100} value={item.quantity} onChange={e => change(index, { quantity: Number(e.target.value) })} className={field}/></label>
        <Button type="button" variant="ghost" size="icon" aria-label={`Xóa dòng ${index + 1}`} disabled={items.length === 1}
          onClick={() => setItems(list => list.filter((_, n) => n !== index))}><Trash2 size={16}/></Button>
      </div>)}
      <div className="flex flex-wrap justify-between items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={items.length >= 20}
          onClick={() => setItems(list => [...list, { kind: 'part', description: '', unitPrice: 0, quantity: 1 }])}><Plus size={14}/>Thêm dòng</Button>
        <strong className="tabular-nums">Tổng {money(items.reduce((s, i) => s + i.unitPrice * i.quantity, 0))}</strong>
      </div>
      {mode !== 'change' && <div className="grid sm:grid-cols-2 gap-3">
        <label className={label}>Điều kiện báo giá
          <input required minLength={2} maxLength={1000} value={terms} onChange={e => setTerms(e.target.value)} placeholder="VD: Giá có thể đổi sau khi kiểm tra máy" className={field}/></label>
        <label className={label}>Bảo hành
          <input required minLength={2} maxLength={500} value={warranty} onChange={e => setWarranty(e.target.value)} placeholder="VD: 3 tháng cho phần đã sửa" className={field}/></label>
        <label className={label}>Thời gian làm (phút)
          <input required type="number" min={15} max={480} step={15} value={minutes} onChange={e => setMinutes(e.target.value)} className={field}/></label>
        <label className={label}>Hiệu lực (ngày)
          <input required type="number" min={1} max={30} value={days} onChange={e => setDays(e.target.value)} className={field}/></label>
      </div>}
    </>}
    <div className="flex flex-wrap gap-2 justify-end">
      <Button type="button" variant="outline" onClick={onCancel}>Đóng</Button>
      <Button type="submit" disabled={busy}>{mode === 'quote' ? 'Gửi báo giá' : mode === 'inspection' ? 'Gửi kết quả cho khách' : 'Gửi khách duyệt'}</Button>
    </div>
  </form>
}
