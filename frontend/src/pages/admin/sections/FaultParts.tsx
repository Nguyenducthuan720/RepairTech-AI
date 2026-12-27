import { useState } from 'react'
import { X } from 'lucide-react'
import { useAction } from '@/hooks/useAction'
import { adminApi, type AdminFault } from '@/lib/admin-api'
import type { Category } from '@/types/domain'
import { Button } from '@/components/ui/button'
import { Message } from '@/components/ui/Field'
import { partLabel } from '@/pages/admin/components/AdminPrimitives'

/** Part groups the AI may suggest for one fault. */
export function FaultParts({ fault, categories, onDone }: { fault: AdminFault; categories: Category[]; onDone: (notice: string) => void }) {
  const { busy, error, run } = useAction()
  const [open, setOpen] = useState(false)
  const free = categories.filter(c => !fault.partCategories.some(p => p.categoryId === c.id))
  return <div className="grid gap-2">
    <div className="flex flex-wrap items-center gap-1.5">
      {!fault.partCategories.length && <span className="text-on-surface-variant">Chưa có</span>}
      {fault.partCategories.map(p => <span key={p.categoryId} className="inline-flex items-center rounded-md bg-surface-container pl-2.5 font-medium">{partLabel(p.code)}
        {open ? <button type="button" disabled={busy} aria-label={`Gỡ ${partLabel(p.code)} khỏi ${fault.name}`} className="grid size-9 place-items-center hover:text-error"
          onClick={() => void run(() => adminApi.removeFaultPartMapping(fault.id, p.categoryId)).then(ok => { if (ok) onDone(`Đã gỡ ${partLabel(p.code)} khỏi “${fault.name}”.`) })}><X size={15} /></button>
          : <span className="w-2.5 py-1">&nbsp;</span>}
      </span>)}
      <Button type="button" size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Xong' : 'Sửa'}</Button>
    </div>
    {open && free.length > 0 && <form className="flex flex-wrap items-end gap-2" onSubmit={e => {
      e.preventDefault()
      const form = new FormData(e.currentTarget), categoryId = String(form.get('category')), sourceRef = String(form.get('source')).trim()
      void run(() => adminApi.createFaultPartMapping({ faultId: fault.id, categoryId, sourceRef })).then(ok => { if (ok) onDone(`Đã gắn linh kiện cho “${fault.name}”.`) })
    }}>
      <select name="category" aria-label="Nhóm linh kiện" className="h-10 rounded-lg border border-outline-variant bg-white px-2">
        {free.map(c => <option key={c.id} value={c.id}>{partLabel(c.code)}</option>)}</select>
      <input name="source" required minLength={2} maxLength={200} aria-label="Nguồn" placeholder="Nguồn, ví dụ: tài liệu hãng" className="h-10 w-48 rounded-lg border border-outline-variant bg-white px-3" />
      <Button size="sm" className="h-10" disabled={busy}>Gắn</Button>
    </form>}
    {error && <Message error={error} />}
  </div>
}
