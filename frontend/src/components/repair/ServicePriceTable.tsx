import { useState } from 'react'
import { money } from '@/lib/shop-api'
import type { ServiceItem } from '@/types/domain'
import { Button } from '@/components/ui/button'

/** Approved labour prices, readable before signing in. */
export function ServicePriceTable({ services }: { services: ServiceItem[] }) {
  const [all, setAll] = useState(false)
  if (!services.length) return null
  const shown = all ? services : services.slice(0, 8)
  return <section>
    <h2 className="shop-heading">Bảng giá tham khảo</h2>
    <p className="mt-2 text-on-surface-variant">Tiền công theo từng cửa hàng, chưa gồm linh kiện. Kiểm tra miễn phí nếu bạn không sửa.</p>
    <ul className="mt-4 divide-y divide-outline-variant/60 rounded-2xl border border-outline-variant bg-white">
      {shown.map(s => <li key={s.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-5 py-3.5">
        <span className="min-w-0"><strong className="font-semibold">{s.serviceName}</strong>
          <span className="block text-sm text-on-surface-variant">{s.provider.name}, {s.provider.city}</span></span>
        <span className="font-semibold tabular-nums">{s.laborMin === s.laborMax ? money(s.laborMin) : `${money(s.laborMin)} – ${money(s.laborMax)}`}</span>
      </li>)}
    </ul>
    {!all && services.length > 8 && <Button type="button" variant="outline" className="mt-4 h-11" onClick={() => setAll(true)}>Xem cả {services.length} dịch vụ</Button>}
  </section>
}
