import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.module';
import { lockSubject } from '../commerce/settlement';
import { cancelPending } from '../commerce/orders.service';
import { issueOrderWarranties, RETURN_DAYS } from '../commerce/seller-orders.service';
import { NotificationsService } from '../notifications/notifications.module';
import { nextOpening, openMinutesBetween, shopHours, vietnamTime } from '../repair/booking-window';
import { InventoryGateway } from './inventory.gateway';

// Opening minutes an order may wait before the shop is reminded, then before others are told (BR-063).
const REMIND_AFTER = 30;
const OVERDUE_AFTER = 120;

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
          `Đơn hàng ${order.id.slice(0, 8)} đã tự hủy vì cửa hàng chưa xác nhận trong thời gian giữ hàng. Bạn có thể đặt lại.`, order.id, tx);
        cancelled++;
      }
      return cancelled;
    }, { timeout: 30000 });
    if (result > 0) this.gateway.inventoryChanged();
    await this.completeDelivered();
    await this.remindShops();
    await this.remindWarranties();
    return result;
  }

  // One notice when a shop missed an order alone cannot wake anyone at midnight, so repeat it while the shop is open.
  async remindShops(now = new Date()) {
    await this.db.$transaction(async tx => {
      const waiting = await tx.$queryRaw<{
        id: string; customer_id: string; provider_id: string; created_at: Date; shop: string;
        opening_hours: unknown; expires_at: Date; reminded: boolean;
      }[]>`
        SELECT o.id, o.customer_id, o.provider_id, o.created_at, p.name AS shop, sp.opening_hours,
          min(r.expires_at) AS expires_at,
          EXISTS (SELECT FROM notifications n WHERE n.resource_id=o.id AND n.kind='order_reminder') AS reminded
        FROM orders o JOIN providers p ON p.id=o.provider_id
        LEFT JOIN service_profiles sp ON sp.provider_id=p.id
        JOIN order_items i ON i.order_id=o.id
        JOIN stock_reservations r ON r.order_item_id=i.id AND r.status='held' AND r.expires_at>${now}
        WHERE o.status='pending'
          AND EXISTS (SELECT FROM payments pay WHERE pay.checkout_group_id=o.checkout_group_id
            AND pay.method='cod' AND pay.status='unpaid')
          AND NOT EXISTS (SELECT FROM notifications n WHERE n.resource_id=o.id AND n.kind='order_overdue')
        GROUP BY o.id, p.id, sp.provider_id`;
      for (const order of waiting) {
        const hours = shopHours(order.opening_hours);
        if (nextOpening(now, hours) > now) continue;
        const waited = openMinutesBetween(order.created_at, now, hours);
        const arrivedClosed = nextOpening(order.created_at, hours) > order.created_at;
        const code = '#' + order.id.slice(0, 8).toUpperCase();
        const until = vietnamTime(order.expires_at);
        if (waited >= OVERDUE_AFTER) {
          await this.notifications.notifyShop(order.provider_id, 'order_overdue',
            `Đơn ${code} đã chờ hơn 2 giờ làm việc. Hãy xác nhận trước ${until}, nếu không đơn sẽ tự hủy.`, order.id, tx);
          await this.notifications.notifyAdmins('order_overdue',
            `${order.shop} chưa xác nhận đơn ${code} sau hơn 2 giờ làm việc. Hãy liên hệ cửa hàng trước ${until}.`, order.id, tx);
          await this.notifications.notify(order.customer_id, 'order_overdue',
            `${order.shop} chưa xác nhận đơn ${code}. Chúng tôi đã nhắc cửa hàng. Hàng vẫn giữ cho bạn đến ${until}, bạn có thể chờ hoặc hủy đơn.`, order.id, tx);
        } else if (!order.reminded && (arrivedClosed || waited >= REMIND_AFTER)) {
          await this.notifications.notifyShop(order.provider_id, 'order_reminder',
            arrivedClosed ? `Đơn ${code} đặt lúc ${vietnamTime(order.created_at)}, ngoài giờ mở cửa, đang chờ bạn xác nhận.`
              : `Đơn ${code} vẫn chờ bạn xác nhận. Hạn xác nhận ${until}.`, order.id, tx);
        }
      }
    }, { timeout: 30000 });
  }

  /** Tells a customer before cover ends, and chases claims a shop has left waiting. Each once (BR-070). */
  async remindWarranties() {
    await this.db.$transaction(async tx => {
      const ending = await tx.$queryRaw<{ id: string; customer_id: string; subject: string; ends_at: Date }[]>`
        SELECT w.id, w.customer_id, w.ends_at, coalesce(i.product_name, q.device_description) AS subject
        FROM warranties w LEFT JOIN order_items i ON i.id=w.order_item_id
        LEFT JOIN repair_orders s ON s.id=w.repair_order_id LEFT JOIN repair_requests q ON q.id=s.request_id
        WHERE w.ends_at > now() AND w.ends_at <= now() + interval '14 days' AND w.ends_at - w.starts_at > interval '20 days'
          AND NOT EXISTS (SELECT FROM notifications n WHERE n.resource_id=w.id AND n.kind='warranty_expiring')`;
      for (const w of ending) {
        await this.notifications.notify(w.customer_id, 'warranty_expiring',
          `Bảo hành ${w.subject} (BH-${w.id.slice(0, 8).toUpperCase()}) hết hạn lúc ${vietnamTime(w.ends_at)}. Nếu máy có lỗi, hãy gửi yêu cầu trước ngày này.`, w.id, tx);
      }
      const stuck = await tx.$queryRaw<{ id: string; warranty_id: string; provider_id: string; shop: string; kind: string }[]>`
        SELECT r.id, r.warranty_id, p.id AS provider_id, p.name AS shop, k.kind
        FROM warranty_requests r JOIN warranties w ON w.id=r.warranty_id
        LEFT JOIN order_items i ON i.id=w.order_item_id LEFT JOIN repair_orders s ON s.id=w.repair_order_id
        JOIN providers p ON p.id=coalesce(i.provider_id, s.provider_id)
        CROSS JOIN LATERAL (SELECT CASE r.status WHEN 'pending' THEN 'warranty_waiting' ELSE 'warranty_late' END AS kind) k
        WHERE ((r.status='pending' AND r.created_at < now() - interval '2 days')
            OR (r.status='accepted' AND r.due_on < (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date))
          AND NOT EXISTS (SELECT FROM notifications n WHERE n.resource_id=r.id AND n.kind=k.kind
            AND (r.due_on IS NULL OR n.created_at >= r.due_on))`;
      for (const claim of stuck) {
        const name = 'BH-' + claim.warranty_id.slice(0, 8).toUpperCase();
        const why = claim.kind === 'warranty_waiting' ? 'đã chờ tiếp nhận hơn 2 ngày' : 'đã quá ngày hẹn trả';
        await this.notifications.notifyShop(claim.provider_id, claim.kind, `Yêu cầu bảo hành ${name} ${why}. Hãy cập nhật cho khách.`, claim.id, tx);
        await this.notifications.notifyAdmins(claim.kind, `${claim.shop}: yêu cầu bảo hành ${name} ${why}.`, claim.id, tx);
      }
    }, { timeout: 30000 });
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
