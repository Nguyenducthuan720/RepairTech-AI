import { useEffect, useRef, useState, type FormEvent } from 'react'
import { History, RotateCcw } from 'lucide-react'
import { ConversationHistory } from '@/components/ai/ConversationHistory'
import { Button } from '@/components/ui/button'
import { aiApi, ApiError, type ConversationDetail } from '@/lib/shop-api'
import type { AiMessageResponse, DeviceModel, DiagnosticDraft, Product } from '@/types/domain'
import type { ShopController } from '@/hooks/useShop'
import { DiagnosticChatPanel, type ChatTurn } from '@/components/ai/DiagnosticChatPanel'
import { RootCauseReportCard } from '@/components/ai/RootCauseReportCard'
import { NextStepsPanel } from '@/components/ai/NextStepsPanel'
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
  const [draftText, setSymptomText] = useState(initialDraft?.symptom ?? '')
  const [draftCode, setErrorCode] = useState('')
  const [replyTo, setReplyTo] = useState('')
  const [city, setCity] = useState('TP. Hồ Chí Minh')
  const [messages, setMessages] = useState<ChatTurn[]>([])
  const [latestResponse, setLatestResponse] = useState<AiMessageResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedbackBusy, setFeedbackBusy] = useState(false)
  const [feedbackSent, setFeedbackSent] = useState<'up' | 'down' | null>(null)
  const [error, setError] = useState('')
  const [statusNotice, setStatusNotice] = useState('')
  const [showHistory, setShowHistory] = useState(false)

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

  function openConversation(detail: ConversationDetail) {
    resetConversation()
    const [kind, ...name] = (detail.deviceDescription ?? '').split(' · ')
    const known = models.find(m => m.id === detail.deviceModelId)
    setDeviceType(known ? (known.type === 'pc' ? 'pc' : 'laptop') : kind === 'PC' ? 'pc' : 'laptop')
    setModelId(detail.deviceModelId ?? '')
    setDeviceDesc(known ? '' : name.join(' · '))
    setConversationId(detail.id)
    setMessages(detail.messages.map(m => ({ role: m.sender, text: m.content })))
  }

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

  async function handleSubmit(e?: FormEvent, quick?: string) {
    e?.preventDefault()
    if (busy) return
    if (!shop.profile) {
      shop.open('login')
      return
    }

    // A one-tap reply is sent as is and leaves what is being typed alone.
    const symptomText = quick ?? draftText
    const errorCode = quick ? '' : draftCode
    const parts: string[] = []
    if (!quick && replyTo.trim()) parts.push(`Trả lời "${replyTo.trim()}":`)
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
    if (!quick) {
      setSymptomText('')
      setErrorCode('')
      setReplyTo('')
    }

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
      if (!quick) {
        setSymptomText(symptomText)
        setErrorCode(errorCode)
        setReplyTo(replyTo)
      }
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
    <div className="max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 flex flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="shop-title">Chẩn đoán AI</h1>
        <div className="flex flex-wrap gap-2">
          {shop.profile && <Button variant="outline" className="h-11" disabled={busy} onClick={() => setShowHistory(true)}><History size={17} />Lịch sử</Button>}
          {(conversationId || messages.length > 0) && <Button variant="outline" className="h-11" disabled={busy} onClick={() => {
            resetConversation()
            setModelId('')
            setDeviceDesc('')
            setSymptomText('')
          }}><RotateCcw size={17} />Cuộc mới</Button>}
        </div>
      </header>
      {showHistory && <ConversationHistory onPick={openConversation} onClose={() => setShowHistory(false)} />}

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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <DiagnosticChatPanel
          deviceType={deviceType}
          city={city}
          onCityChange={setCity}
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
          symptomText={draftText}
          onSymptomTextChange={setSymptomText}
          errorCode={draftCode}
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
          onStillBroken={() => void handleSubmit(undefined, 'Tôi đã thử các bước trên mà máy vẫn chưa được.')}
        />

        <aside
          id="diagnostic-result"
          aria-live="polite"
          className="scroll-mt-36 lg:scroll-mt-24 lg:col-span-5 lg:sticky lg:top-32 min-w-0 flex flex-col gap-4"
        >
          {latestResponse?.intent !== 'shopping' && !latestResponse?.unresolved && !latestResponse?.resolved && <RootCauseReportCard
            latestResponse={latestResponse}
            feedbackSent={feedbackSent}
            feedbackBusy={feedbackBusy}
            onFeedback={handleFeedback}
          />}

          {latestResponse?.unresolved ? <NextStepsPanel
            response={latestResponse}
            city={city}
            busy={busy}
            onAddToCart={handleAddRecToCart}
            onRequestRepair={handleCreateRepairRequest}
            onOpenRepair={onOpenRepair}
            onOpenStore={onOpenStore}
            onOpenProduct={onOpenProduct}
          /> : !latestResponse?.resolved && <PartsAndCostPanel
            latestResponse={latestResponse}
            city={city}
            busy={busy}
            onAddRecToCart={handleAddRecToCart}
            onCreateRepairRequest={handleCreateRepairRequest}
            onOpenRepairPage={onOpenRepair}
            onOpenStorePage={() => onOpenStore(latestResponse?.categoryCode ?? latestResponse?.referenceParts?.[0]?.categoryCode
              ?? latestResponse?.recommendations?.find(r => r.categoryCode)?.categoryCode ?? '')}
            onOpenProduct={onOpenProduct}
          />}
        </aside>
      </div>
    </div>
  )
}
