import { ConflictException } from '@nestjs/common';
import { Tx } from '../../middleware/transaction.helper';

// Orders are immutable members of a checkout once it commits. All writers lock
// them in the same order before touching payments, holds or stock.
export async function lockSubject(tx: Tx, group?: string | null, repair?: string | null) {
  if (group) {
    await tx.$queryRaw`SELECT id FROM orders WHERE checkout_group_id=${group}::uuid ORDER BY id FOR UPDATE`;
  } else if (repair) {
    await tx.$queryRaw`SELECT id FROM repair_orders WHERE id=${repair}::uuid FOR UPDATE`;
  }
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
    include: { order_items: { include: { stock_reservations: true } } },
  });
  const now = new Date();
  for (const order of pending) {
    if (!order.order_items.length || order.order_items.some(item => {
      const hold = item.stock_reservations;
      return !hold || hold.status !== 'held' || hold.expires_at <= now;
    })) return null;
  }
  return pending;
}

export async function confirmHeld(tx: Tx, orderId: string) {
  const items = await tx.order_items.findMany({
    where: { order_id: orderId }, orderBy: { product_id: 'asc' },
  });
  if (!items.length) throw new ConflictException('Đơn hàng trống');
  for (const item of items) {
    const consumed = await tx.stock_reservations.updateMany({
      where: { order_item_id: item.id, status: 'held', expires_at: { gt: new Date() } },
      data: { status: 'consumed' },
    });
    if (!consumed.count) throw new ConflictException('Giữ hàng đã hết hạn hoặc không còn hiệu lực');
  }
  await tx.orders.update({ where: { id: orderId }, data: { status: 'confirmed' } });
}
