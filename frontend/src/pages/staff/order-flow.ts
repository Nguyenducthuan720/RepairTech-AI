export type SellerOrder = {
  id: string; providerId: string; repairOrderId: string | null; status: string; createdAt: string; returnNote: string | null
  total: number; shippingFee: number; discount: number
  address: { recipient: string; phone: string; address: string }
  payment: { id: string; method: string; status: string } | null
  items: { id: string; sku: string; name: string; price: number; quantity: number; warrantyMonths: number }[]
}

export type OrderFilter = 'todo' | 'shipping' | 'returns' | 'all'
const GROUPS: Record<Exclude<OrderFilter, 'all'>, string[]> = {
  todo: ['pending', 'confirmed', 'processing', 'delivery_failed'], shipping: ['shipping', 'delivered'], returns: ['return_requested', 'returned'],
}
/** The next status of an order and the button that moves it there. */
export const NEXT_STEP: Record<string, [string, string]> = {
  pending: ['confirmed', 'Xác nhận đơn'], confirmed: ['processing', 'Bắt đầu đóng gói'], processing: ['shipping', 'Giao cho vận chuyển'],
  shipping: ['delivered', 'Đã giao tới khách'], delivery_failed: ['shipping', 'Giao lại'],
}
const HANDED_OVER = ['delivered', 'completed', 'return_requested', 'returned']

export const cashDueOf = (o: SellerOrder) => o.payment?.method === 'cod' && o.payment.status === 'unpaid' && HANDED_OVER.includes(o.status)
// A finished order still needs work while its cash is not recorded.
export const inGroup = (o: SellerOrder, f: Exclude<OrderFilter, 'all'>) => GROUPS[f].includes(o.status) || f === 'todo' && o.status === 'completed' && cashDueOf(o)
