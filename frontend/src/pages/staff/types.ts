import type { OpeningHours } from '@/lib/shop-api'

export type StoreStats = {
  providerId: string
  /** Revenue is null for staff, who do not see what the shop earns. */
  orders: { total: number; byStatus?: Record<string, number>; completedRevenueVnd: number | null }
  repairs: { total: number; byStatus?: Record<string, number>; completedRevenueVnd: number | null }
  serviceRating: { count: number; average: number | null }
  pendingWarrantyClaims: number
  lowStockAlerts: { id: string; name: string; sku: string; available: number }[]
}

export type ProviderDetail = {
  isSeller: boolean
  isServiceProvider: boolean
  returnPolicy: string | null
  specialties: string[]
  openingHours: Partial<OpeningHours>
  id: string
  name: string
  city: string
  addressLine: string
  hotline: string | null
  position: { latitude: number; longitude: number } | null
  technicians: { id: string; fullName: string; skills: string[] }[]
  servicePrices: {
    id: string
    categoryCode: string | null
    categoryName: string | null
    serviceName: string
    laborMin: number | null
    laborMax: number | null
    inspectionFee: number | null
  }[]
}

/** One visit assigned to the signed-in technician. */
export type Job = {
  id: string
  startAt: string
  endAt: string
  providerName: string
  status: string
  repairOrderId?: string
  repairStatus?: string
  device: string | null
  symptoms: string | null
  visitAddress: string | null
  serialNumber: string | null
  intakeNote: string | null
  customer: { name: string; phone: string | null } | null
  work: { description: string; quantity: number }[]
  inspectionResult: string | null
  testResult: string | null
  reworkNote: string | null
}
export type Schedule = { scheduled: number; inProgress: number; appointments: Job[]; history: Job[] }
