import { useEffect, useRef, useState, type FormEvent } from 'react'
import { RotateCcw } from 'lucide-react'
import { aiApi, ApiError } from '@/lib/shop-api'
import type { AiMessageResponse, DeviceModel, Product } from '@/types/domain'
import type { ShopController } from '@/hooks/useShop'
import type { DiagnosticDraft } from '@/components/home/DiagnosticQuickForm'
import { DiagnosticChatPanel, type ChatTurn } from '@/components/ai/DiagnosticChatPanel'
import { RootCauseReportCard } from '@/components/ai/RootCauseReportCard'
import { PartsAndCostPanel } from '@/components/ai/PartsAndCostPanel'

interface AiDiagnosticPageProps {
  models: DeviceModel[]
  shop: ShopController
  initialDraft?: DiagnosticDraft | null
  onBookedRepair: () => void
  onOpenRepair: () => void
  onOpenStore: (category: string) => void
  onOpenProduct: (product: Product) => void
}

export function AiDiagnosticPage({
  models,
  shop,
  initialDraft,
  onBookedRepair,
  onOpenRepair,
  onOpenStore,
  onOpenProduct,
}: AiDiagnosticPageProps) {
  const [conversationId, setConversationId] = useState<string>()
  const [modelId, setModelId] = useState('')
  const [deviceType, setDeviceType] = useState<'pc' | 'laptop'>(initialDraft?.deviceType ?? 'laptop')
  const [deviceDesc, setDeviceDesc] = useState(initialDraft?.model ?? '')
  const [symptomText, setSymptomText] = useState(initialDraft?.symptom ?? '')
  const [errorCode, setErrorCode] = useState('')
  const [replyTo, setReplyTo] = useState('')
  const [city, setCity] = useState('TP. Hồ Chí Minh')
  const [messages, setMessages] = useState<ChatTurn[]>([])
  const [latestResponse, setLatestResponse] = useState<AiMessageResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedbackBusy, setFeedbackBusy] = useState(false)
  const [feedbackSent, setFeedbackSent] = useState<'up' | 'down' | null>(null)
  const [error, setError] = useState('')
  const [statusNotice, setStatusNotice] = useState('')

  const pendingDraft = useRef(Boolean(initialDraft?.symptom.trim()))
  const previousProfile = useRef(shop.profile)
  const session = useRef(0)

  useEffect(() => {
    if (previousProfile.current && !shop.profile) {
      resetConversation()
      setDeviceDesc('')
      setModelId('')
      setSymptomText('')
      pendingDraft.current = false
    }
    previousProfile.current = shop.profile
    if (!shop.ready || !shop.profile || !pendingDraft.current) return
    pendingDraft.current = false
    void handleSubmit()
  }, [shop.ready, shop.profile])

  const sessionCode = latestResponse?.analysisId
    ? `#AI-${latestResponse.analysisId.slice(0, 6).toUpperCase()}`
    : conversationId
      ? `#AI-${conversationId.slice(0, 6).toUpperCase()}`
      : '#AI-MỚI'

  function resetConversation() {
    session.current += 1
    setBusy(false)
    setReplyTo('')
    setErrorCode('')
    setConversationId(undefined)
    setMessages([])
    setLatestResponse(null)
    setFeedbackSent(null)
    setError('')
    setStatusNotice('')
  }

  async function handleSubmit(e?: FormEvent) {
    e?.preventDefault()
    if (busy) return
    if (!shop.profile) {
      shop.open('login')
      return
    }

    const parts: string[] = []
    if (replyTo.trim()) parts.push(`Trả lời "${replyTo.trim()}":`)
    if (errorCode.trim()) parts.push(`Mã lỗi: ${errorCode.trim()}`)
    if (symptomText.trim()) parts.push(symptomText.trim())
    const content = parts.join('\n')

    if ((symptomText.trim() + errorCode.trim()).length < 2 || content.length > 4000) {
      setError('Vui lòng nhập từ 2 đến 4.000 ký tự cho mô tả triệu chứng hoặc mã lỗi.')
      return
    }
    if (deviceDesc.trim().length === 1 || deviceDesc.trim().length > 190) {
      setError('Tên thiết bị cần từ 2 đến 190 ký tự hoặc để trống.')
      return
    }

    const requestSession = session.current
    setBusy(true)
    setLatestResponse(null)
    setError('')
    setStatusNotice('')
    setFeedbackSent(null)

    const userDisplay = [errorCode.trim() ? `[${errorCode.trim()}]` : '', symptomText.trim()]
      .filter(Boolean)
      .join(' ')
    setMessages(prev => [...prev, { role: 'user', text: userDisplay || content }])
    setSymptomText('')
    setErrorCode('')
    setReplyTo('')

    try {
      let convId = conversationId
      if (!convId) {
        const created = await aiApi.createConversation({
          deviceModelId: modelId || undefined,
          deviceDescription: [deviceType === 'pc' ? 'PC' : 'Laptop', deviceDesc.trim()].filter(Boolean).join(' · '),
        })
        if (requestSession !== session.current) return
        convId = created.id
        setConversationId(convId)
      }
      const res = await aiApi.sendMessage(convId, content, modelId || undefined, city.trim() || undefined)
      if (requestSession !== session.current) return
      setLatestResponse(res)
      setMessages(prev => [...prev, { role: 'assistant', text: res.summary, response: res }])
    } catch (err) {
      if (requestSession !== session.current) return
      setSymptomText(symptomText)
      setErrorCode(errorCode)
      setReplyTo(replyTo)
      setMessages(prev => prev.slice(0, -1))
      setError(err instanceof ApiError ? err.message : 'Dịch vụ AI tạm thời không khả dụng.')
    } finally {
      if (requestSession === session.current) setBusy(false)
    }
  }

  function handleQuickAnswer(question: string) {
    setReplyTo(question)
    requestAnimationFrame(() => document.getElementById('diagnostic-chat-input')?.focus())
  }

  async function handleAddRecToCart(analysisId: string, recId: string) {
    setBusy(true)
    setError('')
    setStatusNotice('')
    try {
      const nextCart = await aiApi.toCart(analysisId, recId)
      shop.syncCart(nextCart)
      setStatusNotice('Đã thêm linh kiện đề xuất vào giỏ hàng theo giá niêm yết hiện tại.')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể thêm linh kiện vào giỏ.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateRepairRequest(analysisId: string) {
    setBusy(true)
    setError('')
    setStatusNotice('')
    try {
      if (!city.trim()) {
        setError('Hãy nhập tỉnh hoặc thành phố tiếp nhận trước khi tạo yêu cầu sửa chữa.')
        return
      }
      const created = await aiApi.toRepairRequest(analysisId, city.trim())
      const code = created.id.slice(0, 8).toUpperCase()
      if (!created.recipientCount) {
        setStatusNotice(`Đã lưu yêu cầu #${code}, nhưng chưa có đơn vị sửa chữa nào tại ${city.trim()}. Hãy hủy yêu cầu này rồi đổi khu vực.`)
        return
      }
      setStatusNotice(`Đã gửi yêu cầu sửa chữa #${code} đến ${created.recipientCount} đơn vị.`)
      onBookedRepair()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể tạo yêu cầu sửa chữa.')
    } finally {
      setBusy(false)
    }
  }

  async function handleFeedback(helpful: boolean) {
    if (!latestResponse?.analysisId) return
    setFeedbackBusy(true)
    try {
      await aiApi.feedback(latestResponse.analysisId, helpful)
      setFeedbackSent(helpful ? 'up' : 'down')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không thể gửi phản hồi lúc này.')
    } finally {
      setFeedbackBusy(false)
    }
  }

  return (
    <div className="max-w-[1320px] w-full mx-auto px-3 sm:px-6 py-6 flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-2xl sm:text-3xl font-bold tracking-[-0.02em] text-on-surface">
            Chẩn đoán AI cho Laptop &amp; PC
          </h1>
          <p className="text-sm text-on-surface-variant">
            Trò chuyện trực tiếp với trợ lý AI để khoanh vùng lỗi gốc, xem linh kiện tương thích và chuyển sang đặt lịch sửa nhanh.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono text-xs px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-on-surface-variant">
            Phiên: {sessionCode}
          </span>
          {(conversationId || messages.length > 0) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                resetConversation()
                setModelId('')
                setDeviceDesc('')
                setSymptomText('')
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-xs font-semibold text-on-surface-variant hover:border-primary hover:text-primary transition-colors"
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>Hội thoại mới</span>
            </button>
          )}
        </div>
      </header>

      {error && (
        <div role="alert" className="rounded-xl bg-error-container text-on-error-container px-4 py-3 text-sm font-medium">
          {error}
        </div>
      )}

      {statusNotice && (
        <div className="rounded-xl bg-secondary-container text-on-secondary-container px-4 py-3 text-sm font-medium">
          {statusNotice}
        </div>
      )}

      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">Khu vực sửa chữa</span>
        <input value={city} maxLength={80} disabled={busy} placeholder="Tất cả khu vực"
          onChange={e => setCity(e.target.value)}
          className="h-10 rounded-lg border border-outline-variant px-3 bg-surface-container-lowest focus:outline-primary" />
        <span className="text-on-surface-variant">Áp dụng cho lần tư vấn tiếp theo và yêu cầu sửa chữa.</span>
      </label>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <DiagnosticChatPanel
          deviceType={deviceType}
          onDeviceTypeChange={type => {
            if (type === deviceType) return
            resetConversation()
            setDeviceType(type)
            setModelId('')
            setDeviceDesc('')
            setSymptomText('')
            pendingDraft.current = false
          }}
          models={models.filter(m => m.type === deviceType)}
          modelId={modelId}
          onModelIdChange={id => {
            resetConversation()
            setModelId(id)
            setDeviceDesc('')
          }}
          deviceDesc={deviceDesc}
          onDeviceDescChange={value => {
            resetConversation()
            setDeviceDesc(value)
            if (value) setModelId('')
          }}
          replyTo={replyTo}
          onClearReplyTo={() => setReplyTo('')}
          symptomText={symptomText}
          onSymptomTextChange={setSymptomText}
          errorCode={errorCode}
          onErrorCodeChange={setErrorCode}
          messages={messages}
          busy={busy}
          isLoggedIn={Boolean(shop.profile)}
          feedbackSent={feedbackSent}
          feedbackBusy={feedbackBusy}
          onFeedback={handleFeedback}
          onRequireLogin={() => shop.open('login')}
          onSubmit={handleSubmit}
          onQuickAnswer={handleQuickAnswer}
        />

        <aside
          id="diagnostic-result"
          aria-live="polite"
          className="scroll-mt-36 lg:scroll-mt-24 lg:col-span-5 lg:sticky lg:top-20 min-w-0 flex flex-col gap-4"
        >
          {latestResponse?.intent !== 'shopping' && <RootCauseReportCard
            latestResponse={latestResponse}
            feedbackSent={feedbackSent}
            feedbackBusy={feedbackBusy}
            onAnswerQuestion={handleQuickAnswer}
            onFeedback={handleFeedback}
          />}

          <PartsAndCostPanel
            latestResponse={latestResponse}
            city={city}
            busy={busy}
            onAddRecToCart={handleAddRecToCart}
            onCreateRepairRequest={handleCreateRepairRequest}
            onOpenRepairPage={onOpenRepair}
            onOpenStorePage={() => onOpenStore(latestResponse?.categoryCode ?? latestResponse?.referenceParts?.[0]?.categoryCode
              ?? latestResponse?.recommendations?.find(r => r.categoryCode)?.categoryCode ?? '')}
            onOpenProduct={onOpenProduct}
          />
        </aside>
      </div>
    </div>
  )
}
