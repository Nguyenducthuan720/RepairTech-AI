import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.module';
import { lockSubject } from '../commerce/settlement';
import { cancelPending } from '../commerce/orders.service';
import { InventoryGateway } from './inventory.gateway';

@Injectable()
export class ExpiryService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(
    private readonly db: PrismaService, private readonly gateway: InventoryGateway,
    private readonly config: ConfigService,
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
        cancelled++;
      }
      return cancelled;
    }, { timeout: 30000 });
    if (result > 0) this.gateway.inventoryChanged();
    return result;
  }
}
