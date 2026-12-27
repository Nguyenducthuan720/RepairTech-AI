import { useEffect, useState } from 'react'
import { reviewsApi, type ReviewList } from '@/lib/shop-api'
import { Stars } from '@/components/ui/Stars'

/** What earlier customers said about a shop's repairs, shown where a customer picks a shop. */
export function ShopRating({ providerId }: { providerId: string }) {
  const [data, setData] = useState<ReviewList>()
  useEffect(() => {
    let active = true
    reviewsApi.shop(providerId).then(next => { if (active) setData(next) }).catch(() => {})
    return () => { active = false }
  }, [providerId])
  if (!data) return null
  if (!data.count) return <p className="text-on-surface-variant">Cửa hàng chưa có đánh giá sửa chữa.</p>
  return <details>
    <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2">
      <Stars value={data.averageRating ?? 0}/><strong>{data.averageRating?.toLocaleString('vi-VN')}</strong>
      <span className="text-primary underline">Xem {data.count} đánh giá</span>
    </summary>
    <ul className="divide-y divide-outline-variant">{data.items.slice(0, 10).map(r => <li key={r.id} className="py-2">
      <p className="flex flex-wrap items-center gap-2"><strong className="font-semibold">{r.customerName}</strong><Stars value={r.rating} size={15}/></p>
      {r.comment && <p>{r.comment}</p>}
    </li>)}</ul>
  </details>
}
