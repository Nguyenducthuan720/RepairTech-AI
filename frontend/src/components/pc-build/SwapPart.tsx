import { useEffect, useRef, useState } from 'react'
import { ApiError, money, servicesApi } from '@/lib/shop-api'
import type { PcBuildTier, PcSwapOptions } from '@/types/domain'
import { Button } from '@/components/ui/button'
import { PartImage } from '@/components/ui/PartImage'

/** What to change first when the wanted part is not in the list. */
const HINTS: Record<string, string> = {
  CPU: 'Chỉ hiện CPU cùng socket với bo mạch, và đủ nguồn, tản nhiệt đang chọn.',
  MAINBOARD: 'Chỉ hiện bo mạch cùng socket với CPU và cùng loại RAM đang chọn.',
  GPU: 'Muốn card mạnh hơn mà chưa thấy, hãy đổi bộ nguồn lớn hơn trước.',
  CASE: 'Chỉ hiện vỏ máy đủ chỗ cho bo mạch, card và tản nhiệt đang chọn.',
}

/** The parts that fit in place of one part of a build. The server checks the fit (BR-113). */
export function SwapPart({ build, part, label, onPick, onClose }: {
  build: PcBuildTier
  part: PcBuildTier['items'][number]
  /** Ready for the middle of a sentence, such as "bộ nhớ RAM". */
  label: string
  onPick: (option: PcSwapOptions['options'][number]) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<PcSwapOptions>()
  const [error, setError] = useState('')
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => search.current?.focus(), [])
  useEffect(() => {
    let active = true
    const timer = setTimeout(() => {
      servicesApi.swapPcPart({ productIds: build.items.map(i => i.productId), categoryCode: part.categoryCode, q: query.trim() || undefined })
        .then(r => { if (active) { setFound(r); setError('') } })
        .catch(e => { if (active) setError(e instanceof ApiError ? e.message : 'Không tải được danh sách. Hãy thử lại.') })
    }, query ? 300 : 0)
    return () => { active = false; clearTimeout(timer) }
  }, [query])

  return (
    <section aria-label={`Đổi ${label}`} onKeyDown={e => { if (e.key === 'Escape') onClose() }}
      className="mb-3 rounded-md border border-primary bg-surface p-3">
      <div className="flex items-end gap-2">
        <label className="grid flex-1 min-w-0 gap-1 text-sm font-semibold">Tìm {label} lắp vừa bộ này
          <input ref={search} type="search" maxLength={80} className="shop-input font-normal" placeholder="Tên, hãng hoặc mã" value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        <Button type="button" variant="ghost" className="h-11" onClick={onClose}>Đóng</Button>
      </div>
      {HINTS[part.categoryCode] && <p className="mt-2 text-xs text-on-surface-variant">{HINTS[part.categoryCode]}</p>}
      {error ? <p role="alert" className="mt-3 text-sm text-error">{error}</p>
        : !found ? <p role="status" className="mt-3 text-sm">Đang tìm món lắp vừa…</p>
        : !found.total ? <p role="status" className="mt-3 text-sm">{query ? 'Không có món nào khớp từ khóa.' : 'Chưa có món khác lắp vừa bộ này.'}</p>
        : <>
          <p role="status" className="mt-3 text-xs text-on-surface-variant">{found.total > found.options.length
            ? `Hiện ${found.options.length} trong ${found.total.toLocaleString('vi-VN')} món, từ rẻ đến đắt. Gõ tên để tìm món khác.` : `${found.total} món lắp vừa`}</p>
          <ul tabIndex={0} aria-label="Món có thể đổi" className="mt-1 max-h-96 overflow-y-auto divide-y divide-outline-variant/70">
            {found.options.map(o => {
              const more = o.unitPrice - part.unitPrice
              return <li key={o.productId} className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2 py-2.5">
                <PartImage imageUrl={o.imageUrl} categoryCode={o.categoryCode} alt="" className="size-12 shrink-0 object-contain" />
                <div className="min-w-0 flex-1 basis-40"><p className="text-sm font-semibold break-words">{o.name}</p>
                  <p className="text-xs text-on-surface-variant">{o.reason}</p></div>
                <div className="text-sm tabular-nums sm:text-right"><strong>{money(o.unitPrice)}</strong>
                  <p className="text-xs text-on-surface-variant">{more > 0 ? `thêm ${money(more)}` : more < 0 ? `bớt ${money(-more)}` : 'bằng giá'}</p></div>
                <Button type="button" variant="outline" className="h-11 ml-auto" aria-label={`Chọn ${o.name}`} onClick={() => onPick(o)}>Chọn</Button>
              </li>
            })}
          </ul>
        </>}
    </section>
  )
}
