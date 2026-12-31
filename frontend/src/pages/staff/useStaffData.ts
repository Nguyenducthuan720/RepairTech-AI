import { useEffect, useState } from 'react'
import { ApiError, call, trackingApi } from '@/lib/shop-api'
import { canManage } from '@/lib/shop-access'
import type { ManagedStore, RepairOrderSummary, RepairRequestSummary } from '@/types/domain'
import { inGroup, type SellerOrder } from '@/pages/staff/order-flow'
import { tripsWaiting } from '@/pages/staff/sections/TripsSection'
import type { ProviderDetail, Schedule, StoreStats } from '@/pages/staff/types'

export type StoreData = {
  stats: StoreStats
  detail: ProviderDetail
  orders: SellerOrder[]
  requests: RepairRequestSummary[]
  repairs: RepairOrderSummary[]
}

const message = (e: unknown) => e instanceof ApiError ? e.message : 'Không tải được dữ liệu. Hãy bấm Làm mới.'

/** Loads one shop's work. The lists cover every shop of this account, so they are narrowed to the chosen one. */
export function useStoreData(store: ManagedStore | undefined, refreshKey: number) {
  const [loaded, setLoaded] = useState<StoreData>()
  const [error, setError] = useState('')
  const id = store?.providerId
  useEffect(() => {
    if (!store) return
    let active = true
    setError('')
    Promise.all([
      call<StoreStats>(`providers/${store.providerId}/dashboard`),
      call<ProviderDetail>(`providers/${store.providerId}`),
      store.isSeller ? call<SellerOrder[]>('seller/orders') : [],
      store.isServiceProvider ? trackingApi.repairRequests() : [],
      store.isServiceProvider ? trackingApi.repairOrders() : [],
    ]).then(([stats, detail, orders, requests, repairs]) => {
      if (active) setLoaded({
        stats, detail,
        orders: orders.filter(o => o.providerId === id),
        requests: requests.filter(r => r.recipients.some(p => p.providerId === id)),
        repairs: repairs.filter(r => r.providerId === id),
      })
    }).catch(e => { if (active) setError(message(e)) })
    return () => { active = false }
  }, [id, refreshKey])
  return { data: loaded?.stats.providerId === id ? loaded : undefined, error }
}

export function useSchedule(enabled: boolean, refreshKey: number) {
  const [data, setData] = useState<Schedule>()
  const [error, setError] = useState('')
  useEffect(() => {
    if (!enabled) return
    let active = true
    setError('')
    call<Schedule>('technician/dashboard')
      .then(next => { if (active) setData(next) })
      .catch(e => { if (active) setError(message(e)) })
    return () => { active = false }
  }, [enabled, refreshKey])
  return { data, error }
}

/** What waits for the shop, used by both the menu counts and the overview. */
export function waitingWork({ stats, orders, requests, repairs }: StoreData, store: ManagedStore) {
  const slips = requests.filter(r => r.awaitingCallback && r.status === 'requested').length
  return {
    orders: orders.filter(o => inGroup(o, 'todo') || o.status === 'return_requested').length,
    // Only a manager records cash, so only a manager is reminded of it and of devices to hand back.
    repairs: slips + repairs.filter(r => r.callCustomer).length + (canManage(store) ? repairs.filter(r => repairCashDue(r) || r.status === 'awaiting_acceptance' && !r.trip?.returnHome).length : 0),
    trips: tripsWaiting(repairs),
    warranty: stats.pendingWarrantyClaims,
    lowStock: stats.lowStockAlerts.length,
  }
}

export const repairCashDue = (r: RepairOrderSummary) =>
  r.status === 'awaiting_settlement' && r.payment?.method === 'cash' && r.payment.status === 'unpaid'
