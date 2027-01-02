import { useEffect, useMemo, useState } from 'react'
import { ImagePlus, Pencil, Plus, Search, X } from 'lucide-react'
import { catalogApi, money, sellerApi, type SellerProduct } from '@/lib/shop-api'
import type { Category } from '@/types/domain'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { Field, Message } from '@/components/ui/Field'
import { PartImage } from '@/components/ui/PartImage'
import { specLabels } from '@/components/parts/FilterPanel'
import { Panel, EmptyState, SkeletonRows } from '@/components/portal/Primitives'

const STATUS: Record<string, string> = { published: 'Đang bán', pending: 'Chờ duyệt', draft: 'Bản nháp', rejected: 'Bị từ chối', archived: 'Ngừng bán' }
const PAGE = 20
/** What the store filters and Build PC read for each group. Other details belong in the description. */
const SPECS: Record<string, string[]> = {
  CPU: ['socket', 'coreCount', 'threadCount', 'power'], MAINBOARD: ['socket', 'Memory Type', 'size'], GPU: ['VRAM', 'power', 'Minimum PSU'],
  RAM: ['Capacity', 'Memory Type', 'Form Factor'], SSD: ['Capacity', 'Form Factor', 'Interface/Type'], HDD: ['Capacity', 'Form Factor'],
  PSU: ['Wattage', 'Form Factor', 'Efficiency'], CASE: ['size'], FAN: ['Cooling Type', 'socket'],
}
const EXAMPLES: Record<string, string> = {
  CPU: 'Intel Core i5-12400F 2.5 GHz 6-Core', MAINBOARD: 'Gigabyte B660M D2H DDR4 Micro ATX', GPU: 'Asus DUAL GeForce RTX 4060 8 GB',
  RAM: 'Kingston FURY Beast 32 GB (2 x 16 GB) DDR5-6000', SSD: 'Crucial P5 Plus 1 TB M.2-2280 PCIe 4.0 NVME',
  PSU: 'Corsair RM650 650 W 80+ Gold ATX', CASE: 'Fractal Design Pop Air ATX Mid Tower',
}
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim()

export function ProductsSection({ providerId }: { providerId: string }) {
  const [rows, setRows] = useState<SellerProduct[]>()
  const [categories, setCategories] = useState<Category[]>([])
  const [brands, setBrands] = useState<{ name: string }[]>([])
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [editing, setEditing] = useState<SellerProduct | 'new'>()
  const [group, setGroup] = useState('')
  const [used, setUsed] = useState<{ name: string; value: string }[]>([])
  const { busy, error, notice, run } = useAction()
  const code = editing && editing !== 'new' ? editing.categoryCode : categories.find(c => c.id === group)?.code ?? ''
  // Values already in use are offered, so "32GB" does not become a second choice beside "32 GB".
  useEffect(() => {
    setUsed([])
    if (!SPECS[code]) return
    let active = true
    catalogApi.filters(code).then(f => { if (active) setUsed(f.specs) }).catch(() => {})
    return () => { active = false }
  }, [code])

  const load = async () => setRows(await sellerApi.products(providerId))
  useEffect(() => {
    setRows(undefined)
    setEditing(undefined)
    void run(async () => {
      const [list, cats, makers] = await Promise.all([sellerApi.products(providerId), catalogApi.categories(), catalogApi.brands()])
      setRows(list)
      setCategories(cats)
      setBrands(makers)
    })
  }, [providerId])

  const shown = useMemo(() => {
    const term = query.trim().toLowerCase()
    return (rows ?? []).filter(p => (!status || p.status === status) && (!term || [p.name, p.sku, p.brand].some(v => v.toLowerCase().includes(term))))
  }, [rows, query, status])
  const value = editing === 'new' ? undefined : editing

  async function save(form: FormData) {
    const price = text(form, 'price')
    const common = {
      name: text(form, 'name'), description: text(form, 'description'),
      price: price ? Number(price) : null, warrantyMonths: Number(text(form, 'warrantyMonths') || 0),
      specifications: [
        ...(value?.specifications.filter(s => !SPECS[code]?.includes(s.name)) ?? []),
        ...(SPECS[code] ?? []).map(name => ({ name, value: text(form, 'spec:' + name) })).filter(s => s.value),
      ],
    }
    const onHand = Number(text(form, 'onHand') || 0)
    const photo = form.get('photo')
    const done = await run(async () => {
      let id = value?.id
      if (value) await sellerApi.update(value.id, common)
      else id = (await sellerApi.create({ ...common, providerId, categoryId: text(form, 'categoryId'), brand: text(form, 'brand'), sku: text(form, 'sku'), status: 'pending' })).id
      try {
        if (onHand !== (value?.onHand ?? 0)) await sellerApi.stock(id!, onHand)
        if (photo instanceof File && photo.size) await sellerApi.photo(id!, photo)
      } catch (cause) {
        // The product exists already. Reopen it so a retry updates it instead of creating a duplicate.
        const list = await sellerApi.products(providerId)
        setRows(list)
        setEditing(list.find(p => p.id === id))
        throw cause
      }
      await load()
    }, value ? 'Đã cập nhật sản phẩm.' : 'Đã gửi sản phẩm. Khách nhìn thấy sau khi quản trị viên duyệt.')
    if (done) setEditing(undefined)
  }

  return (
    <div className="grid gap-5">
      <Message error={error} notice={notice} />
      {editing && <section className="shop-sheet">
        <div className="flex items-center justify-between gap-3">
          <h2 className="shop-heading">{value ? 'Sửa sản phẩm' : 'Thêm sản phẩm'}</h2>
          <Button variant="ghost" size="icon" aria-label="Đóng biểu mẫu" onClick={() => setEditing(undefined)}><X size={20} /></Button>
        </div>
        <form key={value?.id ?? 'new'} className="mt-5 grid sm:grid-cols-2 lg:grid-cols-4 gap-5" onSubmit={e => { e.preventDefault(); void save(new FormData(e.currentTarget)) }}>
          <Field label="Tên sản phẩm" name="name" required minLength={2} maxLength={200} defaultValue={value?.name} className="sm:col-span-2 lg:col-span-4"
            hint={EXAMPLES[code] && `Ghi đủ như: ${EXAMPLES[code]}. Build PC đọc tên này để ghép máy.`} />
          {!value && <>
            <label className="shop-label">Nhóm linh kiện<select name="categoryId" required className="shop-input" value={group} onChange={e => setGroup(e.target.value)}><option value="" disabled>Chọn nhóm</option>
              {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <Field label="Hãng" name="brand" required maxLength={80} pattern=".*\S.*" list="product-brands" autoComplete="off" hint="Chọn hãng có sẵn hoặc gõ hãng mới" />
            <datalist id="product-brands">{brands.map(b => <option key={b.name} value={b.name} />)}</datalist>
            <Field label="Mã sản phẩm (SKU)" name="sku" required minLength={2} maxLength={64} pattern="[A-Za-z0-9._\-]+" title="Chỉ dùng chữ không dấu, số, dấu chấm, gạch dưới và gạch ngang" className="lg:col-span-2" />
          </>}
          {SPECS[code]?.map(name => <Field key={code + name} label={code === 'FAN' && name === 'socket' ? 'Socket lắp được' : specLabels[name] ?? name} name={'spec:' + name}
            maxLength={200} list={'spec-' + name} autoComplete="off" defaultValue={value?.specifications.find(s => s.name === name)?.value}
            hint={code === 'FAN' && name === 'socket' ? 'Ví dụ: AM4, AM5, LGA 1700' : undefined} />)}
          {SPECS[code]?.map(name => <datalist key={name} id={'spec-' + name}>{used.filter(u => u.name === name).map(u => <option key={u.value} value={u.value} />)}</datalist>)}
          <Field label="Giá bán (đồng)" name="price" type="number" min={0} step={1} defaultValue={value?.price ?? ''} hint="Để trống nếu cần báo giá" />
          <Field label="Số lượng trong kho" name="onHand" type="number" min={value?.reserved ?? 0} max={1000000} required defaultValue={value?.onHand ?? 0}
            hint={value?.reserved ? `Đang giữ ${value.reserved} cho đơn hàng` : undefined} />
          <Field label="Bảo hành (tháng)" name="warrantyMonths" type="number" min={0} max={120} required defaultValue={value?.warrantyMonths ?? 12} />
          <label className="shop-label">Ảnh sản phẩm
            <span className="shop-input flex items-center gap-2 text-on-surface-variant"><ImagePlus size={19} className="shrink-0" />
              <input type="file" name="photo" accept="image/png,image/jpeg,image/webp" className="min-w-0 w-full text-sm" /></span>
            <span className="text-sm font-normal text-on-surface-variant">PNG, JPG hoặc WEBP, tối đa 5 MB</span></label>
          <label className="shop-label sm:col-span-2 lg:col-span-4">Mô tả<textarea name="description" rows={3} maxLength={2000} className="shop-input" defaultValue={value?.description ?? ''} /></label>
          <div className="flex gap-3 sm:col-span-2 lg:col-span-4"><Button disabled={busy} className="h-12 px-6 text-base">{busy ? 'Đang lưu…' : value ? 'Lưu thay đổi' : 'Gửi duyệt'}</Button>
            <Button type="button" variant="ghost" className="h-12" onClick={() => setEditing(undefined)}>Hủy</Button></div>
        </form>
      </section>}

      <Panel title={`Sản phẩm${rows ? ` (${shown.length.toLocaleString('vi-VN')})` : ''}`}
        toolbar={<Button className="h-11" onClick={() => { setGroup(''); setEditing('new') }}><Plus size={18} />Thêm sản phẩm</Button>}>
        <div className="flex flex-col sm:flex-row gap-3 p-4 border-b border-outline-variant">
          <label className="relative flex-1"><Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-on-surface-variant" />
            <input type="search" aria-label="Tìm sản phẩm của cửa hàng" className="shop-input pl-11" placeholder="Tên, SKU hoặc hãng" value={query} onChange={e => { setQuery(e.target.value); setLimit(PAGE) }} /></label>
          <select aria-label="Trạng thái sản phẩm" className="shop-input sm:w-52" value={status} onChange={e => { setStatus(e.target.value); setLimit(PAGE) }}>
            <option value="">Tất cả trạng thái</option>{Object.entries(STATUS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        </div>
        {!rows ? (error ? null : <SkeletonRows rows={5} />) : !shown.length
          ? <EmptyState title={rows.length ? 'Không có sản phẩm khớp bộ lọc' : 'Chưa có sản phẩm'} hint={rows.length ? 'Thử từ khóa hoặc trạng thái khác.' : 'Bấm Thêm sản phẩm để đăng món hàng đầu tiên.'} />
          : <ul className="divide-y divide-outline-variant">
            {shown.slice(0, limit).map(p => <li key={p.id} className="flex flex-wrap sm:flex-nowrap items-center gap-x-4 gap-y-2 px-4 sm:px-5 py-3">
              <PartImage imageUrl={p.imageUrl} categoryCode={p.categoryCode} alt="" className="size-14 object-contain shrink-0" />
              <div className="min-w-0 flex-1 basis-52"><p className="font-medium line-clamp-2">{p.name}</p>
                <p className="mt-0.5 text-sm text-on-surface-variant">{p.sku} · {STATUS[p.status] ?? p.status}</p></div>
              <div className="sm:w-36 sm:text-right tabular-nums"><strong>{p.price ? money(p.price) : 'Cần báo giá'}</strong>
                <p className={'text-sm ' + (p.available <= 2 ? 'text-error font-medium' : 'text-on-surface-variant')}>Còn {p.available}</p></div>
              <Button variant="outline" className="h-11 ml-auto" onClick={() => { setEditing(p); window.scrollTo({ top: 0, behavior: 'smooth' }) }}><Pencil size={16} />Sửa</Button>
            </li>)}
          </ul>}
        {shown.length > limit && <div className="p-4 text-center border-t border-outline-variant"><Button variant="outline" className="h-11" onClick={() => setLimit(n => n + PAGE)}>Xem thêm</Button></div>}
      </Panel>
    </div>
  )
}
