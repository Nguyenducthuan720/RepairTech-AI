import { useEffect, useRef, useState, type FormEvent } from 'react'
import { History, Maximize2, RotateCcw, X } from 'lucide-react'
import { ConversationHistory } from '@/components/ai/ConversationHistory'
import { Button } from '@/components/ui/button'
import { aiApi, ApiError, type ConversationDetail } from '@/lib/shop-api'
import type { AiMessageResponse, ChatAction, ChatDraft, DeviceModel, PageRoute, Product } from '@/types/domain'
import type { ShopController } from '@/hooks/useShop'
import { useChatTask } from '@/hooks/useChatTask'
import { TITLE } from '@/lib/chat-task'
import { ChatTaskCard } from '@/components/ai/ChatTaskCard'
import { DiagnosticChatPanel, type ChatTurn } from '@/components/ai/DiagnosticChatPanel'
import { RootCauseReportCard } from '@/components/ai/RootCauseReportCard'
import { NextStepsPanel } from '@/components/ai/NextStepsPanel'
import { PartsAndCostPanel } from '@/components/ai/PartsAndCostPanel'

/** One conversation, shown as a floating panel on any page or as the full page /chan-doan. */
export function Assistant({ layout, models, shop, draft, onClose, onNavigate, onOpenStore, onOpenProduct }: {
  layout: 'page' | 'panel' | 'closed'
  models: DeviceModel[]
  shop: ShopController
  draft?: ChatDraft
  onClose: () => void
  onNavigate: (route: PageRoute, tab?: string) => void
  onOpenStore: (category: string) => void
  onOpenProduct: (product: Product) => void
}) {
  const panel = layout !== 'page'
  const [conversationId, setConversationId] = useState<string>()
  const [modelId, setModelId] = useState('')
  const [deviceType, setDeviceType] = useState<'pc' | 'laptop'>('laptop')
  const [deviceDesc, setDeviceDesc] = useState('')
  const [draftText, setSymptomText] = useState('')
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

  const [needLogin, setNeedLogin] = useState(false)
  const pendingDraft = useRef(false)
  const askedDraft = useRef<ChatDraft>(undefined)
  const previousProfile = useRef(shop.profile)
  const session = useRef(0)
  const model = models.find(m => m.id === modelId)
  const analysed = messages.reduce((found, m, i) => m.response && !m.response.intent ? i : found, -1)
  const chatTask = useChatTask({ shop, described: analysed > 0 ? messages[analysed - 1].text : undefined, onTurns: turns => setMessages(prev => [...prev, ...turns]),
    device: { modelId: model?.id, name: model ? `${model.brand} ${model.model}` : deviceDesc.trim() || undefined } })
  const working = busy || chatTask.busy

  /** The answer already on screen may open a guided order or booking. */
  function follow(res: Pick<AiMessageResponse, 'task' | 'products'>) {
    if (res.task?.kind === 'order') chatTask.resume(res.products ?? [])
    else if (res.task?.kind === 'book') chatTask.start('book', res.task.prefill)
  }
  function handleStart(kind: 'order' | 'book') {
    setLatestResponse(null)
    setError('')
    chatTask.start(kind, {}, { user: kind === 'order' ? 'Mua giúp tôi' : 'Đặt lịch giúp tôi' })
  }
  function handleAction(action: ChatAction) {
    if (action.href) window.location.assign(action.href)
    else if (action.task) handleStart(action.task)
    else onNavigate(action.route, action.tab)
  }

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
    if (draftText.trim() || draftCode.trim()) void handleSubmit()
  }, [shop.ready, shop.profile])

  useEffect(() => {
    if (!draft || !shop.ready || askedDraft.current === draft) return
    askedDraft.current = draft
    if (working) setSymptomText(draft.text)
    else void handleSubmit(undefined, draft.text)
  }, [draft, shop.ready])

  useEffect(() => {
    if (layout !== 'panel') return
    // A phone would open its keyboard over the suggestions.
    if (window.matchMedia('(pointer: fine)').matches) document.getElementById('diagnostic-chat-input')?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [layout])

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
    chatTask.stop()
    setBusy(false)
    setReplyTo('')
    setErrorCode('')
    setConversationId(undefined)
    setMessages([])
    setLatestResponse(null)
    setFeedbackSent(null)
    setError('')
    setStatusNotice('')
    setNeedLogin(false)
  }

  async function handleSubmit(e?: FormEvent, quick?: string) {
    e?.preventDefault()
    if (working) return
    if (!shop.ready) return
    if (chatTask.task && !draftCode.trim()) {
      if (!quick) setSymptomText('')
      return void chatTask.answer(quick ?? draftText)
    }
    setNeedLogin(false)
    if (!shop.profile) return askWithoutAccount(quick)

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
      follow(res)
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

  /** Buying and repair questions need no account. Anything else waits in the box and is sent after signing in. */
  async function askWithoutAccount(quick?: string) {
    const text = (quick ?? draftText).trim()
    if (text.length < 2 && !draftCode.trim()) {
      setError('Hãy nhập câu hỏi có ít nhất 2 ký tự.')
      return
    }
    const requestSession = session.current
    setBusy(true)
    setError('')
    try {
      const res = !quick && draftCode.trim() ? { matched: false } : await aiApi.help(text)
      if (requestSession !== session.current) return
      if (!res.matched) {
        setSymptomText(text)
        setNeedLogin(true)
        pendingDraft.current = true
        return
      }
      if (!quick) setSymptomText('')
      setMessages(prev => [...prev, { role: 'user', text }, { role: 'assistant', text: res.summary ?? '', response: {
        conversationId: '', intent: 'help', summary: res.summary ?? '', actions: res.actions, needMoreInformation: false, disclaimer: '',
      } }])
      follow(res)
    } catch (err) {
      if (requestSession !== session.current) return
      setSymptomText(text)
      setError(err instanceof ApiError ? err.message : 'Trợ lý tạm thời chưa trả lời được. Hãy thử lại.')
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
      onNavigate('tracking', 'repairs')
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

  // A buying question is answered in the chat itself, so it opens no result panel.
  const result = latestResponse?.intent === 'help' ? null : latestResponse
  const showsResult = Boolean(result && !result.safetyWarning && !result.resolved
    && (result.unresolved || result.recommendations?.length || result.referenceParts?.length || result.products?.length))
  const results = result?.unresolved ? <NextStepsPanel
            response={result}
            city={city}
            busy={busy}
            onAddToCart={handleAddRecToCart}
            onRequestRepair={handleCreateRepairRequest}
            onOpenRepair={() => onNavigate('repair')}
            onOpenStore={onOpenStore}
            onOpenProduct={onOpenProduct}
          /> : !result?.resolved && <PartsAndCostPanel
            latestResponse={result}
            city={city}
            busy={busy}
            onAddRecToCart={handleAddRecToCart}
            onCreateRepairRequest={handleCreateRepairRequest}
            onOpenRepairPage={() => onNavigate('repair')}
            onOpenStorePage={() => onOpenStore(result?.categoryCode ?? result?.referenceParts?.[0]?.categoryCode
              ?? result?.recommendations?.find(r => r.categoryCode)?.categoryCode ?? '')}
            onOpenProduct={onOpenProduct}
          />
  const newChat = () => {
    resetConversation()
    setModelId('')
    setDeviceDesc('')
    setSymptomText('')
    pendingDraft.current = false
  }
  const started = Boolean(conversationId || messages.length)
  const iconButton = 'grid place-items-center size-11 rounded-lg hover:bg-white/10 disabled:opacity-50 focus-visible:outline-tag'

  return (
    <div role={panel ? 'dialog' : undefined} aria-label={panel ? 'Trợ lý hỏi đáp' : undefined} hidden={layout === 'closed'}
      className={layout === 'closed' ? '' : panel
        ? 'fixed z-40 inset-0 sm:inset-auto sm:right-5 sm:bottom-5 sm:w-[420px] sm:h-[min(700px,calc(100dvh-2.5rem))] flex flex-col overflow-hidden bg-white sm:rounded-2xl sm:border border-outline-variant shadow-2xl'
        : 'max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 flex flex-col gap-5'}>
      {panel ? <header className="shrink-0 flex items-center gap-0.5 bg-board text-white pl-4 pr-1.5 py-1.5">
        <h2 className="flex-1 text-lg font-bold">Trợ lý</h2>
        {started && <button type="button" className={iconButton} disabled={working} aria-label="Cuộc trò chuyện mới" title="Cuộc trò chuyện mới" onClick={newChat}><RotateCcw size={18} aria-hidden="true" /></button>}
        {shop.profile && <button type="button" className={iconButton} disabled={working} aria-label="Lịch sử" title="Lịch sử" onClick={() => setShowHistory(true)}><History size={18} aria-hidden="true" /></button>}
        <button type="button" className={iconButton} aria-label="Mở toàn trang" title="Mở toàn trang" onClick={() => onNavigate('ai')}><Maximize2 size={18} aria-hidden="true" /></button>
        <button type="button" className={iconButton} aria-label="Đóng trợ lý" title="Đóng" onClick={onClose}><X size={21} aria-hidden="true" /></button>
      </header> : <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="shop-title">Trợ lý RepairTech</h1>
        <div className="flex flex-wrap gap-2">
          {shop.profile && <Button variant="outline" className="h-11" disabled={working} onClick={() => setShowHistory(true)}><History size={17} />Lịch sử</Button>}
          {started && <Button variant="outline" className="h-11" disabled={working} onClick={newChat}><RotateCcw size={17} />Cuộc mới</Button>}
        </div>
      </header>}
      {showHistory && <ConversationHistory onPick={openConversation} onClose={() => setShowHistory(false)} />}

      {error && <div role="alert" className={'shrink-0 bg-error-container text-on-error-container px-4 py-3 text-sm font-medium' + (panel ? '' : ' rounded-xl')}>{error}</div>}
      {statusNotice && <div role="status" className={'shrink-0 bg-secondary-container text-on-secondary-container px-4 py-3 text-sm font-medium' + (panel ? '' : ' rounded-xl')}>{statusNotice}</div>}

      <div className={panel ? 'flex-1 min-h-0 flex flex-col' : 'grid grid-cols-1 lg:grid-cols-12 gap-6 items-start'}>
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
          compact={panel}
          visible={layout !== 'closed'}
          needLogin={needLogin}
          onAsk={question => void handleSubmit(undefined, question)}
          onAction={handleAction}
          onStart={handleStart}
          onBuy={products => chatTask.start('order', { products }, { user: 'Đặt mua giúp tôi' })}
          progress={chatTask.task && <div className="flex items-center justify-between gap-3 text-sm">
            <span className="font-semibold">{TITLE[chatTask.task.kind]}</span>
            <button type="button" className="min-h-11 px-2 font-semibold text-primary underline underline-offset-4 disabled:opacity-50" disabled={working} onClick={() => void chatTask.answer('Dừng')}>Dừng</button>
          </div>}
          busy={working}
          isLoggedIn={Boolean(shop.profile)}
          feedbackSent={feedbackSent}
          feedbackBusy={feedbackBusy}
          onFeedback={handleFeedback}
          onRequireLogin={() => shop.open('login')}
          onSubmit={handleSubmit}
          onQuickAnswer={handleQuickAnswer}
          onStillBroken={() => void handleSubmit(undefined, 'Tôi đã thử các bước trên mà máy vẫn chưa được.')}
        >
          <ChatTaskCard control={chatTask} onLogin={() => shop.open('login')} />
          {panel && !chatTask.task && showsResult && <div className="flex flex-col gap-3">
            {results}
            {result?.analysisId && <button type="button" className="self-start min-h-11 text-sm font-semibold text-primary underline underline-offset-4"
              onClick={() => onNavigate('ai')}>Xem phân tích đầy đủ</button>}
          </div>}
        </DiagnosticChatPanel>

        {!panel && <aside
          id="diagnostic-result"
          aria-live="polite"
          className="scroll-mt-36 lg:scroll-mt-24 lg:col-span-5 lg:sticky lg:top-32 min-w-0 flex flex-col gap-4"
        >
          {result?.intent !== 'shopping' && !result?.unresolved && !result?.resolved && <RootCauseReportCard
            latestResponse={result}
            feedbackSent={feedbackSent}
            feedbackBusy={feedbackBusy}
            onFeedback={handleFeedback}
          />}
          {results}
        </aside>}
      </div>
    </div>
  )
}
