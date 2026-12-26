import { useState } from 'react'
import { Scale } from 'lucide-react'
import { aiApi, money, type QuoteComparison as Comparison } from '@/lib/shop-api'
import { useAction } from '@/hooks/useAction'
import { Button } from '@/components/ui/button'
import { Message } from '@/components/ui/Field'

export function QuoteComparison({ requestId }: { requestId: string }) {
  const [result, setResult] = useState<Comparison>()
  const { busy, error, run } = useAction()
  return <section className="rounded-xl bg-surface-container-low p-4 sm:p-5">
    {!result ? <div className="flex flex-wrap items-center justify-between gap-3">
      <p>Chưa biết chọn cửa hàng nào? Xem các báo giá đặt cạnh nhau.</p>
      <Button variant="outline" className="h-12 text-base" disabled={busy}
        onClick={() => void run(async () => setResult(await aiApi.compareQuotes(requestId)))}><Scale size={18}/>{busy ? 'Đang so sánh…' : 'So sánh báo giá'}</Button>
    </div> : <>
      <h3 className="text-lg font-semibold">So sánh báo giá</h3>
      {result.referenceLaborRange && <p className="mt-1 text-on-surface-variant">Tiền công tham khảo cho việc tương tự: {money(result.referenceLaborRange.min)} – {money(result.referenceLaborRange.max)}</p>}
      <ul className="mt-3 divide-y divide-outline-variant">
        {[...result.evaluations].sort((a, b) => a.totalVnd - b.totalVnd).map(q => <li key={q.quotationId} className="py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4"><strong>{q.providerName}</strong><strong className="text-xl">{money(q.totalVnd)}</strong></div>
          <p className="text-on-surface-variant">Làm trong {q.durationMinutes} phút · Bảo hành: {q.warrantyTerms}</p>
          {q.highlights.length > 0 && <ul className="mt-1 list-disc pl-5">{q.highlights.map(h => <li key={h}>{h}</li>)}</ul>}
        </li>)}
      </ul>
      <p className="text-sm text-on-surface-variant">{result.disclaimer}</p>
    </>}
    {error && <div className="mt-3"><Message error={error}/></div>}
  </section>
}
