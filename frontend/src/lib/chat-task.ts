import type { Address, OrderPreview, PaymentMethod } from '@/lib/shop-api'
import type { Product } from '@/types/domain'

/** A guided order or booking in the chat (BR-084): one short question at a time, then a summary the customer confirms. */
export type TaskKind = 'order' | 'book'
export type OrderData = {
  products: Product[]; product?: Product; quantity?: number
  addressId?: string; newAddress?: boolean; recipient?: string; phone?: string; address?: string; method?: PaymentMethod
}
export type BookData = {
  /** Set when the booking starts from an AI answer; the shop then reads what the customer told the assistant. */
  analysisId?: string
  modelId?: string; device?: string; symptoms?: string
  city?: string; phone?: string
  /** `visitAt` is a real free hour at `providerId`; `time` is how the summary shows it (BR-094). */
  time?: string; visitAt?: string; providerId?: string
  /** Whether the customer brings the device or the shop fetches it, and then where (BR-103). Never sent to the assistant. */
  way?: 'bring' | 'pickup'; area?: string; pickupAt?: string
}
export type Step = 'product' | 'quantity' | 'login' | 'place' | 'recipient' | 'phone' | 'address' | 'method'
  | 'device' | 'symptoms' | 'city' | 'way' | 'area' | 'pickupAt' | 'time' | 'confirm'
export type Choice = { label: string; detail?: string; value: unknown }
export type Task = { choices: Choice[]; step: Step; preview?: OrderPreview; key?: string }
  & ({ kind: 'order'; data: OrderData } | { kind: 'book'; data: BookData })
export type Row = { label: string; value: string; step: Step }

export const TITLE: Record<TaskKind, string> = { order: 'Đang đặt hàng', book: 'Đang đặt lịch sửa' }
export const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim()

/** The first thing still missing. Correcting a line on the summary clears it, so the same rule asks for it again. */
export function nextStep(kind: TaskKind, data: OrderData & BookData, signedIn: boolean): Step {
  if (kind === 'order') return !data.product ? 'product' : !data.quantity ? 'quantity' : !signedIn ? 'login'
    : !data.addressId && !data.newAddress ? 'place' : !data.recipient ? 'recipient' : !data.phone ? 'phone'
    : !data.address ? 'address' : !data.method ? 'method' : 'confirm'
  return !data.device ? 'device' : !data.symptoms ? 'symptoms' : !data.city ? 'city' : !data.way ? 'way'
    : data.way === 'pickup' && !data.area ? 'area' : data.way === 'pickup' && !data.pickupAt ? 'pickupAt' : !data.visitAt ? 'time'
    : !signedIn ? 'login' : !data.phone ? 'phone' : 'confirm'
}

export const fromSaved = (a: Address): Partial<OrderData> =>
  ({ addressId: a.id, recipient: a.recipient, phone: a.phone, address: `${a.addressLine}, ${a.city}` })

const between = (text: string, min: number, max: number, message: string) =>
  text.length < min || text.length > max ? { error: message } : undefined

/** Reads a typed answer. Buttons skip this and carry their value. */
export function readAnswer(step: Step, raw: string, data: OrderData): { patch: Partial<OrderData & BookData> } | { error: string } {
  const text = raw.trim(), plain = fold(text)
  switch (step) {
    case 'quantity': {
      const quantity = Number(plain.match(/\d+/)?.[0] ?? (/\bmot\b/.test(plain) ? 1 : /\bhai\b/.test(plain) ? 2 : NaN))
      const max = Math.min(50, data.product?.available ?? 1)
      return quantity >= 1 && quantity <= max ? { patch: { quantity } } : { error: `Hãy nhập số từ 1 đến ${max}.` }
    }
    case 'phone': {
      const phone = text.replace(/[\s.()-]/g, '')
      return /^(?:0|\+84)\d{9,10}$/.test(phone) ? { patch: { phone } } : { error: 'Số điện thoại chưa đúng. Ví dụ: 0901234567.' }
    }
    case 'recipient': return between(text, 2, 100, 'Hãy nhập tên người nhận, từ 2 ký tự.') ?? { patch: { recipient: text } }
    case 'address': return between(text, 8, 300, 'Hãy nhập đủ số nhà, đường, phường và tỉnh thành.') ?? { patch: { address: text } }
    case 'method': return /vnpay|online|truc tuyen|chuyen khoan|the\b/.test(plain) ? { patch: { method: 'vnpay_sandbox' } }
      : /cod|tien mat|nhan hang|khi nhan/.test(plain) ? { patch: { method: 'cod' } } : { error: 'Hãy chọn một trong hai cách thanh toán.' }
    case 'device': return between(text, 2, 200, 'Hãy ghi tên máy, từ 2 ký tự.') ?? { patch: { device: text } }
    case 'symptoms': return between(text, 3, 1200, 'Hãy tả lỗi rõ hơn một chút.') ?? { patch: { symptoms: text } }
    case 'pickupAt': return between(text, 5, 200, 'Hãy ghi số nhà, đường và phường.') ?? { patch: { pickupAt: text } }
    case 'city': return between(text, 2, 80, 'Hãy nhập tỉnh hoặc thành phố.') ?? { patch: { city: text } }
    case 'time': return { error: 'Hãy bấm một giờ còn trống ở trên. Muốn ngày khác thì chọn trong trang Đặt lịch sửa.' }
    default: return { error: 'Hãy dùng các nút bên trên.' }
  }
}

export const isStop = (raw: string) => /^(?:huy|dung|thoi|dung lai|thoat|khong dat nua|thoi khong dat nua|huy dat (?:lich|hang))[.! ]*$/.test(fold(raw))
