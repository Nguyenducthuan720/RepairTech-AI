import { useEffect, useState } from 'react'
import { reviewsApi, type ReviewList } from '@/lib/shop-api'
import { Stars } from '@/components/ui/Stars'

export function ProductReviews({ productId }: { productId: string }) {
  const [data, setData] = useState<ReviewList>()
  useEffect(() => {
    let active = true
    setData(undefined)
    reviewsApi.product(productId).then(next => { if (active) setData(next) }).catch(() => {})
    return () => { active = false }
  }, [productId])
  if (!data) return null
  return (
    <section className="shop-sheet">
      <h2 className="shop-heading">Đánh giá từ người mua</h2>
      {!data.count ? <p className="mt-3 text-on-surface-variant">Chưa có đánh giá. Người mua có thể đánh giá sau khi đơn hoàn tất.</p> : <>
        <p className="mt-3 flex items-center gap-3"><strong className="text-3xl tabular-nums">{data.averageRating?.toLocaleString('vi-VN')}</strong>
          <Stars value={data.averageRating ?? 0} size={22} /><span className="text-on-surface-variant">{data.count} đánh giá</span></p>
        <ul className="mt-5 divide-y divide-outline-variant">
          {data.items.map(r => <li key={r.id} className="py-4">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><strong>{r.customerName}</strong><Stars value={r.rating} size={16} />
              <time className="text-sm text-on-surface-variant" dateTime={r.createdAt}>{new Date(r.createdAt).toLocaleDateString('vi-VN')}</time></p>
            {r.comment && <p className="mt-1.5">{r.comment}</p>}
          </li>)}
        </ul>
      </>}
    </section>
  )
}
