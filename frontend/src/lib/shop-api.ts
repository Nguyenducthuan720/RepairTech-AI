import type {
  AiMessageResponse, BookingSlot, Category, DeviceModel, PcBuildSuggestionResponse,
  Product, ProductCompatibility, ProductPage, QuoteItem, RepairOrderSummary, RepairRequestSummary,
  ServiceItem, ServiceTypeDef, WarrantyItem,
} from '@/types/domain'

export type Profile = {
  id: string; fullName: string; email: string; roles?: string[]
  stores?: import('@/types/domain').ManagedStore[]
}
export type CartLine = {
  id: string; name: string; sku: string | null; seller: string; quantity: number
  imageUrl?: string | null; categoryCode?: string | null
  price: number | null; available: number; subtotal: number; priceChanged: boolean; seenPrice: number
}
export type Cart = {
  items: CartLine[]; version: string; total: number; shippingFee: number; subtotal: number; canCheckout: boolean
}
export type Order = {
  checkoutId: string
  payment: { method: string; status: string } | null
  shippingFee: number
  id: string; seller: string; status: string; createdAt: string; expiresAt: string | null; total: number
  address: { recipient: string; phone: string; address: string }
  items: { name: string; quantity: number; price: number; sku: string; imageUrl?: string | null; categoryCode?: string }[]
}

export const money = (amount: number | null | undefined) =>
  amount == null ? 'Cần báo giá' : amount.toLocaleString('vi-VN') + '₫'

let access = ''
let pending: Promise<boolean> | undefined

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

export async function call<T>(path: string, method = 'GET', body?: unknown, key?: string, retry = true): Promise<T> {
  const response = await fetch('/api/v1/' + path, {
    method,
    headers: {
      'X-RepairTech': 'web',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(access ? { Authorization: 'Bearer ' + access } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (response.status === 401 && retry && !path.startsWith('auth/browser/')) {
    if (await restore()) return call<T>(path, method, body, key, false)
  }
  if (response.status === 204) return undefined as T
  const data = await response.json()
  if (!response.ok) {
    const message = response.status === 401
      ? (path.endsWith('/login') ? 'Thông tin đăng nhập chưa đúng hoặc tài khoản chưa kích hoạt.' : 'Vui lòng đăng nhập lại.')
      : response.status >= 500 && !(response.status === 503 && path.startsWith('ai/')) ? 'Hệ thống tạm gián đoạn. Vui lòng thử lại.'
      : typeof data.message === 'string' ? data.message : Array.isArray(data.message) ? data.message.join('; ') : 'Kiểm tra lại thông tin đã nhập.'
    throw new ApiError(message, response.status)
  }
  return data
}

export async function login(email: string, password: string) {
  const data = await call<{ accessToken: string }>('auth/browser/login', 'POST', { email, password })
  access = data.accessToken
}

export function restore() {
  pending ??= call<{ accessToken: string | null }>('auth/browser/refresh', 'POST')
    .then(pair => { access = pair.accessToken ?? ''; return Boolean(access) })
    .catch(error => {
      if (error instanceof ApiError && error.status === 401) { access = ''; return false }
      throw error
    }).finally(() => { pending = undefined })
  return pending
}

export async function logout() {
  await call('auth/browser/logout', 'POST')
  access = ''
}

// Public & domain API helpers
export const catalogApi = {
  filters: (code: string) => call<{ brands: { brand: string; count: number }[]; specs: { name: string; value: string; count: number }[] }>(
    'products/filters' + (code ? '?categoryCode=' + encodeURIComponent(code) : '')),
  compare: (ids: string[]) => call<{ specKeys: string[]; products: (Product & { specifications: Record<string, string> })[] }>(
    'products/compare?ids=' + ids.join(',')),
  products: (params: URLSearchParams, modelId?: string) =>
    call<ProductPage>((modelId ? `device-models/${modelId}/compatible-parts` : 'products') + '?' + params.toString()),
  productDetail: (id: string) => call<Product>(`products/${id}`),
  productSpecs: (id: string) => call<{ name: string; value: string }[]>(`products/${id}/specifications`),
  productCompatibility: (id: string) => call<ProductCompatibility[]>(`products/${id}/compatibility`),
  categories: () => call<Category[]>('categories'),
  deviceModels: () => call<DeviceModel[]>('device-models'),
}

export const servicesApi = {
  types: () => call<ServiceTypeDef[]>('services/types'),
  list: (params?: URLSearchParams) =>
    call<{ total: number; items: ServiceItem[] }>('services' + (params ? '?' + params.toString() : '')),
  book: (payload: {
    serviceType: ServiceTypeDef['code']
    servicePriceId?: string
    deviceModelId?: string
    deviceDescription: string
    city: string
    notes?: string
  }) => call<{ id: string; status: string; checklist: string[] }>('services/book', 'POST', payload),
  suggestPcBuild: (payload: {
    task?: string
    modernOnly?: boolean
    purpose: 'office' | 'coding' | 'gaming' | 'workstation'
    budgetVnd: number
    memoryType?: 'DDR4' | 'DDR5' | 'any'
    psuFormFactor?: 'ATX' | 'SFX' | 'any'
    needStorageHdd?: boolean
    includePeripherals?: boolean
    city?: string
  }) => call<PcBuildSuggestionResponse>('services/pc-build/suggest', 'POST', payload),
  addBuildToCart: (items: { productId: string; quantity: number; price: number }[]) =>
    call<Cart>('services/pc-build/add-to-cart', 'POST', { items }),
}

export const aiApi = {
  createConversation: (payload: { deviceModelId?: string; deviceDescription?: string }) =>
    call<{ id: string }>('ai/conversations', 'POST', payload),
  sendMessage: (conversationId: string, content: string, deviceModelId?: string, city?: string) =>
    call<AiMessageResponse>(`ai/conversations/${conversationId}/messages`, 'POST', { content, deviceModelId, city }),
  toCart: (analysisId: string, recommendationId: string) =>
    call<Cart>(`ai/analyses/${analysisId}/to-cart`, 'POST', { recommendationId }),
  toRepairRequest: (analysisId: string, city: string) =>
    call<{ id: string; recipientCount: number }>(`ai/analyses/${analysisId}/to-repair-request`, 'POST', { city }),
  feedback: (analysisId: string, helpful: boolean, comment?: string) =>
    call<{ id: string; helpful: boolean }>(`ai/analyses/${analysisId}/feedback`, 'POST', { helpful, comment }),
}

export type PaymentMethod = 'cod' | 'vnpay_sandbox'

export type PaymentInitResponse = {
  id: string
  checkoutGroupId: string | null
  repairOrderId: string | null
  method: string
  amount: number
  currency: string
  status: string
  paymentUrl?: string | null
  replay?: boolean
}

export const paymentsApi = {
  initiate: (
    payload: { checkoutGroupId?: string; repairOrderId?: string; method: PaymentMethod },
    idempotencyKey?: string,
  ) => call<PaymentInitResponse>('payments', 'POST', payload, idempotencyKey),
}

export const trackingApi = {
  orders: () => call<Order[]>('orders'),
  cancelOrder: (id: string) => call<Order>(`orders/${id}/cancel`, 'POST'),
  confirmDelivery: (id: string) => call<Order>(`orders/${id}/confirm-delivery`, 'POST'),
  repairRequests: () => call<RepairRequestSummary[]>('repair-requests'),
  repairOrders: () => call<RepairOrderSummary[]>('repair-orders'),
  warranties: () => call<WarrantyItem[]>('warranties'),
  createWarrantyRequest: (warrantyId: string, description: string) =>
    call<{ id: string; status: string }>('warranty-requests', 'POST', { warrantyId, description }),
}

type QuoteTerms = { terms: string; warrantyTerms: string; durationMinutes: number; expiresAt: string; items: QuoteItem[] }

export const repairApi = {
  cancelRequest: (id: string) => call(`repair-requests/${id}/cancel`, 'POST'),
  acceptQuote: (id: string) => call(`quotations/${id}/accept`, 'POST'),
  rejectQuote: (id: string) => call(`quotations/${id}/reject`, 'POST'),
  slots: (providerId: string, date: string, durationMinutes: number) =>
    call<{ slots: BookingSlot[] }>(`providers/${providerId}/slots?date=${date}&durationMinutes=${durationMinutes}`),
  book: (quotationId: string, slot: BookingSlot, key: string) => call('appointments', 'POST',
    { quotationId, technicianId: slot.technicianId, startAt: slot.startAt, endAt: slot.endAt }, key),
  cancelAppointment: (id: string) => call(`appointments/${id}/cancel`, 'POST'),
  decideOfficial: (orderId: string, approved: boolean, quotationId?: string) =>
    call(`repair-orders/${orderId}/approve-official`, 'POST', { approved, quotationId }),
  decideChange: (id: string, approved: boolean, stopRepair = false) =>
    call(`change-requests/${id}/approve`, 'POST', { approved, stopRepair }),
  complete: (orderId: string, accepted: boolean) => call(`repair-orders/${orderId}/complete`, 'POST', { accepted }),
  // Shop and technician side
  sendQuote: (requestId: string, providerId: string, quote: QuoteTerms) =>
    call(`repair-requests/${requestId}/quotations`, 'POST', { providerId, ...quote }),
  inspect: (orderId: string, inspectionResult: string, officialQuote?: QuoteTerms) =>
    call(`repair-orders/${orderId}/inspect`, 'POST', { inspectionResult, officialQuote }),
  requestChange: (orderId: string, reason: string, items: Omit<QuoteItem, 'kind'>[]) =>
    call(`repair-orders/${orderId}/change-requests`, 'POST', { reason, items }),
  confirmCash: (paymentId: string) => call(`payments/${paymentId}/confirm-cash`, 'POST', {}),
}

export const partImageUrl = (p: Pick<Product, 'imageUrl' | 'categoryCode'>) =>
  p.imageUrl || `/api/v1/part-illustrations/${encodeURIComponent(p.categoryCode)}`
