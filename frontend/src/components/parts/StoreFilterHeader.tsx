import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { catalogApi } from '@/lib/shop-api'
import type { DeviceModel } from '@/types/domain'

export const emptyFilters = { q: '', brand: '', price: '', spec: '', model: '', stock: false }
export const specLabels: Record<string, string> = {
  Capacity: 'Dung lượng', 'Form Factor': 'Kích thước', 'Memory Type': 'Loại RAM',
  'Cooling Type': 'Kiểu tản nhiệt', 'Interface/Type': 'Giao tiếp', Efficiency: 'Hiệu suất',
  Wattage: 'Công suất', socket: 'Socket', size: 'Chuẩn bo mạch', coreCount: 'Số nhân',
  power: 'Công suất (W)', speed: 'Xung nhịp (GHz)', VRAM: 'VRAM (GB)', threadCount: 'Số luồng',
  resolution: 'Độ phân giải',
}

type Filters = typeof emptyFilters
export function StoreFilterHeader({ category, models, filters, onChange }: {
  category: string
  models: DeviceModel[]
  filters: Filters
  onChange: (filters: Filters) => void
}) {
  const [options, setOptions] = useState<Awaited<ReturnType<typeof catalogApi.filters>>>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    setOptions(undefined)
    setFailed(false)
    catalogApi.filters(category).then(v => { if (active) setOptions(v) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [category])
  const update = (values: Partial<Filters>) => onChange({ ...filters, ...values })
  const field = 'min-w-0 h-10 border border-outline-variant rounded px-2 bg-white text-sm focus:border-primary'
  return (
    <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap md:items-center text-sm">
      <label className={field + ' flex gap-2 items-center col-span-2 md:flex-1 md:min-w-52'}>
        <Search size={17} />
        <input type="search" aria-label="Tìm linh kiện" maxLength={150} value={filters.q}
          onChange={e => update({ q: e.target.value })} placeholder="Tìm theo tên, hãng, mã sản phẩm" className="w-full min-w-0" />
      </label>
      <select aria-label="Thương hiệu" className={field + ' md:max-w-44'} value={filters.brand} onChange={e => update({ brand: e.target.value })}>
        <option value="">Thương hiệu</option>
        {options?.brands.map(b => <option key={b.brand} value={b.brand}>{b.brand} ({b.count})</option>)}
      </select>
      <select aria-label="Khoảng giá" className={field} value={filters.price} onChange={e => update({ price: e.target.value })}>
        <option value="">Khoảng giá</option>
        <option value=",999999">Dưới 1 triệu</option>
        <option value="1000000,2999999">1 – dưới 3 triệu</option>
        <option value="3000000,5000000">3 – 5 triệu</option>
        <option value="5000001,">Trên 5 triệu</option>
      </select>
      {!!options?.specs.length && <select aria-label="Thông số" className={field + ' md:max-w-48'} value={filters.spec}
        onChange={e => update({ spec: e.target.value })}>
        <option value="">Thông số</option>
        {[...new Set(options.specs.map(s => s.name))].map(key => <optgroup key={key} label={specLabels[key] || key}>
          {options.specs.filter(s => s.name === key).map(s =>
            <option key={s.value} value={JSON.stringify([key,s.value])}>{s.value} ({s.count})</option>)}
        </optgroup>)}
      </select>}
      <select aria-label="Máy đã xác minh tương thích" className={field + ' md:max-w-48'} value={filters.model} onChange={e => update({ model: e.target.value })}>
        <option value="">Tất cả dòng máy</option>
        {models.filter(m => m.hasVerifiedParts).map(m => <option key={m.id} value={m.id}>{m.brand} {m.model}</option>)}
      </select>
      <label className="flex items-center gap-2 py-2"><input type="checkbox" checked={filters.stock} onChange={e => update({ stock: e.target.checked })} />Còn hàng</label>
      <button onClick={() => onChange(emptyFilters)} className="text-primary font-semibold py-2">Xóa bộ lọc</button>
      {failed && <p role="alert" className="col-span-2">Chưa tải được bộ lọc hãng và thông số.</p>}
    </div>
  )
}
