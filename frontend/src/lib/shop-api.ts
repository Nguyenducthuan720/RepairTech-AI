import type { ChatAction, IntakeMatch, RepairGroup, RepairShop, StartedTask,
  AiMessageResponse, BookingSlot, Category, DeviceModel, PcBuildSuggestionResponse, PcSwapOptions,
  Product, ProductCompatibility, ProductPage, QuoteItem, RepairOrderSummary, RepairRequestSummary,
  ServiceItem, ServiceTypeDef, WarrantyItem, Review,
} from '@/types/domain'

export type Profile = {
  id: string; fullName: string; email: string; phone?: string | null; roles?: string[]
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
  /** The last moment to ask for a return, while that is still possible. */
  returnUntil: string | null
  address: { recipient: string; phone: string; address: string }
  items: { id: string; productId: string; review: Review | null; name: string; quantity: number; price: number; sku: string; imageUrl?: string | null; categoryCode?: string }[]
}

export const money = (amount: number | null | undefined) =>
  amount == null ? 'Cần báo giá' : amount.toLocaleString('vi-VN') + '₫'

let access = ''
let pending: Promise<boolean> | undefined

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

export async function call<T>(path: string, method = 'GET', body?: unknown, key?: string, retry = true): Promise<T> {
  const form = body instanceof FormData
  const response = await fetch('/api/v1/' + path, {
    method,
    headers: {
      'X-RepairTech': 'web',
      ...(body && !form ? { 'Content-Type': 'application/json' } : {}),
      ...(access ? { Authorization: 'Bearer ' + access } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: form ? body : body ? JSON.stringify(body) : undefined,
  })
  if (response.status === 401 && retry && !path.startsWith('auth/browser/')) {
    if (await restore()) return call<T>(path, method, body, key, false)
  }
  if (response.status === 204) return undefined as T
  const data = await response.json()
  if (!response.ok) {
    const message = response.status === 401
      ? (path.endsWith('/google') && typeof data.message === 'string' ? data.message : path.endsWith('/login') ? 'Thông tin đăng nhập chưa đúng hoặc tài khoản chưa kích hoạt.' : 'Vui lòng đăng nhập lại.')
      : response.status >= 500 && !(response.status === 503 && /^(ai|auth)\//.test(path)) ? 'Hệ thống tạm gián đoạn. Vui lòng thử lại.'
      : typeof data.message === 'string' ? data.message : Array.isArray(data.message) ? data.message.join('; ') : 'Kiểm tra lại thông tin đã nhập.'
    throw new ApiError(message, response.status)
  }
  return data
}

/** Finishes a registration with the code from the mailbox and signs in. */
export async function confirmEmail(email: string, password: string, code: string) {
  access = (await call<{ accessToken: string }>('auth/browser/confirm-email', 'POST', { email, password, code })).accessToken
}

export async function loginWithGoogle(credential: string) {
  access = (await call<{ accessToken: string }>('auth/browser/google', 'POST', { credential })).accessToken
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
  brands: () => call<{ name: string }[]>('brands'),
  deviceModels: () => call<DeviceModel[]>('device-models'),
}

export type InstallOffer = { available: false; reason: string } | {
  available: true; providerId: string; providerName: string; city: string; addressLine: string
  serviceName: string; laborFee: number; inspectionFee: number
}

/** What the customer said when the shop phoned about the price. */
export type CallAnswer = 'agreed' | 'declined' | 'unreached'
export type BookedVisit = { repairOrderId: string; code: string; startAt: string; endAt: string; shop: string; address: string; pickup?: boolean }
/** Where the shop fetches the device; `visitAt` is then the start of a two-hour window. */
export type Pickup = { area: string; address: string }
export const servicesApi = {
  shops: () => call<RepairShop[]>('providers?type=service'),
  installOffer: (productId: string, deviceModelId: string) =>
    call<InstallOffer>(`services/install-offer?productId=${productId}&deviceModelId=${deviceModelId}`),
  types: () => call<ServiceTypeDef[]>('services/types'),
  list: (params?: URLSearchParams) =>
    call<{ total: number; items: ServiceItem[] }>('services' + (params ? '?' + params.toString() : '')),
  book: (payload: {
    serviceType: ServiceTypeDef['code']
    servicePriceId?: string
    deviceModelId?: string
    deviceDescription: string
    contactPhone?: string
    notes?: string
    pickup?: Pickup
    providerId: string
    visitAt: string
  }) => call<{ id: string; status: string; checklist: string[]; visit: BookedVisit }>('services/book', 'POST', payload),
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
  swapPcPart: (payload: { productIds: string[]; categoryCode: string; q?: string }) =>
    call<PcSwapOptions>('services/pc-build/swap', 'POST', payload),
  addBuildToCart: (items: { productId: string; quantity: number; price: number }[]) =>
    call<Cart>('services/pc-build/add-to-cart', 'POST', { items }),
}

export type ConversationSummary = {
  id: string; deviceModel: string | null; deviceDescription: string | null; messageCount: number; createdAt: string
}
export type ConversationDetail = {
  id: string; deviceModelId: string | null; deviceDescription: string | null
  messages: { id: string; sender: 'user' | 'assistant'; content: string }[]
}

export type UpgradeAdvice = {
  device: { brand: string; model: string }
  summary: string
  upgradeOptions: {
    categoryCode: string; categoryName: string; compatibilityNote: string | null
    product: { id: string; name: string; unitPrice: number }
    installationLaborRange: { min: number; max: number; fee: number } | null
  }[]
  partsSubtotal: number
  estimatedPackageTotalMin: number | null
  estimatedPackageTotalMax: number | null
  recommendedMaintenanceServices: string[]
  disclaimer: string
}

type QuickOrder = { productId: string; quantity: number; paymentMethod: PaymentMethod; addressId?: string; recipient?: string; phone?: string; address?: string }
/** Live price and stock. The hash makes the server refuse the order if any of it changes before the customer confirms. */
export type OrderPreview = {
  confirmationHash: string; quantity: number; unitPrice: number; total: number; paymentMethod: PaymentMethod
  product: { id: string; name: string; seller: string; warrantyMonths: number; available: number }
  shippingAddress: { recipient: string; phone: string; address: string }
}

export const aiApi = {
  /** Works before signing in. */
  help: (content: string) => call<{ matched: boolean; topic?: string; summary?: string; actions?: ChatAction[]; products?: Product[]; task?: StartedTask }>(
    'ai/help', 'POST', { content }),
  previewOrder: (body: QuickOrder) => call<OrderPreview>('ai/workflows/preview-order', 'POST', body),
  confirmOrder: (body: QuickOrder & { confirmationHash: string }, key: string) =>
    call<{ orderId: string; amount: number; paymentUrl: string | null }>('ai/workflows/confirm-order', 'POST', body, key),
  upgradeAdvice: (body: { deviceModelId: string; goal: string; budgetVnd?: number }) => call<UpgradeAdvice>('ai/upgrade-advisor', 'POST', body),
  createConversation: (payload: { deviceModelId?: string; deviceDescription?: string }) =>
    call<{ id: string }>('ai/conversations', 'POST', payload),
  sendMessage: (conversationId: string, content: string, deviceModelId?: string, city?: string) =>
    call<AiMessageResponse>(`ai/conversations/${conversationId}/messages`, 'POST', { content, deviceModelId, city }),
  toCart: (analysisId: string, recommendationId: string) =>
    call<Cart>(`ai/analyses/${analysisId}/to-cart`, 'POST', { recommendationId }),
  bookRepair: (analysisId: string, booking: { providerId: string; visitAt: string; deviceDescription: string; notes: string; contactPhone: string; pickup?: Pickup }) =>
    call<{ id: string; visit: BookedVisit }>(`ai/analyses/${analysisId}/book-repair`, 'POST', booking),
  conversations: () => call<ConversationSummary[]>('ai/conversations'),
  conversation: (id: string) => call<ConversationDetail>(`ai/conversations/${id}`),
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

export type PaymentDetail = {
  id: string; method: string; amount: number; status: string; refundAllocated: number; refunded: number
  refunds: { id: string; reference: string; amount: number; reason: string; status: string; createdAt: string }[]
}

export type PaymentResult = {
  status: 'paid' | 'failed' | 'late' | 'invalid'
  amount?: number; checkoutId?: string | null; orderId?: string | null; repairOrderId?: string | null
}

export const paymentsApi = {
  methods: () => call<{ vnpay: boolean }>('payments/methods'),
  /** `search` is the signed query string VNPAY added to our address. */
  result: (search: string) => call<PaymentResult>('payments/vnpay/return' + search),
  initiate: (
    payload: { checkoutGroupId?: string; repairOrderId?: string; method: PaymentMethod },
    idempotencyKey?: string,
  ) => call<PaymentInitResponse>('payments', 'POST', payload, idempotencyKey),
  detail: (id: string) => call<PaymentDetail>(`payments/${id}`),
  refund: (id: string, body: { amount: number; reason: string; reference: string }) =>
    call<{ id: string; status: string }>(`payments/${id}/refunds`, 'POST', body),
}

export type Dispute = {
  id: string; orderId: string | null; repairOrderId: string | null; description: string; status: string; resolution: string | null; createdAt: string
}

export const trackingApi = {
  requestReturn: (id: string, reason: string) => call(`orders/${id}/return-request`, 'POST', { reason }),
  disputes: () => call<Dispute[]>('disputes'),
  openDispute: (body: { orderId?: string; repairOrderId?: string; description: string }) => call('disputes', 'POST', body),
  orders: () => call<Order[]>('orders'),
  cancelOrder: (id: string) => call<Order>(`orders/${id}/cancel`, 'POST'),
  repairRequests: () => call<RepairRequestSummary[]>('repair-requests'),
  repairOrders: () => call<RepairOrderSummary[]>('repair-orders'),
  warranties: () => call<WarrantyItem[]>('warranties'),
  createWarrantyRequest: (warrantyId: string, description: string) =>
    call<{ id: string; status: string }>('warranty-requests', 'POST', { warrantyId, description }),
}

type QuoteTerms = { terms: string; warrantyTerms: string; durationMinutes: number; expiresAt: string; items: QuoteItem[] }

export type IntakeResult = { requestId: string; ticket: string; waiting: number; queued: boolean; repairOrderId: string | null }

export type Handover = { condition?: string; serialNumber?: string }
export type Receipt = {
  code: string; receivedAt: string; receivedBy: string | null; technician: string; scheduledAt: string | null
  shop: { name: string; address: string; hotline: string | null }; customer: { name: string; phone: string | null }
  device: string; serialNumber: string | null; condition: string | null; symptoms: string
  collectedFrom: string | null; photos: number
}
export const repairApi = {
  findIntake: (providerId: string, query: string) => call<IntakeMatch[]>(`providers/${providerId}/intakes/find`, 'POST', { query }),
  receiveBooked: (providerId: string, orderId: string, body: Handover) => call(`providers/${providerId}/visits/${orderId}/receive`, 'POST', body),
  reportMissed: (orderId: string) => call(`appointments/${orderId}/missed`, 'POST'),
  receipt: (orderId: string) => call<Receipt>(`repair-orders/${orderId}/receipt`),
  intake: (providerId: string, body: { fullName: string; phone: string; deviceDescription: string; symptoms: string; condition?: string; serialNumber?: string; customerGroup: RepairGroup; anotherDevice?: boolean }) =>
    call<IntakeResult>(`providers/${providerId}/intakes`, 'POST', body),
  receiveSlip: (providerId: string, requestId: string, body: Handover = {}) =>
    call<{ repairOrderId: string }>(`providers/${providerId}/intakes/${requestId}/receive`, 'POST', body),
  closeSlip: (providerId: string, requestId: string) => call(`providers/${providerId}/intakes/${requestId}/close`, 'POST'),
  counterDecision: (orderId: string, action: string, reason?: string) => call(`repair-orders/${orderId}/counter-decision`, 'POST', { action, reason }),
  finishRepair: (orderId: string, testResult: string) => call(`repair-orders/${orderId}/ready-for-acceptance`, 'POST', { testResult }),
  handOver: (orderId: string) => call(`repair-orders/${orderId}/hand-over`, 'POST'),
  receiveDevice: (orderId: string, body: Handover) => call(`repair-orders/${orderId}/start-inspection`, 'POST', body),
  cancelRequest: (id: string) => call(`repair-requests/${id}/cancel`, 'POST'),
  slots: (providerId: string, date: string, durationMinutes: number) =>
    call<{ slots: BookingSlot[]; closed: boolean }>(`providers/${providerId}/slots?date=${date}&durationMinutes=${durationMinutes}`),
  book: (quotationId: string, slot: BookingSlot, key: string) => call('appointments', 'POST',
    { quotationId, technicianId: slot.technicianId, startAt: slot.startAt, endAt: slot.endAt }, key),
  bookInstall: (body: {
    productId: string; deviceModelId: string; quantity: number; seenPrice: number; technicianId: string; startAt: string; endAt: string
    recipient: string; phone: string; address: string; city: string; laborFee: number; inspectionFee: number
  }, key: string) => call<{ repairOrderId: string }>('bundles/purchase-and-install', 'POST', body, key),
  cancelAppointment: (id: string) => call(`appointments/${id}/cancel`, 'POST'),
  decideOfficial: (orderId: string, approved: boolean, quotationId?: string) =>
    call(`repair-orders/${orderId}/approve-official`, 'POST', { approved, quotationId }),
  decideChange: (id: string, approved: boolean, stopRepair = false) =>
    call(`change-requests/${id}/approve`, 'POST', { approved, stopRepair }),
  complete: (orderId: string, accepted: boolean, reason?: string) => call(`repair-orders/${orderId}/complete`, 'POST', { accepted, reason }),
  // Shop and technician side
  priceCall: (orderId: string, body: { inspectionResult: string; officialQuote?: QuoteTerms; answer: CallAnswer; pickupAt?: string; calledAt?: string; returnHome?: boolean }) =>
    call(`repair-orders/${orderId}/price-call`, 'POST', body),
  requestChange: (orderId: string, reason: string, items: Omit<QuoteItem, 'kind'>[]) =>
    call(`repair-orders/${orderId}/change-requests`, 'POST', { reason, items }),
  collectWindows: (providerId: string, date: string) => call<{ windows: { from: string; to: string }[] }>(`providers/${providerId}/collect-windows?date=${date}`),
  couriers: (providerId: string) => call<{ userId: string; fullName: string }[]>(`providers/${providerId}/couriers`),
  assignCourier: (orderId: string, userId: string) => call(`repair-orders/${orderId}/courier`, 'POST', { userId }),
  changeCollectTime: (orderId: string, collectFrom: string) => call(`repair-orders/${orderId}/collect-time`, 'POST', { collectFrom }),
  collect: (orderId: string, body: { condition: string; serialNumber?: string }, photos: Blob[]) => {
    const form = new FormData()
    form.append('condition', body.condition)
    if (body.serialNumber) form.append('serialNumber', body.serialNumber)
    photos.forEach((p, i) => form.append('photos', p, `may-${i + 1}.jpg`))
    return call(`repair-orders/${orderId}/collect`, 'POST', form)
  },
  tripMissed: (orderId: string) => call(`repair-orders/${orderId}/trip-missed`, 'POST'),
  returnMode: (orderId: string, home: boolean) => call(`repair-orders/${orderId}/return-mode`, 'POST', { home }),
  deliver: (orderId: string, payment: 'cash' | 'online') => call<{ status: string }>(`repair-orders/${orderId}/deliver`, 'POST', { payment }),
  /** Photos are private, so they are read with the access token instead of an address in the page. */
  photo: async (orderId: string, index: number) => {
    const response = await fetch(`/api/v1/repair-orders/${orderId}/photos/${index}`, { headers: { Authorization: 'Bearer ' + access } })
    if (!response.ok) throw new ApiError('Chưa tải được ảnh.', response.status)
    return response.blob()
  },
  confirmCash: (paymentId: string) => call(`payments/${paymentId}/confirm-cash`, 'POST', {}),
}

export const partImageUrl = (p: Pick<Product, 'imageUrl' | 'categoryCode'>) =>
  p.imageUrl || `/api/v1/part-illustrations/${encodeURIComponent(p.categoryCode)}`

export type Notice = { id: string; kind: string; body: string; resourceId: string | null; createdAt: string; readAt: string | null }
export type Address = { id: string; recipient: string; phone: string; addressLine: string; city: string; isDefault: boolean }
export type Membership = {
  providerId: string; memberRole: string; name: string; city: string; addressLine: string
  status: string; isSeller: boolean; isServiceProvider: boolean
}

export const accountApi = {
  forgotPassword: (email: string) => call('auth/forgot-password', 'POST', { email }),
  resetPassword: (email: string, code: string, newPassword: string) => call('auth/reset-password', 'POST', { email, code, newPassword }),
  verifyEmail: (token: string) => call('auth/verify-email', 'POST', { token }),
  resendCode: (email: string) => call('auth/resend-code', 'POST', { email }),
  updateProfile: (body: { fullName: string; phone?: string }) => call<Profile>('auth/me', 'PATCH', body),
  addresses: () => call<Address[]>('addresses'),
  saveAddress: (body: Omit<Address, 'id'>, id?: string) => call<Address>(id ? `addresses/${id}` : 'addresses', id ? 'PATCH' : 'POST', body),
  removeAddress: (id: string) => call(`addresses/${id}`, 'DELETE'),
  notifications: (limit: number) => call<{ unreadCount: number; items: Notice[] }>(`notifications?limit=${limit}`),
  readAll: () => call('notifications/read-all', 'POST'),
  stores: () => call<Membership[]>('providers/mine'),
  registerStore: (body: { name: string; city: string; addressLine: string; isSeller: boolean; isServiceProvider: boolean; returnPolicy?: string; specialties?: string[] }) =>
    call<{ id: string; status: string }>('providers', 'POST', body),
}

export type ReviewList = {
  count: number; averageRating: number | null
  items: { id: string; customerName: string; rating: number; comment: string | null; createdAt: string }[]
}
export const reviewsApi = {
  product: (id: string) => call<ReviewList>(`products/${id}/reviews`),
  shop: (id: string) => call<ReviewList>(`providers/${id}/reviews`),
  update: (kind: 'product' | 'service', id: string, body: { rating: number; comment: string }) => call(`reviews/${kind}/${id}`, 'PATCH', body),
  create: (body: { orderItemId?: string; repairOrderId?: string; rating: number; comment?: string }) => call('reviews', 'POST', body),
}

export type SellerProduct = {
  id: string; sku: string; name: string; description: string | null; imageUrl: string | null; price: number | null
  warrantyMonths: number; status: string; brand: string; categoryCode: string; category: string
  onHand: number; reserved: number; available: number; specifications: Spec[]
}
type Spec = { name: string; value: string }
type ProductInput = { name: string; description: string; price: number | null; warrantyMonths: number; specifications: Spec[] }
type PriceInput = { serviceName: string; laborMin: number; laborMax: number; inspectionFee: number }
export type OpeningHours = { start: string; end: string; days?: string }
export type StaffMember = { userId: string; fullName: string; email: string; memberRole: 'owner' | 'manager' | 'staff'; isTechnician: boolean; skills: string[] }
export type WarrantyClaim = {
  id: string; providerId: string | null; subject: string; description: string; status: string; resolution: string | null
  customerName: string; customerPhone: string | null; createdAt: string; endsAt: string
  warrantyCode: string; shopName?: string; dueOn: string | null; outcome: string | null; late: boolean
  steps: import('@/types/domain').ClaimStep[]
  startsAt: string; terms: string; serialNumber: string | null; otherClaims: number
}
export type ClaimAnswer = { status: 'accepted' | 'ready' | 'rejected' | 'resolved'; resolution: string; dueOn?: string; outcome?: string }
export type IssuedWarranties = {
  counts: { all: number; active: number; expiring: number; expired: number }; total: number; page: number; pageSize: number
  items: { id: string; code: string; subject: string; serialNumber: string | null; sku: string | null; terms: string; startsAt: string; endsAt: string
    active: boolean; customerName: string; customerPhone: string | null; shopName: string; claims: number }[]
}
export type LookupResult = { code: string; shop: { name: string; address: string } } & (
  | { type: 'warranty'; kind: 'part' | 'repair'; subject: string; terms?: string; startsAt: string; endsAt: string; active: boolean; claim: { status: string; dueOn: string | null } | null }
  | { type: 'order'; status: string; createdAt: string; items: string[] }
  | { type: 'repair'; status: string; createdAt: string; subject: string })
/** `key` is a phone number, or the serial number or IMEI of the device. */
export const lookupApi = (key: string, code?: string) =>
  call<LookupResult[]>('lookup', 'POST', isPhone(key) ? { code, phone: key } : { serial: key })
export const isPhone = (text: string) => /^\s*(0|\+84)[\d .-]{9,14}\s*$/.test(text) && text.replace(/\D/g, '').length <= 11
export const favoritesApi = {
  list: () => call<Product[]>('favorites'),
  add: (id: string) => call('favorites/' + id, 'PUT'),
  remove: (id: string) => call('favorites/' + id, 'DELETE'),
}
export const sellerApi = {
  warrantyClaims: () => call<WarrantyClaim[]>('warranty-requests'),
  answerClaim: (id: string, answer: ClaimAnswer) => call(`warranty-requests/${id}`, 'PATCH', answer),
  /** Without a shop: every shop, for administrators. */
  issuedWarranties: (providerId: string | undefined, params: URLSearchParams) =>
    call<IssuedWarranties>(`${providerId ? `providers/${providerId}` : 'admin'}/warranties?${params}`),
  setSerial: (providerId: string | undefined, warrantyId: string, serialNumber: string) =>
    call(`${providerId ? `providers/${providerId}` : 'admin'}/warranties/${warrantyId}`, 'PATCH', { serialNumber }),
  updateStore: (id: string, body: { hotline?: string; position?: { latitude: number; longitude: number }; name: string; city: string; addressLine: string; returnPolicy?: string; specialties?: string[]; openingHours?: OpeningHours; pickupAreas?: string[]; pickupFee?: number; pickupFreeFrom?: number }) =>
    call(`providers/${id}`, 'PATCH', body),
  members: (id: string) => call<StaffMember[]>(`providers/${id}/members`),
  removeMember: (id: string, userId: string) => call(`providers/${id}/members/${userId}`, 'DELETE'),
  addMember: (id: string, email: string, memberRole: 'manager' | 'staff') =>
    call<{ userId: string }>(`providers/${id}/members`, 'POST', { email, memberRole }),
  addTechnician: (id: string, userId: string, skills: string[]) => call(`providers/${id}/technicians`, 'POST', { userId, skills }),
  addPrice: (id: string, body: PriceInput & { categoryId?: string; sourceRef: string }) => call(`providers/${id}/service-prices`, 'POST', body),
  updatePrice: (id: string, priceId: string, body: PriceInput) => call(`providers/${id}/service-prices/${priceId}`, 'PATCH', body),
  products: (providerId: string) => call<SellerProduct[]>(`seller/products?providerId=${providerId}`),
  create: (body: ProductInput & { providerId: string; categoryId: string; brand: string; sku: string; status: 'pending' }) =>
    call<{ id: string }>('products', 'POST', body),
  update: (id: string, body: ProductInput) => call(`products/${id}`, 'PATCH', body),
  stock: (id: string, onHand: number) => call(`products/${id}/inventory`, 'PATCH', { onHand }),
  photo: (id: string, file: File) => {
    const body = new FormData()
    body.append('file', file)
    return call(`products/${id}/image`, 'POST', body)
  },
}
