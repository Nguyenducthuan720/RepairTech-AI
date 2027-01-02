import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { catalogApi } from '@/lib/shop-api'
import type { DeviceModel } from '@/types/domain'

export const emptyFilters = { q: '', brand: '', price: '', spec: '', model: '', stock: false }
export type Filters = typeof emptyFilters
export const specLabels: Record<string, string> = {
  Capacity: 'Dung lượng', 'Form Factor': 'Kích thước', 'Memory Type': 'Loại RAM',
  'Cooling Type': 'Kiểu tản nhiệt', 'Interface/Type': 'Giao tiếp', Efficiency: 'Hiệu suất',
  Wattage: 'Công suất', socket: 'Socket', size: 'Chuẩn bo mạch', coreCount: 'Số nhân',
  power: 'Công suất (W)', speed: 'Xung nhịp (GHz)', VRAM: 'VRAM (GB)', threadCount: 'Số luồng',
  resolution: 'Độ phân giải',
  Length: 'Chiều dài', 'Minimum PSU': 'Nguồn tối thiểu',
}
const PRICES: [string, string][] = [
  [',999999', 'Dưới 1 triệu'], ['1000000,2999999', '1 – dưới 3 triệu'], ['3000000,5000000', '3 – 5 triệu'],
  ['5000001,9999999', '5 – dưới 10 triệu'], ['10000000,', 'Từ 10 triệu'],
]
const SHORT = 6

/** `filters.spec` holds the chosen specifications as JSON, one value per name. */
const chosenSpecs = (filters: Filters): Record<string, string> => filters.spec ? JSON.parse(filters.spec) : {}
function withSpec(filters: Filters, name: string, value: string) {
  const { [name]: _, ...rest } = chosenSpecs(filters)
  const next = value ? { ...rest, [name]: value } : rest
  return Object.keys(next).length ? JSON.stringify(next) : ''
}
export const countFilters = (filters: Filters) =>
  [filters.stock, filters.price, filters.brand, filters.model].filter(Boolean).length + Object.keys(chosenSpecs(filters)).length

type Option = { value: string; label: string; count?: number }

function Group({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group border-t border-outline-variant py-1 first:border-t-0">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between font-semibold [&::-webkit-details-marker]:hidden">
        {title}<ChevronDown size={18} className="text-on-surface-variant transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="pb-3">{children}</div>
    </details>
  )
}

/** One choice per group; pressing the chosen one again clears it. */
function Options({ title, options, value, onPick }: { title: string; options: Option[]; value: string; onPick: (value: string) => void }) {
  const [all, setAll] = useState(false)
  const shown = all ? options : options.filter((o, i) => i < SHORT || o.value === value)
  return <>
    <div role="group" aria-label={title} className={'flex flex-col gap-0.5 ' + (all ? 'max-h-72 overflow-y-auto [scrollbar-width:thin]' : '')}>
      {shown.map(o => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onPick(o.value === value ? '' : o.value)}
        className="group/option flex min-h-10 shrink-0 items-center gap-2.5 rounded-lg px-2 text-left text-sm hover:bg-surface-container-low aria-pressed:bg-secondary-container aria-pressed:font-semibold aria-pressed:text-primary">
        <span className="grid size-4 shrink-0 place-items-center rounded-full border border-outline group-aria-pressed/option:border-primary" aria-hidden="true">
          <span className="size-2 rounded-full group-aria-pressed/option:bg-primary" /></span>
        <span className="min-w-0 flex-1 break-words">{o.label}</span>
        {o.count != null && <span className="text-[13px] font-normal text-on-surface-variant tabular-nums">{o.count.toLocaleString('vi-VN')}</span>}
      </button>)}
    </div>
    {options.length > SHORT && <button type="button" onClick={() => setAll(!all)} className="min-h-10 px-2 text-sm font-semibold text-primary hover:underline">
      {all ? 'Thu gọn' : `Xem thêm ${options.length - shown.length}`}</button>}
  </>
}

export function FilterPanel({ category, models, filters, onChange }: {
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
  const verified = models.filter(m => m.hasVerifiedParts)
  const specs = [...new Set(options?.specs.map(s => s.name))]
  return (
    <div key={category}>
      <label className="flex min-h-11 items-center gap-2.5 font-semibold"><input type="checkbox" className="size-5 accent-primary" checked={filters.stock}
        onChange={e => update({ stock: e.target.checked })} />Chỉ hiện hàng còn</label>
      <Group title="Khoảng giá" open>
        <Options title="Khoảng giá" value={filters.price} onPick={price => update({ price })} options={PRICES.map(([value, label]) => ({ value, label }))} />
      </Group>
      {!!options?.brands.length && <Group title="Thương hiệu" open>
        <Options title="Thương hiệu" value={filters.brand} onPick={brand => update({ brand })}
          options={options.brands.map(b => ({ value: b.brand, label: b.brand, count: b.count }))} />
      </Group>}
      {specs.map((name, i) => <Group key={name} title={specLabels[name] || name} open={i === 0 || !!chosenSpecs(filters)[name]}>
        <Options title={specLabels[name] || name} value={chosenSpecs(filters)[name] ?? ''} onPick={value => update({ spec: withSpec(filters, name, value) })}
          options={options!.specs.filter(s => s.name === name).map(s => ({ value: s.value, label: s.value, count: s.count }))} />
      </Group>)}
      {verified.length > 0 && <Group title="Hợp với máy của bạn">
        <select aria-label="Máy đã xác minh tương thích" className="h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-primary"
          value={filters.model} onChange={e => update({ model: e.target.value })}>
          <option value="">Tất cả dòng máy</option>
          {verified.map(m => <option key={m.id} value={m.id}>{m.brand} {m.model}</option>)}
        </select>
      </Group>}
      {failed && <p role="alert" className="py-2 text-sm text-error">Chưa tải được bộ lọc hãng và thông số.</p>}
    </div>
  )
}

/** What is being filtered, each removable without looking for it in the panel. */
export function ActiveFilters({ filters, models, onChange }: { filters: Filters; models: DeviceModel[]; onChange: (filters: Filters) => void }) {
  const model = models.find(m => m.id === filters.model)
  const chips: [keyof Filters, string, Partial<Filters>?][] = []
  if (filters.stock) chips.push(['stock', 'Còn hàng'])
  if (filters.price) chips.push(['price', PRICES.find(([value]) => value === filters.price)?.[1] ?? 'Khoảng giá'])
  if (filters.brand) chips.push(['brand', filters.brand])
  for (const [name, value] of Object.entries(chosenSpecs(filters))) chips.push(['spec', `${specLabels[name] || name}: ${value}`, { spec: withSpec(filters, name, '') }])
  if (filters.model) chips.push(['model', model ? `${model.brand} ${model.model}` : 'Dòng máy'])
  if (!chips.length) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map(([key, label, without]) => <button key={key + label} type="button" aria-label={'Bỏ lọc ' + label} onClick={() => onChange({ ...filters, ...(without ?? { [key]: emptyFilters[key] }) })}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-secondary-container px-3 text-sm font-medium text-on-secondary-container hover:bg-surface-container">
        {label}<X size={15} aria-hidden="true" /></button>)}
      <button type="button" onClick={() => onChange({ ...emptyFilters, q: filters.q })} className="min-h-9 px-1 text-sm font-semibold text-primary hover:underline">Xóa bộ lọc</button>
    </div>
  )
}
