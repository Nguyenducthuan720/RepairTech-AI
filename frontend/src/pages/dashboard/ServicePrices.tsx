import { useEffect, useState, type FormEvent } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { catalogApi, money, sellerApi } from '@/lib/shop-api'
import type { Category } from '@/types/domain'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { Field, Message } from '@/components/ui/Field'
import { AdminPanel, EmptyState } from '@/pages/admin/components/AdminPrimitives'
import type { ProviderDetail } from '@/pages/dashboard/StoreWorkspace'

type Price = ProviderDetail['servicePrices'][number]

export function ServicePrices({ detail, onChanged }: { detail: ProviderDetail; onChanged: () => void }) {
  const [editing, setEditing] = useState<Price | 'new'>()
  const [categories, setCategories] = useState<Category[]>([])
  const [invalid, setInvalid] = useState('')
  const { busy, error, notice, run } = useAction()
  useEffect(() => { catalogApi.categories().then(setCategories).catch(() => {}) }, [])

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const body = {
      serviceName: String(form.get('serviceName')).trim(), laborMin: Number(form.get('laborMin')),
      laborMax: Number(form.get('laborMax')), inspectionFee: Number(form.get('inspectionFee')),
    }
    if (body.laborMax < body.laborMin) return setInvalid('Tiền công cao nhất phải bằng hoặc lớn hơn mức thấp nhất.')
    setInvalid('')
    const categoryId = String(form.get('categoryId') ?? '')
    const saved = await run(() => editing === 'new'
      ? sellerApi.addPrice(detail.id, { ...body, ...(categoryId ? { categoryId } : {}), sourceRef: 'Bảng giá do cửa hàng nhập' })
      : sellerApi.updatePrice(detail.id, (editing as Price).id, body), 'Đã lưu bảng giá.')
    if (saved) { setEditing(undefined); onChanged() }
  }

  const row = editing === 'new' ? undefined : editing
  const form = editing && <form key={row?.id ?? 'new'} onSubmit={save} className="grid gap-4 bg-surface-container-low p-5 sm:grid-cols-3">
    <Field label="Tên dịch vụ" name="serviceName" className="sm:col-span-3" defaultValue={row?.serviceName} minLength={2} maxLength={150} required placeholder="Ví dụ: Thay bản lề laptop"/>
    <Field label="Tiền công thấp nhất" name="laborMin" type="number" min={0} step={1000} defaultValue={row?.laborMin ?? 200000} required/>
    <Field label="Tiền công cao nhất" name="laborMax" type="number" min={0} step={1000} defaultValue={row?.laborMax ?? 350000} required/>
    <Field label="Phí kiểm tra" name="inspectionFee" type="number" min={0} step={1000} defaultValue={row?.inspectionFee ?? 0} required/>
    {!row && <label className="shop-label sm:col-span-3">Nhóm linh kiện
      <select name="categoryId" className="shop-input"><option value="">Dịch vụ chung, không gắn linh kiện</option>
        {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <span className="text-sm font-normal text-on-surface-variant">Gắn đúng nhóm để giá này hiện khi khách mua linh kiện kèm lắp đặt.</span></label>}
    <div className="sm:col-span-3 grid gap-3"><Message error={invalid || error}/>
      <div className="flex flex-wrap gap-3"><Button className="h-12 text-base" disabled={busy}>Lưu giá</Button>
        <Button type="button" variant="ghost" className="h-12 text-base" onClick={() => setEditing(undefined)}>Đóng</Button></div></div>
  </form>

  return <AdminPanel title={`Bảng giá công (${detail.servicePrices.length})`} subtitle="Dùng cho báo giá, gợi ý của AI và gói mua kèm lắp đặt"
    toolbar={editing !== 'new' && <Button className="h-11" onClick={() => { setEditing('new'); setInvalid('') }}><Plus size={17}/>Thêm dịch vụ</Button>}>
    {editing === 'new' && form}
    {notice && !editing && <div className="p-4"><Message notice={notice}/></div>}
    {!detail.servicePrices.length ? <EmptyState title="Chưa có giá công" hint="Thêm dịch vụ đầu tiên để khách thấy mức phí trước khi đặt lịch."/>
      : <ul className="divide-y divide-outline-variant/60">{detail.servicePrices.map(p => <li key={p.id}>
        {row?.id === p.id ? form : <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 px-5 py-3">
          <div className="min-w-0 flex-1 basis-56"><strong className="font-semibold">{p.serviceName}</strong><p className="text-sm text-on-surface-variant">{p.categoryName ?? 'Dịch vụ chung'} · {p.inspectionFee ? 'Phí kiểm tra ' + money(p.inspectionFee) : 'Miễn phí kiểm tra'}</p></div>
          <strong>{money(p.laborMin)}{p.laborMax !== p.laborMin && ' – ' + money(p.laborMax)}</strong>
          <Button variant="outline" className="h-11" aria-label={'Sửa giá ' + p.serviceName} onClick={() => { setEditing(p); setInvalid('') }}><Pencil size={16}/>Sửa</Button>
        </div>}
      </li>)}</ul>}
  </AdminPanel>
}
