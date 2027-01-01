import { CauseList } from '@/components/ai/RootCauseReportCard'
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import {
  AlertTriangle, Bot, ExternalLink, Laptop, LogIn, Monitor, Send,
  Sparkles, Terminal, ThumbsDown, ThumbsUp, UserRound, X,
} from 'lucide-react'
import type { AiMessageResponse, ChatAction, DeviceModel, Product } from '@/types/domain'
import { ModelPicker } from '@/components/ui/ModelPicker'
import { Button } from '@/components/ui/button'

export interface ChatTurn {
  role: 'user' | 'assistant'
  text: string
  response?: AiMessageResponse
}

const LAPTOP_PRESETS = [
  {
    label: 'Không nhận sạc / tụt pin nhanh',
    symptom: 'Cắm sạc USB-C không vào pin, đèn báo sạc không sáng và rút sạc là máy tắt nguồn ngay.',
    errorCode: '',
  },
  {
    label: 'Quạt kêu to, máy quá nhiệt',
    symptom: 'Laptop chạy vài phút là quạt quay hết công suất, máy rất nóng và tự sập nguồn khi mở nhiều tác vụ.',
    errorCode: '',
  },
  {
    label: 'Mất Wi-Fi / không thấy mạng',
    symptom: 'Laptop mất biểu tượng Wi-Fi, không tìm thấy mạng dù điện thoại vẫn vào được bình thường.',
    errorCode: '',
  },
  {
    label: 'Màn hình xanh BSOD / tự khởi động lại',
    symptom: 'Máy đang chạy thì xuất hiện màn hình xanh và tự khởi động lại.',
    errorCode: 'WHEA_UNCORRECTABLE_ERROR',
  },
] as const

const PC_PRESETS = [
  {
    label: 'PC không lên nguồn',
    symptom: 'PC không lên nguồn, nhấn nút nguồn không sáng đèn, quạt nguồn và CPU không quay.',
    errorCode: '',
  },
  {
    label: 'Quạt quay nhưng màn hình đen',
    symptom: 'Máy bàn bật lên, quạt quay bình thường nhưng màn hình đen, không có tín hiệu qua HDMI.',
    errorCode: '',
  },
  {
    label: 'RAM đầy / máy giật chậm',
    symptom: 'PC dùng RAM DDR5, khi mở nhiều ứng dụng bộ nhớ dùng tới 98%, máy phản hồi rất chậm.',
    errorCode: '',
  },
  {
    label: 'Màn hình xanh BSOD / treo máy',
    symptom: 'PC đang dùng bị đứng hình rồi hiện màn hình xanh BSOD và tự khởi động lại.',
    errorCode: 'WHEA_UNCORRECTABLE_ERROR',
  },
] as const

/** Buying and repair questions, answered without Gemini and without an account. */
const HELP_QUESTIONS = [
  ['Cách đặt hàng', 'Quy trình đặt hàng như thế nào?'],
  ['Thanh toán', 'Có những cách thanh toán nào?'],
  ['Giao hàng', 'Phí giao hàng và thời gian nhận thế nào?'],
  ['Đổi trả', 'Đổi trả hàng như thế nào?'],
  ['Bảo hành', 'Tra cứu bảo hành thế nào?'],
  ['Quy trình sửa chữa', 'Quy trình sửa chữa như thế nào?'],
  ['Đơn hàng của tôi', 'Đơn hàng của tôi tới đâu rồi?'],
] as const
const HELP_PREFIX = 'Hỗ trợ mua hàng · '

interface DiagnosticChatPanelProps {
  /** Inside the floating panel: one column, device details folded, results under the last answer. */
  compact: boolean
  visible: boolean
  needLogin: boolean
  onAsk: (question: string) => void
  onAction: (action: ChatAction) => void
  onStart: (kind: 'order' | 'book') => void
  onBuy: (products: Product[]) => void
  /** The guided order or booking in progress, with its way out. */
  progress?: ReactNode
  children?: ReactNode
  deviceType: 'pc' | 'laptop'
  onDeviceTypeChange: (type: 'pc' | 'laptop') => void
  city: string
  onCityChange: (value: string) => void
  models: DeviceModel[]
  modelId: string
  onModelIdChange: (id: string) => void
  deviceDesc: string
  onDeviceDescChange: (val: string) => void
  replyTo: string
  onClearReplyTo: () => void
  symptomText: string
  onSymptomTextChange: (val: string) => void
  errorCode: string
  onErrorCodeChange: (val: string) => void
  messages: ChatTurn[]
  busy: boolean
  isLoggedIn: boolean
  feedbackSent: 'up' | 'down' | null
  feedbackBusy: boolean
  onFeedback: (helpful: boolean) => void
  onRequireLogin: () => void
  onSubmit: (e?: FormEvent) => void
  onQuickAnswer: (question: string) => void
  onStillBroken: () => void
}

export function DiagnosticChatPanel({
  compact,
  visible,
  needLogin,
  onAsk,
  onAction,
  onStart,
  onBuy,
  progress,
  children,
  deviceType,
  onDeviceTypeChange,
  city,
  onCityChange,
  models,
  modelId,
  onModelIdChange,
  deviceDesc,
  onDeviceDescChange,
  replyTo,
  onClearReplyTo,
  symptomText,
  onSymptomTextChange,
  errorCode,
  onErrorCodeChange,
  messages,
  busy,
  isLoggedIn,
  feedbackSent,
  feedbackBusy,
  onFeedback,
  onRequireLogin,
  onSubmit,
  onQuickAnswer,
  onStillBroken,
}: DiagnosticChatPanelProps) {
  const [showErrorCode, setShowErrorCode] = useState(Boolean(errorCode))
  const [showDevice, setShowDevice] = useState(false)
  const model = models.find(m => m.id === modelId)
  const scrollRef = useRef<HTMLDivElement>(null)
  const presets = deviceType === 'pc' ? PC_PRESETS : LAPTOP_PRESETS
  const canSend = Boolean(symptomText.trim() || errorCode.trim())

  useEffect(() => {
    if (errorCode) setShowErrorCode(true)
  }, [errorCode])

  useEffect(() => {
    const el = scrollRef.current
    // A hidden panel loses its scroll position, so this also runs when it is opened again.
    if (!el || !visible || !messages.length) return
    // Start a long answer at its first line, with its results below.
    const last = compact && !busy && messages.at(-1)?.role === 'assistant' ? el.querySelector<HTMLElement>('[data-last-answer]') : null
    el.scrollTo({ top: last ? last.offsetTop - 16 : el.scrollHeight, behavior: 'smooth' })
  }, [messages.length, busy, compact, visible])

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (canSend && !busy) {
        onSubmit()
      }
    }
  }

  return (
    <section className={'min-w-0 bg-surface-container-lowest flex flex-col overflow-hidden ' + (compact ? 'flex-1 min-h-0'
      : 'lg:col-span-7 border border-outline-variant rounded-xl min-h-[600px] lg:h-[calc(100vh-220px)] lg:max-h-[860px]')}>
      {/* Compact Device Context Header */}
      <button type="button" aria-expanded={showDevice} onClick={() => setShowDevice(v => !v)}
        className="shrink-0 flex items-center justify-between gap-3 min-h-12 px-4 sm:px-5 border-b border-outline-variant text-left text-sm">
        <span className="min-w-0 truncate">Máy cần tư vấn: <strong>{model ? `${model.brand} ${model.model}` : deviceDesc.trim() || (deviceType === 'pc' ? 'PC' : 'Laptop')}</strong></span>
        <span className="shrink-0 font-semibold text-primary">{showDevice ? 'Xong' : 'Đổi'}</span>
      </button>
      {showDevice && <div className="shrink-0 border-b border-outline-variant bg-surface-container-lowest px-4 sm:px-5 py-3.5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div role="group" aria-label="Loại thiết bị" className="inline-flex p-1 bg-surface rounded-lg border border-outline-variant/80">
            {(['laptop', 'pc'] as const).map(type => (
              <button
                key={type}
                type="button"
                disabled={busy}
                aria-pressed={deviceType === type}
                onClick={() => onDeviceTypeChange(type)}
                className="inline-flex items-center gap-1.5 px-3 h-9 rounded-md text-sm font-semibold text-on-surface-variant aria-pressed:bg-primary aria-pressed:text-on-primary transition-colors"
              >
                {type === 'pc' ? <Monitor size={15} aria-hidden="true" /> : <Laptop size={15} aria-hidden="true" />}
                <span>{type === 'pc' ? 'PC để bàn' : 'Laptop'}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-pressed={showErrorCode}
            onClick={() => setShowErrorCode(v => !v)}
            className={`inline-flex items-center gap-1.5 px-3 h-11 rounded-lg border text-sm font-semibold transition-colors ${
              showErrorCode || errorCode
                ? 'border-primary bg-surface-container-low text-primary'
                : 'border-outline-variant bg-surface text-on-surface-variant hover:border-primary hover:text-primary'
            }`}
          >
            <Terminal size={14} aria-hidden="true" />
            <span>{errorCode ? `Mã lỗi: ${errorCode}` : 'Thêm mã lỗi'}</span>
          </button>
        </div>

        <div className={'grid grid-cols-1 gap-2.5' + (compact ? '' : ' sm:grid-cols-[1fr_1fr_0.8fr]')}>
          <ModelPicker models={models} value={modelId} onChange={onModelIdChange} disabled={busy}
            label="Model trong hệ thống" placeholder="Tìm model máy (tùy chọn)"
            className="h-11 rounded-lg border border-outline-variant bg-surface px-3 text-sm text-on-surface focus:border-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary"/>

          <input
            type="text"
            disabled={busy}
            value={deviceDesc}
            onChange={e => onDeviceDescChange(e.target.value)}
            placeholder={deviceType === 'pc' ? 'Hoặc gõ cấu hình PC (VD: B660 + i5-12400F)' : 'Hoặc gõ tên máy (VD: Dell XPS 15, Asus ROG...)'}
            className="h-11 rounded-lg border border-outline-variant bg-surface px-3 text-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary"
          />
          <input type="text" disabled={busy} value={city} maxLength={80} aria-label="Khu vực sửa chữa" placeholder="Khu vực sửa chữa"
            onChange={e => onCityChange(e.target.value)}
            className="h-11 rounded-lg border border-outline-variant bg-surface px-3 text-sm placeholder:text-on-surface-variant focus:border-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary" />
        </div>
      </div>}

      {/* Spacious Chat Messages Area */}
      <div
        ref={scrollRef}
        aria-live="polite"
        className={'relative flex-1 min-h-0 overflow-y-auto overscroll-contain py-5 bg-surface/60 flex flex-col gap-5 px-4' + (compact ? '' : ' sm:px-6')}
      >
        {messages.length === 0 ? (
          <div className={'max-w-xl mx-auto w-full flex flex-col gap-5' + (compact ? '' : ' my-auto py-6')}>
            <div className="flex flex-col gap-1.5">
              <h2 className="font-headline text-xl font-bold tracking-[-0.02em] text-on-surface">
                Bạn cần giúp gì?
              </h2>
              <p className="text-sm sm:text-[15px] leading-relaxed text-on-surface-variant">
                Hỏi về mua hàng, giá linh kiện, tiền công, ghép bộ PC hoặc lỗi của máy.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Button type="button" className="h-12 px-2 text-[15px]" disabled={busy} onClick={() => onStart('order')}>Mua giúp tôi</Button>
              <Button type="button" className="h-12 px-2 text-[15px]" disabled={busy} onClick={() => onStart('book')}>Đặt lịch giúp tôi</Button>
            </div>

            <div>
              <h3 className="text-sm font-semibold">Hỏi về mua hàng và sửa chữa</h3>
              <div className="mt-2 flex flex-wrap gap-2">
                {HELP_QUESTIONS.map(([label, question]) => <button key={label} type="button" disabled={busy} onClick={() => onAsk(question)}
                  className="min-h-11 px-3.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-sm font-medium hover:border-primary hover:text-primary transition-colors">{label}</button>)}
              </div>
            </div>

            <div>
            <h3 className="text-sm font-semibold">Máy đang gặp lỗi</h3>
            <div className={'mt-2 w-full grid grid-cols-1 gap-2 text-left' + (compact ? '' : ' sm:grid-cols-2')}>
              {presets.map(p => (
                <button
                  key={p.label}
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    onSymptomTextChange(p.symptom)
                    if (p.errorCode) {
                      onErrorCodeChange(p.errorCode)
                      setShowErrorCode(true)
                    } else {
                      onErrorCodeChange('')
                    }
                    requestAnimationFrame(() => document.getElementById('diagnostic-chat-input')?.focus())
                  }}
                  className="p-3.5 text-left rounded-xl bg-surface-container-lowest border border-outline-variant hover:border-primary hover:bg-surface-container-low/60 transition-colors flex flex-col gap-1"
                >
                  <span className="text-sm font-semibold text-on-surface">{p.label}</span>
                  {!compact && <span className="text-xs text-on-surface-variant line-clamp-2 leading-relaxed">{p.symptom}</span>}
                </button>
              ))}
            </div>
            </div>
          </div>
        ) : (
          <>
            {messages.map((turn, idx) => {
              const isUser = turn.role === 'user'
              const isLatestAssistant = !isUser && idx === messages.length - 1
              const resp = turn.response

              if (isUser) {
                return (
                  <div key={idx} className="flex items-end justify-end gap-2.5">
                    <div className="max-w-[85%] sm:max-w-[78%] rounded-2xl rounded-br-sm bg-primary text-on-primary px-4 py-3 text-[15px] leading-relaxed whitespace-pre-line">
                      {turn.text}
                    </div>
                    <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-surface-container text-on-surface-variant shrink-0">
                      <UserRound size={15} aria-hidden="true" />
                    </span>
                  </div>
                )
              }

              return (
                <div key={idx} data-last-answer={isLatestAssistant || undefined} className="flex items-start gap-2.5">
                  <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-primary text-on-primary shrink-0 mt-0.5">
                    <Bot size={16} aria-hidden="true" />
                  </span>

                  <div className="max-w-[92%] sm:max-w-[86%] rounded-2xl rounded-tl-sm bg-surface-container-lowest border border-outline-variant px-4 sm:px-5 py-4 flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-on-surface-variant">
                      <span className="font-semibold text-on-surface">RepairTech AI</span>
                      <span className="tabular-nums">
                        {resp?.intent === 'help' || turn.text.startsWith(HELP_PREFIX) ? 'Hỗ trợ mua hàng' : resp?.intent === 'shopping' ? 'Kho linh kiện' : resp?.modelVersion
                          ? resp.modelVersion.startsWith('local')
                            ? 'Tra cứu kỹ thuật'
                            : 'Gemini AI'
                          : 'Trợ lý AI'}
                        {typeof resp?.latencyMs === 'number' ? ` · ${(resp.latencyMs / 1000).toFixed(1)}s` : ''}
                      </span>
                    </div>

                    {resp?.safetyWarning && (
                      <div role="alert" className="rounded-lg bg-error-container text-on-error-container p-3 text-sm font-medium flex items-start gap-2">
                        <AlertTriangle size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{resp.safetyWarning}</span>
                      </div>
                    )}

                    {/* The warning box above already shows this text. */}
                    {turn.text !== resp?.safetyWarning && <p className="text-[15px] leading-relaxed text-on-surface whitespace-pre-line break-words">
                      {resp?.safetyWarning ? turn.text.replace(resp.safetyWarning, '').trim() : turn.text.replace(HELP_PREFIX, '')}
                    </p>}
                    {compact && !resp?.unresolved && !!resp?.recommendations?.length && <CauseList recs={resp.recommendations}/>}
                    {!!resp?.actions?.length && <div className="flex flex-wrap gap-2">
                      {resp.actions.map(a => <button key={a.label} type="button" onClick={() => onAction(a)}
                        className="min-h-11 px-4 rounded-lg border border-primary text-primary text-sm font-semibold hover:bg-surface-container-low">{a.label}</button>)}
                    </div>}
                    {isLatestAssistant && resp?.intent === 'shopping' && !!resp.products?.length && (
                      <button type="button" disabled={busy} onClick={() => onBuy(resp.products!)}
                        className="self-start min-h-11 px-4 rounded-lg border border-primary text-primary text-sm font-semibold hover:bg-surface-container-low disabled:opacity-50">Đặt mua giúp tôi</button>
                    )}
                    {!compact && isLatestAssistant && resp?.intent === 'shopping' && !!resp.products?.length && (
                      <button type="button" className="text-primary text-sm font-semibold underline underline-offset-4 lg:hidden"
                        onClick={() => document.getElementById('diagnostic-result')?.scrollIntoView({ block: 'start' })}>
                        Xem ảnh và thông tin linh kiện
                      </button>
                    )}

                    {isLatestAssistant && resp?.analysisId && !resp.unresolved && !resp.safetyWarning && (
                      <button type="button" disabled={busy} onClick={onStillBroken}
                        className="self-start min-h-11 px-4 rounded-lg border border-primary text-primary text-sm font-semibold hover:bg-surface-container-low disabled:opacity-50">
                        Đã thử, máy vẫn chưa được
                      </button>
                    )}
                    {!compact && isLatestAssistant && resp?.unresolved && (
                      <button type="button" className="self-start min-h-11 text-primary text-sm font-semibold underline underline-offset-4 lg:hidden"
                        onClick={() => document.getElementById('diagnostic-result')?.scrollIntoView({ block: 'start' })}>
                        Xem hai cách xử lý
                      </button>
                    )}

                    {resp?.questions && resp.questions.length > 0 && (
                      <div className="pt-1 flex flex-col gap-2">
                        <span className="text-xs font-semibold text-primary">
                          Bấm một câu để trả lời
                        </span>
                        <div className="flex flex-col gap-1.5">
                          {resp.questions.map((q, qi) => (
                            <button
                              key={qi}
                              type="button"
                              onClick={() => onQuickAnswer(q)}
                              className="text-left text-sm text-on-surface hover:text-primary bg-surface hover:bg-surface-container-low border border-outline-variant hover:border-primary rounded-lg px-3.5 py-2 transition-colors"
                            >
                              {qi + 1}. {q}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {resp?.sourceReferences && resp.sourceReferences.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-outline-variant/70">
                        <span className="text-xs text-on-surface-variant mr-1">Tài liệu tham khảo:</span>
                        {resp.sourceReferences.map(src => (
                          <a
                            key={src.documentId}
                            href={src.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface-container-low text-primary text-xs font-medium hover:underline"
                          >
                            <ExternalLink size={11} aria-hidden="true" />
                            <span>{src.title || src.documentCode}</span>
                          </a>
                        ))}
                      </div>
                    )}

                    {isLatestAssistant && resp?.analysisId && (
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-outline-variant/70 text-xs text-on-surface-variant">
                        <span>Phân tích này có hữu ích không?</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={feedbackBusy || feedbackSent !== null}
                            onClick={() => onFeedback(true)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-medium transition-colors ${
                              feedbackSent === 'up'
                                ? 'bg-secondary-container border-secondary text-on-secondary-container'
                                : 'bg-surface border-outline-variant hover:border-primary hover:text-primary'
                            }`}
                          >
                            <ThumbsUp size={12} aria-hidden="true" /> Có
                          </button>
                          <button
                            type="button"
                            disabled={feedbackBusy || feedbackSent !== null}
                            onClick={() => onFeedback(false)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-medium transition-colors ${
                              feedbackSent === 'down'
                                ? 'bg-error-container border-error text-on-error-container'
                                : 'bg-surface border-outline-variant hover:border-error hover:text-error'
                            }`}
                          >
                            <ThumbsDown size={12} aria-hidden="true" /> Chưa
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}

            {busy && (
              <div className="flex items-start gap-2.5">
                <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-primary text-on-primary shrink-0">
                  <Bot size={16} aria-hidden="true" />
                </span>
                <div role="status" className="rounded-2xl rounded-tl-sm bg-surface-container-lowest border border-outline-variant px-4 py-3 text-sm text-on-surface-variant flex items-center gap-2.5">
                  <span className="inline-flex gap-1">
                    <span className="w-2 h-2 rounded-full bg-primary/70 animate-bounce [animation-delay:-0.2s]" />
                    <span className="w-2 h-2 rounded-full bg-primary/70 animate-bounce [animation-delay:-0.1s]" />
                    <span className="w-2 h-2 rounded-full bg-primary/70 animate-bounce" />
                  </span>
                  <span>Đang tìm câu trả lời…</span>
                </div>
              </div>
            )}
            {!busy && children}
          </>
        )}
      </div>

      {/* Generous Bottom Chat Composer */}
      <form onSubmit={onSubmit} className="shrink-0 border-t border-outline-variant bg-surface-container-lowest p-3.5 sm:p-4 flex flex-col gap-2.5">
        {progress}
        {replyTo && (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-surface-container-low text-xs text-primary">
            <span className="truncate">
              <strong>Đang trả lời:</strong> {replyTo}
            </span>
            <button
              type="button"
              onClick={onClearReplyTo}
              aria-label="Hủy trả lời câu hỏi"
              className="text-on-surface-variant hover:text-on-surface shrink-0"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        {showErrorCode && (
          <div className="flex items-center gap-2">
            <Terminal size={15} className="text-primary shrink-0" aria-hidden="true" />
            <input
              type="text"
              disabled={busy}
              value={errorCode}
              onChange={e => onErrorCodeChange(e.target.value)}
              placeholder="Nhập mã lỗi phần cứng / BIOS / BSOD (VD: WHEA_UNCORRECTABLE_ERROR, PPT004...)"
              className="flex-1 h-9 rounded-lg border border-outline-variant bg-surface px-3 font-mono text-xs sm:text-sm text-on-surface focus:border-primary focus:bg-white focus:outline-none"
            />
          </div>
        )}

        {needLogin && !isLoggedIn && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface border border-outline-variant px-4 py-3">
            <span className="text-sm text-on-surface-variant">
              Câu này cần đăng nhập. Đăng nhập xong, câu hỏi sẽ được gửi ngay.
            </span>
            <Button type="button" onClick={onRequireLogin}>
              <LogIn size={16} aria-hidden="true" />
              <span>Đăng nhập</span>
            </Button>
          </div>
        )}
          <div className="flex items-end gap-2.5">
            <textarea
              id="diagnostic-chat-input"
              rows={2}
              disabled={busy}
              value={symptomText}
              onChange={e => onSymptomTextChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                progress ? 'Nhập câu trả lời…' : messages.length === 0
                  ? 'Nhập câu hỏi của bạn…'
                  : 'Nhập câu trả lời hoặc câu hỏi khác…'
              }
              className="flex-1 resize-none rounded-xl border border-outline-variant bg-surface px-4 py-2.5 text-[15px] leading-relaxed text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <Button
              type="submit"
              disabled={busy || !canSend}
              className="h-12 px-5 rounded-xl shrink-0"
            >
              <Send size={16} aria-hidden="true" />
              <span>Gửi</span>
            </Button>
          </div>
      </form>
    </section>
  )
}
