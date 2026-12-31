import { useState, type FormEvent } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { money, type CallAnswer } from '@/lib/shop-api'
import type { QuoteItem } from '@/types/domain'
import { careOnly, NO_CARE_WARRANTY } from '@/lib/repair-care'
import { Button } from '@/components/ui/button'

const field = 'h-10 w-full min-w-0 rounded-lg border border-outline-variant bg-white px-3 text-sm font-normal'
const label = 'flex flex-col gap-1 text-xs font-semibold min-w-0'
export type QuoteFormMode = 'inspection' | 'change'
// The price rules are the same for every shop, so nobody types them.
const ANSWERS: { value: CallAnswer; label: string; send: string }[] = [
  { value: 'agreed', label: 'Khách đồng ý sửa', send: 'Lưu và gửi cho khách' },
  { value: 'declined', label: 'Khách không sửa', send: 'Lưu và trả máy' },
  { value: 'unreached', label: 'Chưa gọi được', send: 'Gửi giá để khách trả lời' },
]
/** Five in the afternoon tomorrow, Vietnam time, whatever the clock of this computer. */
const tomorrowEvening = () => new Date(Date.now() + 31 * 3_600_000).toISOString().slice(0, 10) + 'T17:00'
const vietnamNow = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 16)
const TERMS: Record<QuoteFormMode, string> = {
  inspection: 'Giá sau khi kiểm tra máy. Cửa hàng chỉ sửa khi bạn đồng ý.',
  change: 'Phần phát sinh chỉ làm khi bạn đồng ý.',
}
export type QuoteFormValue = {
  note: string
  answer?: CallAnswer
  pickupAt?: string
  calledAt?: string
  returnHome?: boolean
  quote?: { terms: string; warrantyTerms: string; durationMinutes: number; expiresAt: string; items: QuoteItem[] }
}

/** One form for the price told to the customer by phone after the inspection, and extra work found during repair. */
export function QuoteForm({ mode, mustPrice = false, customer, onSite = false, returnHome, busy, onSubmit, onCancel }: {
  /** Whom to phone, for the inspection. */
  customer?: { name: string; phone: string | null } | null
  onSite?: boolean
  returnHome?: boolean
  /** The booking had no price, so the inspection has to give one. */
  mustPrice?: boolean
  mode: QuoteFormMode; busy: boolean; onSubmit: (value: QuoteFormValue) => void; onCancel: () => void
}) {
  const calling = mode === 'inspection'
  const [note, setNote] = useState('')
  const [warranty, setWarranty] = useState('')
  const [answer, setAnswer] = useState<CallAnswer>()
  const [pickup, setPickup] = useState(tomorrowEvening)
  const [called, setCalled] = useState(false)
  const [calledAt, setCalledAt] = useState(vietnamNow)
  const [home, setHome] = useState(returnHome ?? false)
  const spoke = calling && (answer === 'agreed' || answer === 'declined')
  const stopped = calling && answer === 'declined'
  const [items, setItems] = useState<QuoteItem[]>([{ kind: 'labor', description: '', unitPrice: 0, quantity: 1 }])
  const [priced, setPriced] = useState(!calling || mustPrice)
  const cleaning = mode !== 'change' && careOnly(items)
  const change = (index: number, value: Partial<QuoteItem>) => setItems(list => list.map((i, n) => n === index ? { ...i, ...value } : i))

  function submit(e: FormEvent) {
    e.preventDefault()
    onSubmit({
      note: note.trim(), answer,
      pickupAt: calling && !onSite && !stopped ? new Date(pickup + ':00+07:00').toISOString() : undefined,
      calledAt: spoke && called ? new Date(calledAt + ':00+07:00').toISOString() : undefined,
      returnHome: returnHome === undefined ? undefined : home,
      quote: priced && !stopped ? {
        terms: TERMS[mode], warrantyTerms: cleaning ? NO_CARE_WARRANTY : warranty.trim(), durationMinutes: 60,
        expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        items: items.map(i => ({ ...i, description: i.description.trim() })),
      } : undefined,
    })
  }

  return <form onSubmit={submit} className="w-full rounded-xl border border-outline-variant bg-surface-container-low p-4 grid gap-3">
    {calling && <p className="text-sm">{customer?.phone ? <>Gọi <strong>{customer.name}</strong>: <a className="font-semibold text-primary underline" href={'tel:' + customer.phone}>{customer.phone}</a>. </>
      : 'Khách chưa lưu số điện thoại. '}Báo lỗi, giá{!onSite && ' và giờ trả máy'}, rồi ghi lại ở đây để gửi cho khách.</p>}
    <label className={label}>{calling ? 'Máy bị lỗi gì' : 'Lý do phát sinh'}
      <textarea required minLength={3} maxLength={mode === 'inspection' ? 2000 : 1000} rows={3} value={note} onChange={e => setNote(e.target.value)}
        className={field + ' h-auto py-2'}/></label>
    {calling && !mustPrice && !stopped && <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={priced} onChange={e => setPriced(e.target.checked)}/>Giá thay đổi so với báo giá đã đặt</label>}
    {priced && !stopped && <>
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
      {mode !== 'change' && <div className="grid gap-3">
        {cleaning ? <p className="text-sm text-on-surface-variant">{NO_CARE_WARRANTY}. Có sửa hoặc thay linh kiện thì ghi thêm dòng để nhập bảo hành.</p>
          : <label className={label}>Bảo hành
            <input required minLength={2} maxLength={500} value={warranty} onChange={e => setWarranty(e.target.value)} placeholder="VD: 3 tháng cho phần đã sửa" className={field}/></label>}
      </div>}
    </>}
    {calling && returnHome !== undefined && <fieldset className="grid gap-1"><legend className="text-xs font-semibold">Trả máy cho khách</legend>
      <div className="flex flex-wrap gap-x-5">{[true, false].map(v => <label key={String(v)} className="flex min-h-10 items-center gap-2 text-sm">
        <input type="radio" name="return" checked={home === v} onChange={() => setHome(v)}/>{v ? 'Mang trả tận nơi (tính phí lượt trả)' : 'Khách tới lấy'}</label>)}</div></fieldset>}
    {calling && !onSite && !stopped && <label className={label + ' sm:max-w-64'}>{home ? 'Hẹn mang máy trả' : 'Hẹn khách tới lấy máy'}
      <input required type="datetime-local" value={pickup} onChange={e => setPickup(e.target.value)} className={field}/></label>}
    {calling && <fieldset className="grid gap-1"><legend className="text-xs font-semibold">Khách trả lời</legend>
      <div className="flex flex-wrap gap-x-5">{ANSWERS.map(a => <label key={a.value} className="flex min-h-10 items-center gap-2 text-sm">
        <input type="radio" name="answer" required checked={answer === a.value} onChange={() => setAnswer(a.value)}/>{a.label}</label>)}</div></fieldset>}
    {spoke && <div className="flex flex-wrap items-end gap-x-5 gap-y-2 rounded-lg border border-primary bg-white p-3">
      <label className="flex min-h-10 flex-1 basis-60 items-center gap-2 text-sm font-semibold">
        <input type="checkbox" required checked={called} onChange={e => setCalled(e.target.checked)}/>Tôi đã gọi và nói chuyện với khách</label>
      <label className={label}>Gọi lúc
        <input type="datetime-local" required value={calledAt} max={vietnamNow()} onChange={e => setCalledAt(e.target.value)} className={field}/></label></div>}
    <div className="flex flex-wrap gap-2 justify-end">
      <Button type="button" variant="outline" onClick={onCancel}>Đóng</Button>
      <Button type="submit" disabled={busy}>{calling ? ANSWERS.find(a => a.value === answer)?.send ?? 'Lưu và gửi cho khách' : 'Gửi khách duyệt'}</Button>
    </div>
  </form>
}
