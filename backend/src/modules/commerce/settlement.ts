import { ConflictException } from '@nestjs/common';
import { Tx } from '../../middleware/transaction.helper';

/** Days after delivery in which the customer may ask to return an order (BR-042). */
export const RETURN_DAYS = 7;

/** Until when each delivered order can be returned. Orders already asked back once, or never delivered, are left out. */
export async function returnWindows(tx: Tx, orderIds: string[]) {
  if (!orderIds.length) return new Map<string, Date>();
  const rows = await tx.$queryRaw<{ id: string; until: Date }[]>`
    SELECT after_values->>'id' AS id,
      min(created_at) FILTER (WHERE after_values->>'status'='delivered') + make_interval(days => ${RETURN_DAYS}::int) AS until
    FROM audit_logs WHERE entity='orders' AND after_values->>'id'=ANY(${orderIds}) GROUP BY 1
    HAVING bool_or(after_values->>'status'='delivered') AND NOT bool_or(after_values->>'status'='return_requested')`;
  return new Map(rows.map(r => [r.id, r.until]));
}

// Orders are immutable members of a checkout once it commits. All writers lock
// them in the same order before touching payments, holds or stock.
export async function lockSubject(tx: Tx, group?: string | null, repair?: string | null) {
  if (group) {
    await tx.$queryRaw`SELECT id FROM orders WHERE checkout_group_id=${group}::uuid ORDER BY id FOR UPDATE`;
  } else if (repair) {
    await tx.$queryRaw`SELECT id FROM repair_orders WHERE id=${repair}::uuid FOR UPDATE`;
  }
}

/** Records cash or COD in full. The caller has locked the order and checked that this payment may be collected. */
export async function recordCash(tx: Tx, payment: { id: string; method: string; amount: bigint }, reference?: string) {
  await tx.payment_transactions.create({
    data: {
      payment_id: payment.id, gateway: payment.method,
      provider_transaction_id: reference?.trim() || `${payment.method}-${payment.id}`,
      status: 'succeeded', amount: payment.amount,
    },
  });
  await tx.payments.update({ where: { id: payment.id }, data: { status: 'paid' } });
}

export const settled = ['paid', 'refund_pending', 'refunded'];

export const checkoutSummary = {
  shipping_address: true,
  payments: {
    where: { status: { notIn: ['expired', 'failed'] } },
    select: { id: true, method: true, status: true },
    take: 1,
  },
};

export async function settleableOrders(tx: Tx, group: string) {
  const pending = await tx.orders.findMany({
    where: { checkout_group_id: group, status: 'pending' },
    include: { order_items: true },
  });
  const now = new Date();
  for (const order of pending) {
    if (!order.order_items.length || order.order_items.some(item =>
      item.hold_status !== 'held' || item.hold_expires_at <= now)) return null;
  }
  return pending;
}

export async function confirmHeld(tx: Tx, orderId: string) {
  const items = await tx.order_items.findMany({
    where: { order_id: orderId }, orderBy: { product_id: 'asc' },
  });
  if (!items.length) throw new ConflictException('Đơn hàng trống');
  for (const item of items) {
    const consumed = await tx.order_items.updateMany({
      where: { id: item.id, hold_status: 'held', hold_expires_at: { gt: new Date() } },
      data: { hold_status: 'consumed' },
    });
    if (!consumed.count) throw new ConflictException('Giữ hàng đã hết hạn hoặc không còn hiệu lực');
  }
  await tx.orders.update({ where: { id: orderId }, data: { status: 'confirmed' } });
}
