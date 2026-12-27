import { call } from '@/lib/shop-api'

export type AdminStats = {
  users: number
  providers: { verified: number; pending: number }
  products: { published: number; pending: number }
  knowledgeDocuments: { approved: number; draft: number }
  orders: number
  repairOrders: number
  openDisputes: number
}

export type TrendTotals = { orders: number; repairs: number; analyses: number; revenue: number }
export type AdminTrends = {
  days: number
  daily: { date: string; orders: number; repairs: number; analyses: number; partsRevenue: number; repairRevenue: number }[]
  totals: TrendTotals
  previous: TrendTotals
  statuses: { orders: { status: string; count: number }[]; repairs: { status: string; count: number }[] }
  topFaults: { name: string; count: number }[]
}
export type TrendRange = 7 | 30 | 90

export type AdminRefund = {
  id: string; paymentId: string; reference: string; amount: number; reason: string; status: 'pending' | 'succeeded' | 'failed'
  createdAt: string; method: string; paid: number; refunded: number; orderIds: string[]; repairOrderId: string | null; shops: string[]
}

export type AiAdminMetrics = {
  conversations: number
  analyses: number
  recommendations: {
    total: number
    verifiedCompatible: number
    verifiedRate: number | null
  }
  repairConversion: {
    repairRequestsFromAi: number
    rate: number | null
  }
  feedback: {
    total: number
    helpful: number
    helpfulRate: number | null
  }
  latencyMs: {
    p50: number | null
    p95: number | null
  }
}

export type AdminProvider = {
  id: string
  name: string
  city: string
  addressLine: string
  status: 'pending' | 'verified' | 'rejected' | 'suspended' | string
  isDemo: boolean
  verifiedAt: string | null
  isSeller: boolean
  isServiceProvider: boolean
  createdAt: string
}

export type AdminServicePrice = {
  id: string
  providerId: string
  providerName: string
  city: string
  categoryCode: string | null
  categoryName: string | null
  serviceName: string
  laborMin: number | null
  laborMax: number | null
  inspectionFee: number | null
  approved: boolean
  sourceRef: string
}

export type AdminUser = {
  id: string
  email: string
  fullName: string
  phone: string | null
  status: 'active' | 'locked' | 'archived' | string
  roles: string[]
  shops: { providerId: string; name: string; position: 'owner' | 'manager' | 'staff' | 'technician' }[]
  createdAt: string
}

export type AdminPendingProduct = {
  id: string
  sku: string
  name: string
  status: 'pending' | 'draft' | string
  price: number | null
  imageUrl: string | null
  isDemo: boolean
  warrantyMonths: number
  brand: string
  category: string
  seller: string
  sellerStatus: string
}

export type AdminOrder = {
  id: string
  status: string
  total: number | null
  shippingFee: number | null
  customerName: string
  customerEmail: string
  sellerName: string
  sellerCity: string
  itemCount: number
  payment: { id: string; method: string; status: string } | null
  createdAt: string
}

export type AdminRepairOrder = {
  id: string
  status: string
  customerName: string
  customerEmail: string
  providerName: string
  city: string
  deviceDescription: string
  technicianName: string | null
  finalTotal: number | null
  createdAt: string
}

export type AdminCompatibilityRow = {
  productId: string
  deviceModelId: string
  status: 'verified' | 'unknown' | 'incompatible' | string
  sourceRef: string | null
  requirements: Record<string, unknown> | null
  reviewedAt: string | null
  deviceType: string
  deviceBrand: string
  deviceModel: string
  productSku: string
  productName: string
  categoryCode: string
}

export type AdminFault = {
  id: string
  code: string
  name: string
  category: string
  partCategories: {
    categoryId: string
    code: string
    name: string
    sourceRef: string
  }[]
}

export type AdminFaultCategory = {
  id: string
  name: string
}

export type AdminKnowledgeDoc = {
  id: string
  code: string
  title: string
  version: string
  sourceUrl: string
  metadata: Record<string, unknown> | null
  isDemo: boolean
  status: 'draft' | 'approved' | 'archived' | string
  reviewedAt: string | null
  chunkCount: number
}

export type AdminKnowledgeDetail = {
  id: string
  code: string
  title: string
  version: string
  source_url: string
  status: string
  knowledge_chunks: {
    chunk_no: number
    content: string
    embedding_model: string | null
  }[]
}

export type AdminDispute = {
  id: string
  customerName?: string
  customerEmail?: string
  customerId: string
  orderId: string | null
  repairOrderId: string | null
  description: string
  status: 'open' | 'investigating' | 'resolved' | 'closed' | string
  resolution: string | null
  createdAt: string
}

export type BrandRef = { id: string; name: string }
export type DeviceTypeRef = { id: string; code: string; name: string }

export const adminApi = {
  stats: () => call<AdminStats>('admin/stats'),
  trends: (days: TrendRange) => call<AdminTrends>('admin/trends?days=' + days),
  refunds: () => call<AdminRefund[]>('admin/refunds'),
  resolveRefund: (id: string, status: 'succeeded' | 'failed') =>
    call<{ id: string; status: string }>(`payments/refunds/${id}/resolve`, 'POST', { status }),
  aiMetrics: () => call<AiAdminMetrics>('ai/admin/metrics'),

  providers: (status?: string) =>
    call<AdminProvider[]>('admin/providers' + (status ? '?status=' + encodeURIComponent(status) : '')),
  moderateProvider: (id: string, action: 'verify' | 'reject' | 'suspend') =>
    call<{ id: string; status: string }>(`admin/providers/${id}/${action}`, 'POST'),
  servicePrices: (providerId?: string) =>
    call<AdminServicePrice[]>('admin/service-prices' + (providerId ? '?providerId=' + encodeURIComponent(providerId) : '')),

  users: (q = '') => call<AdminUser[]>('admin/users' + (q ? '?q=' + encodeURIComponent(q) : '')),
  setAdmin: (id: string, enabled: boolean) => call(`admin/users/${id}/admin`, 'PUT', { enabled }),
  assignShop: (id: string, providerId: string, position: 'manager' | 'technician') =>
    call(`admin/users/${id}/shops`, 'POST', { providerId, position }),
  removeFromShop: (id: string, providerId: string) => call(`admin/users/${id}/shops/${providerId}`, 'DELETE'),
  updateUserStatus: (id: string, status: 'active' | 'locked' | 'archived') =>
    call<{ id: string; status: string }>(`admin/users/${id}/status`, 'PATCH', { status }),

  pendingProducts: (page = 1, q = '') =>
    call<AdminPendingProduct[]>(`admin/products/pending?page=${page}&q=${encodeURIComponent(q)}`),
  moderateProduct: (id: string, action: 'approve' | 'reject') =>
    call<{ id: string; status: string }>(`admin/products/${id}/${action}`, 'POST'),

  orders: (status?: string, limit = 80) =>
    call<AdminOrder[]>(`admin/orders?limit=${limit}${status ? '&status=' + encodeURIComponent(status) : ''}`),
  repairOrders: (status?: string, limit = 80) =>
    call<AdminRepairOrder[]>(`admin/repair-orders?limit=${limit}${status ? '&status=' + encodeURIComponent(status) : ''}`),

  compatibility: (page = 1, q = '', status?: string) =>
    call<{ total: number; page: number; items: AdminCompatibilityRow[] }>(
      `admin/compatibility?page=${page}&q=${encodeURIComponent(q)}${status ? '&status=' + encodeURIComponent(status) : ''}`,
    ),
  upsertCompatibility: (payload: {
    productId: string
    deviceModelId: string
    status: 'verified' | 'unknown' | 'incompatible'
    sourceRef?: string
    requirements?: Record<string, unknown>
  }) => call('admin/compatibility', 'POST', payload),

  brands: () => call<BrandRef[]>('brands'),
  deviceTypes: () => call<DeviceTypeRef[]>('device-types'),
  createBrand: (name: string) => call<BrandRef>('admin/brands', 'POST', { name }),
  createDeviceModel: (payload: {
    deviceTypeId: string
    brandId: string
    model: string
    sourceRef: string
  }) => call('admin/device-models', 'POST', payload),

  faults: () => call<AdminFault[]>('admin/faults'),
  faultCategories: () => call<AdminFaultCategory[]>('admin/fault-categories'),
  createFaultCategory: (name: string) => call<AdminFaultCategory>('admin/fault-categories', 'POST', { name }),
  createFault: (payload: { faultCategoryId: string; code: string; name: string }) =>
    call('admin/faults', 'POST', payload),
  createFaultPartMapping: (payload: { faultId: string; categoryId: string; sourceRef: string }) =>
    call('admin/fault-part-mappings', 'POST', payload),
  removeFaultPartMapping: (faultId: string, categoryId: string) =>
    call(`admin/fault-part-mappings/${faultId}/${categoryId}`, 'DELETE'),

  knowledgeDocuments: (status?: string, page = 1) =>
    call<AdminKnowledgeDoc[]>(
      `admin/knowledge-documents?page=${page}${status ? '&status=' + encodeURIComponent(status) : ''}`,
    ),
  knowledgeDetail: (id: string) => call<AdminKnowledgeDetail>(`admin/knowledge-documents/${id}`),
  createKnowledgeDocument: (payload: {
    code: string
    title: string
    version: string
    sourceUrl: string
    chunks: string[]
  }) => call('admin/knowledge-documents', 'POST', payload),
  moderateKnowledge: (id: string, action: 'approve' | 'archive') =>
    call<{ id: string; status: string; searchable?: boolean }>(`admin/knowledge-documents/${id}/${action}`, 'POST'),

  disputes: () => call<AdminDispute[]>('disputes'),
  resolveDispute: (id: string, status: 'investigating' | 'resolved' | 'closed', resolution: string) =>
    call<{ id: string; status: string }>(`disputes/${id}`, 'PATCH', { status, resolution }),
}
