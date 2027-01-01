import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { money } from '@/lib/shop-api'
import type { ServiceItem } from '@/types/domain'
import { Button } from '@/components/ui/button'

const SHORT = 8
const range = (low: number, high: number) => low === high ? money(low) : `${money(low)} – ${money(high)}`

/** Approved labour prices, readable before signing in. One line per service; opening it shows each shop. */
export function ServicePriceTable({ services }: { services: ServiceItem[] }) {
  const [all, setAll] = useState(false)
  const groups = [...new Set(services.map(s => s.serviceName))].map(name => [name, services.filter(s => s.serviceName === name)] as const)
  if (!groups.length) return null
  return <section>
    <h2 className="shop-heading">Bảng giá tham khảo</h2>
    <p className="mt-2 text-on-surface-variant">Tiền công, chưa gồm linh kiện. Bấm vào dịch vụ để xem giá từng cửa hàng.</p>
    <ul className="mt-4 divide-y divide-outline-variant/60 rounded-2xl border border-outline-variant bg-white">
      {(all ? groups : groups.slice(0, SHORT)).map(([name, rows]) => <li key={name}>
        <details className="group">
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 sm:px-5 py-3 [&::-webkit-details-marker]:hidden">
            <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5">
              <strong className="font-semibold">{name}</strong>
              <span className="tabular-nums">{range(Math.min(...rows.map(r => r.laborMin)), Math.max(...rows.map(r => r.laborMax)))}</span>
            </span>
            <ChevronDown size={18} aria-hidden="true" className="shrink-0 text-primary motion-safe:transition-transform group-open:rotate-180" />
          </summary>
          <ul className="px-4 sm:px-5 pb-3.5 text-sm">
            {rows.map(r => <li key={r.id} className="flex flex-wrap justify-between gap-x-6 py-1.5">
              <span className="text-on-surface-variant">{r.provider.name}</span><span className="tabular-nums">{range(r.laborMin, r.laborMax)}</span>
            </li>)}
          </ul>
        </details>
      </li>)}
    </ul>
    {!all && groups.length > SHORT && <Button type="button" variant="outline" className="mt-4 h-11" onClick={() => setAll(true)}>Xem cả {groups.length} dịch vụ</Button>}
  </section>
}
