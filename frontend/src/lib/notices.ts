import type { AdminSectionId } from '@/pages/admin/sections/OverviewSection'
import type { StaffSectionId } from '@/pages/staff/positions'
import type { Notice } from '@/lib/shop-api'
import type { Place } from '@/lib/routes'

/** Sent only to the people of a shop. */
const SHOP_ONLY = new Set([
  'order_new', 'order_cancelled', 'order_reminder', 'return_requested', 'technician_assigned', 'visit_late',
  'quote_approved', 'quote_declined', 'approval_call', 'repair_accepted', 'repair_rework', 'change_decided',
  'intake_callback', 'repair_request_cancelled', 'quotation_accepted', 'quotation_rejected', 'repair_requested',
  'warranty_requested', 'warranty_by_admin', 'warranty_waiting', 'warranty_late', 'daily_summary',
  'pickup_requested', 'trip_assigned', 'trip_cancelled', 'trip_failed', 'device_coming', 'return_ready', 'return_mode', 'cash_to_confirm',
])
const TRIPS = new Set(['pickup_requested', 'trip_assigned', 'trip_cancelled', 'trip_failed', 'device_coming', 'return_ready', 'return_mode'])
/** Sent to customers and to shops: the page where the bell was opened decides. */
const EITHER = new Set([
  'order_overdue', 'visit_missed', 'change_lapsed', 'approval_closed', 'appointment_cancelled', 'dispute_opened', 'dispute_updated',
])

type Subject = 'orders' | 'repairs' | 'trips' | 'warranties' | 'disputes' | 'access' | 'summary'

function subject(kind: string): Subject {
  if (kind === 'daily_summary') return 'summary'
  if (kind === 'access_changed' || kind === 'provider_verified') return 'access'
  if (TRIPS.has(kind)) return 'trips'
  if (/^(order|return|payment)_/.test(kind)) return 'orders'
  if (kind.startsWith('warranty_')) return 'warranties'
  if (kind.startsWith('dispute_')) return 'disputes'
  return 'repairs'
}

const STAFF: Record<Subject, StaffSectionId> = {
  orders: 'orders', repairs: 'repairs', trips: 'trips', warranties: 'warranty', disputes: 'overview', access: 'store', summary: 'overview',
}
const ADMIN: Record<Subject, AdminSectionId> = {
  orders: 'orders', repairs: 'orders', trips: 'orders', warranties: 'warranties', disputes: 'disputes', access: 'overview', summary: 'overview',
}

/** Where a notice leads. A section that a position lacks falls back to the first one it has (`StaffPortal`). */
export function noticePlace({ kind, resourceId }: Notice, atWork: boolean): Place {
  const about = subject(kind)
  if (SHOP_ONLY.has(kind) || (atWork && EITHER.has(kind))) return { route: 'dashboard', tab: STAFF[about] }
  if (about === 'access') return { route: 'account', tab: 'cua-hang' }
  if (about === 'warranties') return { route: 'tracking', tab: 'warranties' }
  if (about === 'repairs') return { route: 'tracking', tab: 'repairs', orderId: resourceId ?? undefined }
  // A payment notice names the payment and a dispute notice the dispute, not the order.
  return { route: 'tracking', tab: 'orders', orderId: kind.startsWith('order_') ? resourceId ?? undefined : undefined }
}

export const adminNoticeSection = (kind: string) => ADMIN[subject(kind)]
