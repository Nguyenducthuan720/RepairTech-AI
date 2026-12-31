import { useEffect, useRef, useState } from 'react'
import type { ChatTurn } from '@/components/ai/DiagnosticChatPanel'
import type { ShopController } from '@/hooks/useShop'
import { accountApi, aiApi, ApiError, money, servicesApi } from '@/lib/shop-api'
import {
  fold, fromSaved, isStop, nextStep, readAnswer,
  type BookData, type Choice, type OrderData, type Step, type Task, type TaskKind,
} from '@/lib/chat-task'
import { feeText, shopAddress } from '@/components/repair/PickupChoice'
import { dayOf, hourOf, nextHours, shopIn, windowOf } from '@/lib/visit-hours'
import type { ChatAction, Product } from '@/types/domain'

type Data = OrderData & BookData
/** An hour belongs to one shop, so changing the place asks for the hour again. */
const noTime = { time: undefined, visitAt: undefined, providerId: undefined }
const noWay = { way: undefined, area: undefined, pickupAt: undefined, ...noTime }
type Question = { text: string; choices?: Choice[]; preview?: Task['preview'] }
const failure = (err: unknown) => err instanceof ApiError ? err.message : 'Mất kết nối. Hãy thử lại.'
const pickable = (products: Product[]): Choice[] => products.map(p => ({
  label: p.name, detail: `${money(p.price)} · còn ${p.available}`, value: { product: p },
}))

export function useChatTask({ shop, device, described, onTurns }: {
  shop: ShopController
  /** The machine already chosen for the conversation. */
  device: { modelId?: string; name?: string }
  /** The fault the customer already described to the assistant. */
  described?: string
  onTurns: (turns: ChatTurn[]) => void
}) {
  const [task, setTask] = useState<Task>()
  const [busy, setBusy] = useState(false)
  // Work that finishes after the customer stopped or changed the task must not speak any more.
  const run = useRef(0)

  const say = (text: string, actions?: ChatAction[]) => onTurns([{ role: 'assistant', text, response: {
    conversationId: '', intent: 'help', summary: text, actions, needMoreInformation: false, disclaimer: '',
  } }])
  const heard = (text: string) => onTurns([{ role: 'user', text }])

  async function question(kind: TaskKind, data: Data, step: Step): Promise<Question> {
    const { profile } = shop
    const phones = profile?.phone && readAnswer('phone', profile.phone, data)
    switch (step) {
      case 'product': return { text: data.products.length ? 'Bạn chọn mẫu nào?' : 'Bạn cần mua linh kiện nào? Ví dụ: RAM 16GB, SSD 1TB dưới 2 triệu, RTX 4060.', choices: pickable(data.products) }
      case 'quantity': return { text: `Bạn mua mấy cái? Cửa hàng còn ${data.product!.available}.`,
        choices: [1, 2].filter(n => n <= data.product!.available).map(quantity => ({ label: String(quantity), value: { quantity } })) }
      case 'login': return { text: kind === 'order' ? 'Đăng nhập để mình ghi đơn đúng tài khoản của bạn. Các câu trả lời vẫn được giữ.'
        : 'Đăng nhập để mình ghi lịch đúng tài khoản của bạn. Các câu trả lời vẫn được giữ.' }
      case 'place': {
        const saved = await accountApi.addresses().catch(() => [])
        if (!saved.length) return question(kind, data, 'recipient')
        return { text: 'Giao tới địa chỉ nào?', choices: [
          ...saved.slice(0, 3).map(a => ({ label: `${a.addressLine}, ${a.city}`, detail: `${a.recipient} · ${a.phone}`, value: fromSaved(a) })),
          { label: 'Địa chỉ khác', value: { newAddress: true } }] }
      }
      case 'recipient': return { text: 'Người nhận tên gì?', choices: profile?.fullName ? [{ label: profile.fullName, value: { newAddress: true, recipient: profile.fullName } }] : [] }
      case 'phone': return { text: kind === 'order' ? 'Số điện thoại người nhận?' : 'Số điện thoại để cửa hàng liên hệ? Sau này bạn tra bảo hành bằng số này.',
        choices: phones && 'patch' in phones ? [{ label: phones.patch.phone!, value: phones.patch }] : [] }
      case 'address': return { text: 'Giao tới đâu? Ghi số nhà, đường, phường và tỉnh thành.' }
      case 'method': return { text: 'Bạn thanh toán thế nào?', choices: [
        { label: 'Trả tiền mặt khi nhận hàng', value: { method: 'cod' } }, { label: 'Trả trước qua VNPAY', detail: 'Bản thử nghiệm, không trừ tiền thật', value: { method: 'vnpay_sandbox' } }] }
      case 'device': return { text: 'Máy của bạn là máy gì? Ví dụ: Dell Inspiron 15 3511.', choices: [
        ...(device.name ? [{ label: device.name, value: { device: device.name, modelId: device.modelId } }] : []),
        { label: 'Laptop, không rõ tên', value: { device: 'Laptop, chưa rõ tên máy' } }, { label: 'PC để bàn', value: { device: 'PC để bàn' } }] }
      case 'symptoms': return { text: 'Máy bị gì? Tả ngắn gọn điều bạn thấy.', choices: [
        ...(described ? [{ label: described.length > 90 ? described.slice(0, 90) + '…' : described, detail: 'Dùng mô tả bạn đã nhắn', value: { symptoms: described.slice(0, 1200) } }] : []),
        ...['Không lên nguồn', 'Máy chậm, hay treo', 'Quạt kêu to, máy nóng', 'Vệ sinh, bảo dưỡng'].map(symptoms => ({ label: symptoms, value: { symptoms } }))] }
      case 'city': {
        const cities = [...new Set((await servicesApi.shops().catch(() => [])).map(s => s.city))].slice(0, 6)
        return { text: 'Bạn muốn sửa ở cửa hàng nào?', choices: cities.map(city => ({ label: city, value: { city } })) }
      }
      case 'way': {
        const near = shopIn(await servicesApi.shops(), data.city!)!
        return { text: 'Đưa máy tới cửa hàng bằng cách nào?', choices: [
          { label: 'Tôi mang máy tới', detail: shopAddress(near), value: { way: 'bring' } },
          { label: 'Cửa hàng tới lấy máy', detail: feeText(near.pickup!), value: { way: 'pickup' } }] }
      }
      case 'area': {
        const near = shopIn(await servicesApi.shops(), data.city!)!
        return { text: 'Bạn ở khu vực nào? Không có khu vực của bạn thì hãy tự mang máy tới.', choices: [
          ...near.pickup!.areas.map(area => ({ label: area, value: { area } })), { label: 'Tôi tự mang máy tới', value: { way: 'bring' } }] }
      }
      case 'pickupAt': return { text: 'Tới lấy máy ở đâu? Ghi số nhà, đường và phường.' }
      case 'time': {
        const near = shopIn(await servicesApi.shops(), data.city!)!
        const fetching = data.way === 'pickup'
        const hours = await nextHours(near.id, fetching)
        const elsewhere = { label: 'Chọn thành phố khác', value: { city: undefined, ...noWay } }
        if (!hours.length) return { text: `${near.name} kín giờ mấy ngày tới. Bạn chọn nơi khác${near.hotline ? `, gọi ${near.hotline}` : ''}, hoặc xem ngày xa hơn ở trang Đặt lịch sửa.`, choices: [elsewhere] }
        if (fetching) return { text: `${near.name} tới lấy máy khung giờ nào? Kiểm tra miễn phí, giá sửa báo sau khi kiểm tra.`,
          choices: hours.map(visitAt => {
            const label = `${windowOf(visitAt)}, ${dayOf(visitAt)}`
            return { label, value: { visitAt, providerId: near.id, time: `${label}\n${near.name} tới lấy. ${feeText(near.pickup!)}` } }
          }) }
        return { text: `Bạn mang máy tới ${near.name}, ${near.addressLine} lúc nào? Kiểm tra miễn phí, giá sửa báo sau khi kiểm tra.`,
          choices: hours.map(visitAt => {
            const label = `${hourOf(visitAt)}, ${dayOf(visitAt)}`
            return { label, value: { visitAt, providerId: near.id, time: `${label}\n${near.name}, ${near.addressLine}` } }
          }) }
      }
      case 'confirm': return kind === 'book' ? { text: 'Bạn xem lại rồi bấm giữ lịch nhé.' } : { text: 'Bạn xem lại đơn rồi bấm xác nhận nhé.',
        preview: await aiApi.previewOrder(orderBody(data)) }
    }
  }

  /** Asks for the next missing answer. `note` is said first in the same turn. */
  async function advance(kind: TaskKind, data: Data, note = '') {
    const turn = ++run.current
    setBusy(true)
    const step = nextStep(kind, data, Boolean(shop.profile))
    try {
      if (step === 'way') {
        const near = shopIn(await servicesApi.shops(), data.city!)
        if (turn !== run.current) return
        if (!near) return await advance(kind, { ...data, city: undefined }, `Chưa có cửa hàng nào ở ${data.city}.`)
        if (!near.pickup?.areas.length) return await advance(kind, { ...data, way: 'bring' }, note)
      }
      const q = await question(kind, data, step)
      if (turn !== run.current) return
      setTask({ kind, data, step, choices: q.choices ?? [], preview: q.preview, key: crypto.randomUUID() } as Task)
      say([note, q.text].filter(Boolean).join('\n'))
    } catch (err) {
      if (turn !== run.current) return
      // Only the order preview can fail here. A refusal means the part sold out or lost its price.
      if (!(err instanceof ApiError) || err.status !== 409) return await advance(kind, { ...data, method: undefined }, failure(err))
      const again: Data = { ...data, product: undefined, quantity: undefined, products: [] }
      setTask({ kind, data: again, step: 'product', choices: [] } as Task)
      say(`${failure(err)}\nBạn muốn chọn linh kiện khác không?`)
    } finally {
      if (turn === run.current) setBusy(false)
    }
  }

  function start(kind: TaskKind, prefill: Partial<Data> = {}, options: { note?: string; user?: string } = {}) {
    if (options.user) heard(options.user)
    void advance(kind, { products: [], ...prefill }, options.note)
  }

  /** The server has already greeted and listed the products, so only the buttons are added. */
  function resume(products: Product[]) {
    run.current += 1
    setTask({ kind: 'order', data: { products }, step: 'product', choices: pickable(products) })
  }

  function stop() {
    run.current += 1
    setBusy(false)
    setTask(undefined)
  }

  function choose(choice: Choice) {
    if (!task || busy) return
    heard(choice.label)
    void advance(task.kind, { ...task.data, ...choice.value as Partial<Data> } as Data)
  }

  function edit(step: Step) {
    if (!task || busy) return
    const data = { ...task.data } as Data
    if (step === 'product') Object.assign(data, { product: undefined, quantity: undefined, products: [] })
    else if (step === 'place') Object.assign(data, { addressId: undefined, newAddress: undefined, recipient: undefined, phone: undefined, address: undefined })
    else if (step === 'city') Object.assign(data, { city: undefined, ...noWay })
    else if (step === 'way') Object.assign(data, noWay)
    else if (step === 'time') Object.assign(data, noTime)
    else if (step === 'device') Object.assign(data, { device: undefined, modelId: undefined })
    else Object.assign(data, { [step]: undefined })
    void advance(task.kind, data)
  }

  async function answer(raw: string) {
    const text = raw.trim()
    if (!task || busy || !text) return
    heard(text)
    if (isStop(text)) {
      stop()
      say('Đã dừng. Chưa có đơn hay yêu cầu nào được gửi.')
      return
    }
    const turn = ++run.current
    setBusy(true)
    try {
      const data = task.data as Data
      // A danger in the description comes before the booking; a side question is answered, then asked again.
      if (task.step === 'symptoms' || task.step !== 'product' && text.endsWith('?')) {
        const help = await aiApi.help(text)
        if (turn !== run.current) return
        const danger = help.matched && !help.topic && !help.task
        if (danger && task.step === 'symptoms') return await advance(task.kind, { ...data, symptoms: text }, help.summary)
        if (danger || help.matched && help.topic && text.endsWith('?')) {
          say(help.summary ?? '')
          return
        }
      }
      if (task.step === 'product') return await search(text, data, turn)
      if (task.step === 'confirm' || task.step === 'login') {
        say(task.step === 'login' ? 'Bấm Đăng nhập bên dưới để tiếp tục.' : 'Đơn chỉ được gửi khi bạn bấm nút bên dưới. Cần đổi gì thì bấm Sửa ở dòng đó.')
        return
      }
      const typed = fold(text)
      const match = task.choices.find(c => fold(c.label) === typed) ?? (task.step === 'place' ? { value: { newAddress: true } } : undefined)
      const read = match ? { patch: match.value as Partial<Data> } : readAnswer(task.step, text, data)
      if ('error' in read) say(read.error)
      else await advance(task.kind, { ...data, ...read.patch } as Data)
    } catch (err) {
      if (turn === run.current) say(failure(err))
    } finally {
      if (turn === run.current) setBusy(false)
    }
  }

  async function search(text: string, data: Data, turn: number) {
    const typed = fold(text)
    const position = /^(?:cai |mau |so )?(?:thu )?([1-4])$/.exec(typed)?.[1]
    const named = position ? data.products[Number(position) - 1] : data.products.find(p => fold(p.name) === typed)
    if (named) return advance('order', { ...data, product: named })
    const res = await aiApi.help('mua giúp tôi ' + text)
    if (turn !== run.current) return
    if (res.task) {
      const products = res.products ?? []
      setTask({ kind: 'order', data: { ...data, products }, step: 'product', choices: pickable(products) })
    }
    say(res.matched ? res.summary ?? '' : 'Mình chưa nhận ra linh kiện này. Hãy ghi loại và thông số, ví dụ: RAM 16GB.')
  }

  async function confirm() {
    if (!task || busy || task.step !== 'confirm') return
    const turn = ++run.current
    const data = task.data as Data
    setBusy(true)
    try {
      if (task.kind === 'order') {
        const done = await aiApi.confirmOrder({ ...orderBody(data), confirmationHash: task.preview!.confirmationHash }, task.key!)
        setTask(undefined)
        say(`Đã đặt hàng. Mã đơn DH-${done.orderId.slice(0, 8).toUpperCase()}, tổng ${money(done.amount)}.\n` + (data.method === 'cod'
          ? 'Cửa hàng sẽ xác nhận rồi giao. Bạn trả tiền khi nhận hàng.'
          : done.paymentUrl ? 'Bấm Thanh toán VNPAY để hoàn tất.' : 'Chưa mở được VNPAY. Hãy mở đơn hàng để thanh toán lại.'), [
          ...(done.paymentUrl ? [{ label: 'Thanh toán VNPAY', route: 'tracking' as const, href: done.paymentUrl }] : []),
          { label: 'Theo dõi đơn hàng', route: 'tracking', tab: 'orders' }])
      } else {
        const phone = data.phone!
        const booking = { providerId: data.providerId!, visitAt: data.visitAt!, deviceDescription: data.device!, contactPhone: phone,
          pickup: data.way === 'pickup' ? { area: data.area!, address: data.pickupAt! } : undefined }
        const done = data.analysisId ? await aiApi.bookRepair(data.analysisId, { ...booking, notes: data.symptoms! })
          : await servicesApi.book({ ...booking, serviceType: 'REPAIR', deviceModelId: data.modelId, notes: data.symptoms })
        setTask(undefined)
        say(done.visit.pickup ? `Đã giữ lịch. Mã hẹn ${done.visit.code}.\n${done.visit.shop} tới lấy máy ${windowOf(done.visit.startAt)}, ${dayOf(done.visit.startAt)}, và gọi bạn trước khi tới.\nBận thì đổi hoặc hủy, không mất phí.`
          : `Đã giữ lịch. Mã hẹn ${done.visit.code}, đọc mã này ở quầy.\n${hourOf(done.visit.startAt)}, ${dayOf(done.visit.startAt)} tại ${done.visit.shop}, ${done.visit.address}.\nBận thì đổi hoặc hủy, không mất phí.`,
          [{ label: 'Xem lịch hẹn', route: 'tracking', tab: 'repairs' }])
      }
      if (shop.profile && !shop.profile.phone) void shop.reload().catch(() => {})
    } catch (err) {
      if (turn !== run.current) return
      // A new price needs a new summary. Anything else can be retried with the same key.
      if (task.kind === 'order' && err instanceof ApiError && err.status === 409) return await advance('order', data, failure(err))
      // The hour was taken in the meantime.
      if (data.visitAt && err instanceof ApiError && [400, 409].includes(err.status)) return await advance('book', { ...data, ...noTime }, failure(err))
      say(failure(err))
    } finally {
      setBusy(false)
    }
  }

  // Signing in continues the task; signing out drops it with the address and phone.
  const account = shop.profile?.id
  const seen = useRef(account)
  useEffect(() => {
    const before = seen.current
    seen.current = account
    if (before && !account) stop()
    else if (!before && account && task?.step === 'login') void advance(task.kind, task.data as Data)
  }, [account])

  return { task, busy, start, resume, stop, choose, edit, answer, confirm }
}

const orderBody = (data: Data) => ({
  productId: data.product!.id, quantity: data.quantity!, paymentMethod: data.method!,
  ...(data.addressId ? { addressId: data.addressId } : { recipient: data.recipient!, phone: data.phone!, address: data.address! }),
})
export type ChatTaskController = ReturnType<typeof useChatTask>
