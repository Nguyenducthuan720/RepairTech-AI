import { AlertTriangle } from 'lucide-react'
import type { AiMessageResponse, AiRecommendation } from '@/types/domain'
import { Badge } from '@/components/ui/Badge'

const isUrgent = (rec: AiRecommendation) => ['high', 'cao'].includes((rec.priority ?? '').toLowerCase())

/** The likely causes and what to check for each. The chat panel shows the same list inside the answer. */
export function CauseList({ recs }: { recs: AiRecommendation[] }) {
  return <ol className="grid gap-4">
    {recs.map(rec => <li key={rec.id} className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="font-semibold">{recs.length > 1 && `${rec.optionNo}. `}{rec.faultName ?? rec.categoryName ?? 'Cần kỹ thuật viên kiểm tra'}</strong>
        {isUrgent(rec) && <Badge variant="warning">Nên xử lý sớm</Badge>}
      </div>
      <p className="text-[15px] leading-relaxed text-on-surface-variant whitespace-pre-line">{rec.advice}</p>
    </li>)}
  </ol>
}

/** Beside the chat on the full page. The sources and the rating stay under the answer, so they are not asked for twice. */
export function RootCauseReportCard({ latestResponse: { recommendations, safetyWarning, disclaimer } }: { latestResponse: AiMessageResponse }) {
  if (!recommendations?.length) return null
  return <article className="grid gap-4 rounded-xl border border-outline-variant bg-surface-container-lowest p-5">
    {safetyWarning && <p className="flex items-start gap-2.5 rounded-lg bg-error-container p-3.5 text-sm font-medium text-on-error-container">
      <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true"/>{safetyWarning}</p>}
    <h2 className="text-xl font-semibold">Nguyên nhân có thể</h2>
    <CauseList recs={recommendations}/>
    {disclaimer && <p className="border-t border-outline-variant pt-3 text-sm text-on-surface-variant">{disclaimer}</p>}
  </article>
}
