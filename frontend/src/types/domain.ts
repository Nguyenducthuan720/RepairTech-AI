export type PageRoute = 'home' | 'store' | 'part-detail' | 'cart' | 'ai' | 'pc-build' | 'repair' | 'tracking' | 'dashboard' | 'account' | 'payment-result' | 'lookup'

/** A button under an assistant answer. */
/** `task` starts a guided order or booking in the chat; `href` leaves the site, for VNPAY. */
export type ChatAction = { label: string; route: PageRoute; tab?: string; task?: 'order' | 'book'; href?: string }
export type StartedTask = { kind: 'order' | 'book' | 'choose'; prefill?: { symptoms?: string; city?: string } }
/** A question sent to the assistant from another page. A new object asks again. */
export type ChatDraft = { text: string }

export type ManagedStore = {
  providerId: string; name: string; memberRole: string; status: string
  isSeller: boolean; isServiceProvider: boolean; isTechnician: boolean
}

export type QuoteItem = { kind: 'part' | 'labor' | 'fee'; description: string; unitPrice: number; quantity: number }

export type Quotation = {
  id: string
  providerId: string
  version: number
  kind: 'preliminary' | 'official'
  status: 'draft' | 'sent' | 'accepted' | 'rejected' | 'expired' | 'superseded'
  terms: string
  warrantyTerms: string
  durationMinutes: number
  expiresAt: string
  total: number
  items: (QuoteItem & { id: string; subtotal: number })[]
}

export type BookingSlot = { technicianId: string; technicianName: string; startAt: string; endAt: string }

/** What a customer standing at the counter already has at this shop. */
export type IntakeMatch = {
  requestId: string; repairOrderId: string | null; next: 'receive' | 'convert' | 'in_shop'; status: string
  device: string; symptoms: string; serialNumber: string | null; startAt: string | null; name: string; phone: string | null; onSite: boolean; pickup: boolean
}
export type RepairGroup = 'bought_elsewhere' | 'out_of_warranty' | 'on_site_care'
export type RepairShop = { id: string; name: string; city: string; addressLine: string; hotline: string | null; pickup?: PickupOffer }
/** Where the shop fetches devices, and what each trip costs. No areas: it does not. */
export type PickupOffer = { areas: string[]; fee: number; freeFrom: number | null }
export type RepairRequestSummary = {
  origin: 'web' | 'counter'
  serviceMode: 'at_store' | 'on_site' | 'pickup'
  visitAddress: string | null
  distanceKm: number | null
  needsConsult: boolean
  serialNumber: string | null
  intakeNote: string | null
  awaitingCallback: boolean
  /** For the shop only, when it has to call the customer. */
  contact: { name: string; phone: string | null } | null
  customerId: string
  recipients: { providerId: string; providerName: string; status: string }[]
  quotations: Quotation[]
  id: string
  deviceDescription: string
  symptoms: string
  city: string
  status: string
  analysisId?: string | null
  createdAt: string
}

export type RepairOrderSummary = {
  /** Set when the customer did not come to the booked hour. */
  missedAt?: string | null
  /** When the customer was told to collect the device. */
  pickupAt?: string | null
  /** For the shop only: the customer to phone about the price; `late` after two days without an answer (BR-093). */
  callCustomer?: { name: string; phone: string | null; late: boolean } | null
  /** Set when the shop fetches the device. `missed`: nobody was there, another window is needed (BR-106). */
  trip?: { from: string; to: string; address: string | null; returnHome: boolean; fee: number; freeFrom: number | null; courier: { id: string; name: string } | null; missed: boolean } | null
  /** For the shop only, when `trip` is set. */
  customer?: { name: string; phone: string | null; device: string } | null
  customerId: string
  payment: { id: string; method: string; status: string; amount: number; takenBy?: string | null } | null
  changeRequests: {
    id: string
    reason: string
    status: string
    items: { id: string; description: string; unitPrice: number; quantity: number }[]
  }[]
  id: string
  appointmentId: string
  requestId: string
  providerId: string
  status: string
  review: Review | null
  inspectionResult: string | null
  testResult: string | null
  acceptedAt: string | null
  createdAt: string
  startAt?: string | null
  endAt?: string | null
  total: number
  items: { id: string; description: string; purchasedItemId: string | null; quantity: number; unitPrice: number; subtotal: number }[]
}

export type ClaimStep = { status: string; note: string; dueOn: string | null; at: string; by: 'shop' | 'admin' }
export type WarrantyItem = {
  id: string
  code: string
  subject: string
  sku: string | null
  productId: string | null
  shop?: { name: string; address: string }
  orderItemId: string | null
  repairOrderId: string | null
  terms: string
  startsAt: string
  endsAt: string
  active: boolean
  requests: {
    id: string
    description: string
    status: string
    resolution: string | null
    createdAt: string
    dueOn: string | null
    outcome: string | null
    steps: ClaimStep[]
  }[]
}

export type ProductCompatibility = {
  deviceModelId: string
  brand: string
  model: string
  type: string
  status: string
  requirements: string | null
  sourceRef: string | null
}

export type Product = {
  highlights?: string[]
  id: string
  sku: string
  name: string
  description: string | null
  categoryCode: string
  category: string
  imageUrl: string | null
  brand: string
  seller: string
  price: number | null
  priceAsOf?: string
  available: number
  warrantyMonths: number
  isDemo: boolean
}

export type ProductPage = {
  items: Product[]
  total: number
  page: number
  pageSize: number
  /** Set when nothing matched the typed words and the closest spelling was used. */
  correctedQuery?: string
}

export type DeviceModel = {
  id: string
  brand: string
  model: string
  type: string
  hasVerifiedParts?: boolean
}

export type Category = {
  count?: number
  imageUrl?: string | null
  id: string
  code: string
  name: string
}

export type ServiceTypeDef = {
  code: 'MAINTENANCE' | 'UPGRADE' | 'SOFTWARE_DATA' | 'PRE_PURCHASE_INSPECTION' | 'PC_BUILD' | 'REPAIR'
  name: string
  description: string
  recommendedChecklist: string[]
}

export type ServiceItem = {
  id: string
  serviceType: ServiceTypeDef['code']
  serviceName: string
  categoryCode: string | null
  categoryName: string
  laborMin: number
  laborMax: number
  inspectionFee: number
  provider: {
    id: string
    name: string
    city: string
    addressLine: string
    isDemo: boolean
  }
}

export type PcBuildTier = {
  complete: boolean
  integrated: boolean
  recommended?: boolean
  tier: 'BALANCED' | 'BUDGET_SAVER' | 'PERFORMANCE'
  psuWatts: number
  label: string
  partsTotal: number
  withinBudget: boolean
  remainingBudget: number
  sellerCount: number
  missingCategories: string[]
  items: {
    productId: string
    sku: string
    name: string
    imageUrl?: string | null
    categoryCode: string
    category: string
    brand: string
    seller: string
    unitPrice: number
    available: number
    warrantyMonths: number
    isDemo: boolean
    specs: Record<string, string>
    reason: string
  }[]
  addToCartPayload: {
    items: { productId: string; quantity: number; price: number }[]
  }
}

export type PcSwapOptions = {
  total: number
  options: (PcBuildTier['items'][number] & { psuWatts: number | null })[]
}

export type PcBuildSuggestionResponse = {
  mode: 'catalog' | 'gemini'
  minimumBudget: number | null
  recommendedIndex?: number
  purpose: string
  purposeLabel: string
  budgetVnd: number
  summary: string
  builds: PcBuildTier[]
  assemblyServices: {
    totalMin: number
    totalMax: number
    isDemo: boolean
    servicePriceId: string
    serviceName: string
    providerName: string
    city: string
    laborMin: number
    laborMax: number
  }[]
  scopeNote: string
  checklist: string[]
}

export type AiConversationMessage = {
  id: string
  sender: 'user' | 'assistant'
  content: string
  createdAt?: string
}

export type AiRecommendation = {
  serviceOptions?: {
    servicePriceId: string
    serviceName: string
    providerName: string
    city: string
    isDemo: boolean
    min: number
    max: number
    fee: number
  }[]
  id: string
  optionNo: number
  faultCode: string | null
  faultName: string | null
  priority: string | null
  categoryCode: string | null
  categoryName?: string | null
  compatibilityStatus: string
  product: { id: string; sku: string; name: string; warrantyMonths: number; imageUrl?: string | null } | null
  unitPrice: number | null
  availableStock: number | null
  laborEstimateMin: number | null
  laborEstimateMax: number | null
  fees: number | null
  compatibilitySource?: string | null
  compatibilityNote?: string | null
  totalEstimateMin: number | null
  totalEstimateMax: number | null
  priceNote: string | null
  advice: string
}

export type AiMessageResponse = {
  serviceCity?: string
  /** 'help' is a fixed answer about buying or repairs, not a diagnosis. */
  intent?: 'shopping' | 'help'
  actions?: ChatAction[]
  task?: StartedTask
  categoryCode?: string
  topic?: string
  products?: Product[]
  inspectionItems?: string[]
  referenceDevice?: 'laptop' | 'pc'
  referenceParts?: (Product & { modelMatch: boolean; estimateMin: number | null; estimateMax: number | null })[]
  conversationId: string
  deviceModelId?: string | null
  deviceModel?: string | null
  needMoreInformation: boolean
  /** The suggested checks failed: offer a new part or a repair. */
  unresolved?: boolean
  resolved?: boolean
  questions?: string[]
  summary: string
  symptoms?: string[]
  safetyWarning?: string | null
  modelVersion?: string
  latencyMs?: number
  disclaimer: string
  analysisId?: string
  recommendations?: AiRecommendation[]
  sourceReferences?: { documentId: string; documentCode: string; title: string; sourceUrl: string }[]
}

export type Review = { id: string; rating: number; comment: string | null }
