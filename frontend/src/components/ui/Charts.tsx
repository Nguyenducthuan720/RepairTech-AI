import { useState, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'

export type Series = { key: string; name: string; tone: 'bg-chart-1' | 'bg-chart-2' }
export type Point = { label: string; title: string; values: Record<string, number> }

/** The smallest round axis top (1, 2 or 5 times a power of ten) that holds the data. */
function axisTop(max: number) {
  if (max <= 4) return 4
  const unit = 10 ** Math.floor(Math.log10(max))
  return [1, 2, 4, 5, 10].map(n => n * unit).find(n => n >= max)!
}

const compact = (n: number) => n >= 1e9 ? (n / 1e9).toLocaleString('vi-VN') + ' tỷ'
  : n >= 1e6 ? (n / 1e6).toLocaleString('vi-VN') + ' tr' : n >= 1e4 ? (n / 1e3).toLocaleString('vi-VN') + 'k' : n.toLocaleString('vi-VN')

/** Stacked columns over time. Pointer, touch and arrow keys read a column; the table holds every value. */
export function ColumnChart({ title, points, series, format = n => n.toLocaleString('vi-VN'), empty }: {
  title: string
  points: Point[]
  series: Series[]
  format?: (n: number) => string
  empty: string
}) {
  const [active, setActive] = useState<number>()
  const total = (p: Point) => series.reduce((sum, s) => sum + p.values[s.key], 0)
  const top = axisTop(Math.max(...points.map(total)))
  const some = points.some(p => total(p) > 0)
  const every = Math.ceil(points.length / 6)
  const current = active === undefined ? undefined : points[active]

  function onKeyDown(e: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (e.key === 'Escape') setActive(undefined)
    if (!step) return
    e.preventDefault()
    setActive(n => Math.min(points.length - 1, Math.max(0, (n ?? points.length) + step)))
  }

  return <figure className="min-w-0">
    <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <h2 className="text-base font-semibold">{title}</h2>
      {series.length > 1 && <ul className="flex flex-wrap gap-x-4 text-sm text-on-surface-variant">
        {series.map(s => <li key={s.key} className="flex items-center gap-1.5"><span className={cn('size-2.5 rounded-sm', s.tone)} aria-hidden="true"/>{s.name}</li>)}
      </ul>}
    </figcaption>
    {!some ? <p className="grid h-56 place-items-center text-center text-sm text-on-surface-variant">{empty}</p> : <>
      <div className="relative mt-5 ml-12 h-48 rounded-sm" tabIndex={0} role="group" onKeyDown={onKeyDown}
        aria-label={`${title}. Dùng phím mũi tên trái, phải để đọc từng cột.`}
        onPointerLeave={() => setActive(undefined)} onBlur={() => setActive(undefined)}>
        {[1, 0.5, 0].map(at => <div key={at} aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-t border-outline-variant" style={{ bottom: at * 100 + '%' }}>
          <span className="absolute right-full -translate-y-1/2 pr-2 text-xs whitespace-nowrap tabular-nums text-on-surface-variant">{compact(top * at)}</span>
        </div>)}
        <div className="absolute inset-0 flex">
          {points.map((p, i) => <div key={p.label} className="flex h-full min-w-0 flex-1 flex-col justify-end items-center px-px"
            onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)}>
            {[...series].reverse().filter(s => p.values[s.key] > 0).map((s, n) =>
              <span key={s.key} className={cn('block w-full max-w-6', s.tone, n === 0 ? 'rounded-t' : 'mt-0.5', active !== undefined && active !== i && 'opacity-45')}
                style={{ height: `max(2px, ${p.values[s.key] / top * 100}%)` }}/>)}
          </div>)}
        </div>
        {current && <div role="status" className={cn('pointer-events-none absolute top-0 z-10 rounded-lg border border-outline-variant bg-white px-3 py-2 text-sm shadow-md whitespace-nowrap',
          active! < points.length / 2 ? 'translate-x-3' : '-translate-x-[calc(100%+12px)]')} style={{ left: (active! + 0.5) / points.length * 100 + '%' }}>
          <p className="text-on-surface-variant">{current.title}</p>
          {series.map(s => <p key={s.key} className="flex items-center gap-2">
            <span className={cn('h-0.5 w-3', s.tone)} aria-hidden="true"/><strong className="tabular-nums">{format(current.values[s.key])}</strong>
            <span className="text-on-surface-variant">{s.name}</span></p>)}
        </div>}
      </div>
      <div aria-hidden="true" className="ml-12 mt-2 flex h-4 text-xs tabular-nums text-on-surface-variant">
        {points.map((p, i) => <span key={p.label} className="relative min-w-0 flex-1">
          {(points.length - 1 - i) % every === 0 && <span className={cn('absolute whitespace-nowrap', (points.length - 1 - i) / every % 2 === 1 && 'hidden sm:inline', i === points.length - 1 && points.length > 8 ? 'right-0' : 'left-1/2 -translate-x-1/2')}>{p.label}</span>}</span>)}
      </div>
    </>}
    {some && <details className="mt-3 text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-primary">Xem bảng số liệu</summary>
      <div className="max-h-64 overflow-auto"><table className="w-full text-left tabular-nums">
        <thead><tr className="border-b border-outline-variant"><th className="py-2 pr-3">Thời gian</th>
          {series.map(s => <th key={s.key} className="py-2 pl-3 text-right">{s.name}</th>)}</tr></thead>
        <tbody>{[...points].reverse().map(p => <tr key={p.label} className="border-b border-outline-variant/60"><td className="py-2 pr-3">{p.title}</td>
          {series.map(s => <td key={s.key} className="py-2 pl-3 text-right">{format(p.values[s.key])}</td>)}</tr>)}</tbody>
      </table></div>
    </details>}
  </figure>
}

/** One measure across named rows, largest first. Every value is printed, so it needs no tooltip. */
export function BarList({ title, rows, empty }: { title: string; rows: { name: string; count: number }[]; empty: string }) {
  const max = Math.max(1, ...rows.map(r => r.count))
  return <section className="min-w-0">
    <h2 className="text-base font-semibold">{title}</h2>
    {!rows.length ? <p className="py-8 text-center text-sm text-on-surface-variant">{empty}</p>
      : <ul className="mt-4 grid gap-3 text-sm">
        {rows.map(r => <li key={r.name}>
          <p className="flex justify-between gap-3"><span className="min-w-0">{r.name}</span><strong className="tabular-nums">{r.count.toLocaleString('vi-VN')}</strong></p>
          <span aria-hidden="true" className="mt-1.5 block h-2 rounded-r bg-chart-1" style={{ width: r.count / max * 100 + '%' }}/>
        </li>)}
      </ul>}
  </section>
}
