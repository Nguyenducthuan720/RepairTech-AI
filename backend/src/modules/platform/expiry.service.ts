import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.module';
import { lockSubject } from '../commerce/settlement';
import { cancelPending } from '../commerce/orders.service';
import { issueOrderWarranties, RETURN_DAYS } from '../commerce/seller-orders.service';
import { NotificationsService } from '../notifications/notifications.module';
import { InventoryGateway } from './inventory.gateway';

@Injectable()
export class ExpiryService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(
    private readonly db: PrismaService, private readonly gateway: InventoryGateway,
    private readonly config: ConfigService, private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (!this.config.get('REDIS_URL') && this.config.get('NODE_ENV') !== 'test') {
      this.timer = setInterval(() => {
        this.run().catch(() => Logger.error('Reservation expiry failed', 'ExpiryService'));
      }, 60000);
    }
  }

  onModuleDestroy() { clearInterval(this.timer); }

  async run() {
    const result = await this.db.$transaction(async tx => {
      const pending = await tx.$queryRaw<{ id: string; group_id: string }[]>`
        SELECT o.id, o.checkout_group_id AS group_id FROM orders o
        WHERE o.status='pending'
          AND (o.repair_order_id IS NULL OR EXISTS (
            SELECT FROM repair_orders ro JOIN appointments a ON a.id=ro.appointment_id
            WHERE ro.id=o.repair_order_id AND a.status='scheduled'))
          AND NOT EXISTS (SELECT FROM payments p WHERE p.checkout_group_id=o.checkout_group_id
            AND p.status IN ('paid','refund_pending','refunded'))
          AND EXISTS (SELECT FROM order_items i JOIN stock_reservations r ON r.order_item_id=i.id
            WHERE i.order_id=o.id AND r.status IN ('held','expired') AND r.expires_at<=now())
        ORDER BY o.checkout_group_id, o.id`;
      let cancelled = 0;
      for (const order of pending) {
        await lockSubject(tx, order.group_id);
        const current = await tx.orders.findUnique({ where: { id: order.id } });
        if (current?.status !== 'pending') continue;
        await cancelPending(tx, order.id, order.group_id);
        await this.notifications.notify(current.customer_id, 'order_status',
          `Đơn hàng ${order.id.slice(0, 8)} đã tự hủy vì quá hạn giữ hàng 24 giờ. Bạn có thể đặt lại.`, order.id, tx);
        cancelled++;
      }
      return cancelled;
    }, { timeout: 30000 });
    if (result > 0) this.gateway.inventoryChanged();
    await this.completeDelivered();
    return result;
  }

  // The customer neither confirmed nor returned the goods in time, and the money is in (BR-042).
  async completeDelivered(days = RETURN_DAYS) {
    await this.db.$transaction(async tx => {
      const due = await tx.$queryRaw<{ id: string; group_id: string }[]>`
        SELECT o.id, o.checkout_group_id AS group_id FROM orders o
        WHERE o.status='delivered'
          AND EXISTS (SELECT FROM payments p WHERE p.checkout_group_id=o.checkout_group_id AND p.status='paid')
          AND (SELECT max(l.created_at) FROM audit_logs l WHERE l.entity='orders' AND l.after_values->>'id'=o.id::text
            AND l.after_values->>'status'='delivered' AND l.before_values->>'status' IS DISTINCT FROM 'delivered')
            <= now() - make_interval(days => ${days}::int)
        ORDER BY o.checkout_group_id, o.id`;
      for (const { id, group_id } of due) {
        await lockSubject(tx, group_id);
        const order = await tx.orders.findUniqueOrThrow({ where: { id } });
        if (order.status !== 'delivered') continue;
        await tx.orders.update({ where: { id }, data: { status: 'completed' } });
        await issueOrderWarranties(tx, id, order.customer_id);
        await this.notifications.notify(order.customer_id, 'order_completed',
          `Đơn hàng ${id.slice(0, 8)} tự hoàn tất sau ${RETURN_DAYS} ngày kể từ khi giao. Phiếu bảo hành đã được cấp (nếu có).`, id, tx);
      }
    }, { timeout: 30000 });
  }
}
