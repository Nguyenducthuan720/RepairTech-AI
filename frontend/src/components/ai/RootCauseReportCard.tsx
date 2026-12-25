import { AlertTriangle, CheckCircle2, ExternalLink, HelpCircle, ThumbsDown, ThumbsUp, Zap } from 'lucide-react'
import type { AiMessageResponse, AiRecommendation } from '@/types/domain'
import { Badge } from '@/components/ui/Badge'

interface RootCauseReportCardProps {
  latestResponse: AiMessageResponse | null
  feedbackSent: 'up' | 'down' | null
  feedbackBusy: boolean
  onAnswerQuestion: (question: string) => void
  onFeedback: (helpful: boolean) => void
}

function priorityLabel(rec: AiRecommendation) {
  const p = rec.priority?.toLowerCase()
  if (p === 'high' || p === 'cao') return 'Ưu tiên cao'
  if (p === 'medium' || p === 'trung bình') return 'Ưu tiên trung bình'
  return 'Kiểm tra bổ sung'
}

export function RootCauseReportCard({
  latestResponse,
  feedbackSent,
  feedbackBusy,
  onAnswerQuestion,
  onFeedback,
}: RootCauseReportCardProps) {
  if (!latestResponse) {
    return (
      <article className="bg-surface-container-lowest border border-outline-variant rounded-xl p-5 flex flex-col gap-3">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-headline text-lg font-semibold text-on-surface">Tóm tắt chẩn đoán</h2>
          <Badge variant="neutral">Chờ hội thoại</Badge>
        </header>
        <p className="text-sm text-on-surface-variant leading-relaxed">
          Khi bạn gửi triệu chứng ở khung trò chuyện bên trái, nguyên nhân khả dĩ và mức ưu tiên kiểm tra sẽ tự động cập nhật tại đây.
        </p>
      </article>
    )
  }

  const recs = latestResponse.recommendations ?? []
  const hasHighPriority = recs.some(r => (r.priority ?? '').toLowerCase() === 'high')

  return (
    <article className="bg-surface-container-lowest border border-outline-variant rounded-xl p-5 flex flex-col gap-4">
      {latestResponse.safetyWarning && (
        <div role="alert" className="rounded-sm bg-error-container text-on-error-container p-3.5 text-sm font-medium flex items-start gap-2.5">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex flex-col gap-0.5">
            <span className="font-semibold">Cảnh báo an toàn phần cứng</span>
            <span>{latestResponse.safetyWarning}</span>
          </div>
        </div>
      )}

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="font-headline text-xl font-semibold text-on-surface">Kết quả khoanh vùng nguyên nhân</h2>
          <p className="text-sm text-on-surface-variant">
            {latestResponse.deviceModel
              ? `Thiết bị đối chiếu: ${latestResponse.deviceModel}`
              : 'Phân tích dựa trên cơ sở tri thức Laptop/PC đã kiểm duyệt.'}
            {latestResponse.modelVersion && (latestResponse.modelVersion.startsWith('local') ? ' · Tra cứu nội bộ' : ' · Gemini')}
            {typeof latestResponse.latencyMs === 'number' && ` · ${latestResponse.latencyMs}ms`}
          </p>
        </div>

        {latestResponse.safetyWarning ? <Badge variant="warning">Ưu tiên an toàn</Badge> : latestResponse.needMoreInformation ? (
          <Badge variant="warning">
            <HelpCircle size={13} aria-hidden="true" /> Cần thêm thông tin
          </Badge>
        ) : hasHighPriority ? (
          <Badge variant="warning">
            <Zap size={13} aria-hidden="true" /> Ưu tiên xử lý sớm
          </Badge>
        ) : (
          <Badge variant="success">
            <CheckCircle2 size={13} aria-hidden="true" /> Đã khoanh vùng
          </Badge>
        )}
      </header>

      {/* AI Narrative Summary */}
      {latestResponse.summary !== latestResponse.safetyWarning && <div className="p-3.5 rounded-sm bg-surface border border-outline-variant text-sm text-on-surface whitespace-pre-line leading-relaxed">
        {latestResponse.safetyWarning ? latestResponse.summary.replace(latestResponse.safetyWarning, '').trim() : latestResponse.summary}
      </div>}

      {/* Clarifying Questions (if needMoreInformation) */}
      {latestResponse.questions && latestResponse.questions.length > 0 && (
        <div className="p-4 rounded-sm bg-surface-container-low border border-outline-variant flex flex-col gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-primary">
            Chọn câu hỏi để trả lời
          </span>
          <div className="flex flex-col gap-1.5">
            {latestResponse.questions.map((q, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onAnswerQuestion(q)}
                className="text-left text-sm text-on-surface hover:text-primary bg-surface-container-lowest border border-outline-variant hover:border-primary rounded-sm px-3 py-2 transition-colors cursor-pointer"
              >
                {idx + 1}. {q}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Ranked Root Causes */}
      {recs.length > 0 && (
        <div className="flex flex-col gap-4">
          {recs.map(rec => {
            return (
              <div key={rec.id} className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-base font-semibold text-on-surface">
                    {rec.optionNo}. {rec.faultName ?? rec.categoryName ?? rec.categoryCode ?? 'Phương án kiểm tra kỹ thuật'}
                  </span>
                  <div className="flex items-center gap-2">
                    {rec.categoryCode && <Badge variant={rec.compatibilityStatus === 'verified' ? 'success' : 'neutral'}>
                      {rec.compatibilityStatus === 'verified' ? 'Khớp model' : 'Cần kiểm tra model'}
                    </Badge>}
                    <span className="font-mono text-xs font-medium text-primary">{priorityLabel(rec)}</span>
                  </div>
                </div>
                <p className="text-sm text-on-surface-variant">{rec.advice}</p>
              </div>
            )
          })}
        </div>
      )}

      {/* Verified RAG Sources */}
      {latestResponse.sourceReferences && latestResponse.sourceReferences.length > 0 && (
        <div className="pt-3 border-t border-outline-variant flex flex-col gap-2">
          <span className="text-xs font-semibold text-on-surface-variant">Nguồn tài liệu tham khảo:</span>
          <div className="flex flex-wrap gap-2">
            {latestResponse.sourceReferences.map(src => (
              <a
                key={src.chunkId}
                href={src.sourceUrl}
                target="_blank"
                rel="noreferrer"
                title={src.title}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-surface-container-low text-primary text-xs hover:underline"
              >
                <ExternalLink size={12} aria-hidden="true" />
                <span>{src.title || src.documentCode}</span>
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Disclaimer & Feedback Footer */}
      <footer className="pt-3 border-t border-outline-variant flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-on-surface-variant flex-1 min-w-[220px]">
          {latestResponse.disclaimer}
        </p>
        {latestResponse.analysisId && (
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-xs text-on-surface-variant mr-1">Hữu ích?</span>
            <button
              type="button"
              disabled={feedbackBusy || feedbackSent !== null}
              onClick={() => onFeedback(true)}
              aria-label="Phân tích hữu ích"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-sm border text-xs font-medium transition-colors cursor-pointer ${
                feedbackSent === 'up'
                  ? 'bg-secondary-container border-secondary text-on-secondary-container'
                  : 'bg-surface border-outline-variant text-on-surface-variant hover:border-primary hover:text-primary'
              }`}
            >
              <ThumbsUp size={13} aria-hidden="true" /> Có
            </button>
            <button
              type="button"
              disabled={feedbackBusy || feedbackSent !== null}
              onClick={() => onFeedback(false)}
              aria-label="Phân tích chưa chính xác"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-sm border text-xs font-medium transition-colors cursor-pointer ${
                feedbackSent === 'down'
                  ? 'bg-error-container border-error text-on-error-container'
                  : 'bg-surface border-outline-variant text-on-surface-variant hover:border-error hover:text-error'
              }`}
            >
              <ThumbsDown size={13} aria-hidden="true" /> Chưa
            </button>
          </div>
        )}
      </footer>
    </article>
  )
}
