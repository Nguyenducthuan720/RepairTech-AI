import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { SHOP_ADDRESS } from '../../middleware/shop-address';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.module';
import { lockSubject } from '../commerce/settlement';
import { cancelPending } from '../commerce/orders.service';
import { completeDelivery } from '../commerce/seller-orders.service';
import { NotificationsService } from '../notifications/notifications.module';
import { closingAfter, nextOpening, openMinutesBetween, shopHours, vietnamTime } from '../repair/booking-window';
import { ANSWER_DAYS, declineRepair, dueAnswers } from '../repair/answers';
import { LATE_MINUTES, markMissed } from '../repair/visit';
import { money, windowText, WINDOW_MINUTES } from '../repair/trips';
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
            SELECT FROM repair_orders ro WHERE ro.id=o.repair_order_id AND ro.visit_status='scheduled'))
          AND NOT EXISTS (SELECT FROM payments p WHERE p.checkout_group_id=o.checkout_group_id
            AND p.status IN ('paid','refund_pending','refunded'))
          AND EXISTS (SELECT FROM order_items i
            WHERE i.order_id=o.id AND i.hold_status IN ('held','expired') AND i.hold_expires_at<=now())
        ORDER BY o.checkout_group_id, o.id`;
      let cancelled = 0;
      for (const order of pending) {
        await lockSubject(tx, order.group_id);
        const current = await tx.orders.findUnique({ where: { id: order.id } });
        if (current?.status !== 'pending') continue;
        await cancelPending(tx, order.id, order.group_id);
        await this.notifications.notify(current.customer_id, 'order_status',
          `Đơn hàng #${order.id.slice(0, 8).toUpperCase()} đã tự hủy vì cửa hàng chưa xác nhận trong thời gian giữ hàng. Bạn có thể đặt lại.`, order.id, tx);
        cancelled++;
      }
      return cancelled;
    }, { timeout: 30000 });
    if (result > 0) this.gateway.inventoryChanged();
    await this.completeDelivered();
    await this.remindShops();
    await this.remindWarranties();
    await this.followVisits();
    await this.followAnswers();
    return result;
  }

  // One notice when a shop missed an order alone cannot wake anyone at midnight, so repeat it while the shop is open.
  async remindShops(now = new Date()) {
    await this.db.$transaction(async tx => {
      const waiting = await tx.$queryRaw<{
        id: string; customer_id: string; provider_id: string; created_at: Date; shop: string;
        opening_hours: unknown; expires_at: Date; reminded: boolean;
      }[]>`
        SELECT o.id, o.customer_id, o.provider_id, o.created_at, p.name AS shop, p.opening_hours,
          min(i.hold_expires_at) AS expires_at,
          EXISTS (SELECT FROM notifications n WHERE n.resource_id=o.id AND n.kind='order_reminder') AS reminded
        FROM orders o JOIN providers p ON p.id=o.provider_id
        JOIN order_items i ON i.order_id=o.id AND i.hold_status='held' AND i.hold_expires_at>${now}
        WHERE o.status='pending'
          AND EXISTS (SELECT FROM payments pay WHERE pay.checkout_group_id=o.checkout_group_id
            AND pay.method='cod' AND pay.status='unpaid')
          AND NOT EXISTS (SELECT FROM notifications n WHERE n.resource_id=o.id AND n.kind='order_overdue')
        GROUP BY o.id, p.id`;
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

  /** Reminds customers of a booked visit, tells the shop when nobody came, and frees the slot after closing time (BR-088). */
  async followVisits(now = new Date()) {
    const visits = await this.db.$queryRaw<{
      id: string; provider_id: string; technician_user_id: string; start_at: Date; device: string; shop: string; place: string
      opening_hours: unknown; on_site: boolean; pickup: boolean; bundle: boolean; reminded: boolean; late: boolean;
    }[]>`
      SELECT v.*, p.name AS shop, ${SHOP_ADDRESS} AS place, p.opening_hours FROM (
        SELECT o.id, o.provider_id, o.technician_user_id, coalesce(o.collect_from, o.start_at) AS start_at, r.device_description AS device,
          r.service_mode='on_site' AS on_site, o.collect_from IS NOT NULL AS pickup,
          EXISTS (SELECT FROM orders b WHERE b.repair_order_id=o.id) AS bundle,
          EXISTS (SELECT FROM notifications n WHERE n.resource_id=o.id AND n.kind IN ('visit_reminder','pickup_reminder')
            AND (o.collect_from IS NULL OR n.created_at > o.collect_from-interval '25 hours')) AS reminded,
          EXISTS (SELECT FROM notifications n WHERE n.resource_id=o.id AND n.kind='visit_late' AND (o.collect_from IS NULL OR n.created_at > o.collect_from)) AS late,
          -- A day ahead. A visit booked for the next hours is still remembered, or gets two hours' notice.
          coalesce(o.collect_from, o.start_at) - CASE WHEN o.start_at-o.created_at > interval '26 hours' THEN interval '24 hours'
            WHEN o.start_at-o.created_at > interval '4 hours' THEN interval '2 hours' END AS remind_at
        FROM repair_orders o JOIN repair_requests r ON r.id=o.request_id WHERE o.visit_status='scheduled') v
      JOIN providers p ON p.id=v.provider_id
      WHERE (v.start_at > ${now} AND v.remind_at <= ${now} AND NOT v.reminded)
        OR (v.start_at <= ${now}::timestamptz - make_interval(mins => ${LATE_MINUTES}::int + CASE WHEN v.pickup THEN ${WINDOW_MINUTES}::int ELSE 0 END)
          AND (NOT v.late OR NOT (v.on_site OR v.bundle OR v.pickup)))
      ORDER BY v.start_at DESC LIMIT 200`;
    for (const visit of visits) {
      await this.db.$transaction(async tx => {
        await lockSubject(tx, null, visit.id);
        const { visit_status, customer_id } = await tx.repair_orders.findUniqueOrThrow({ where: { id: visit.id } });
        if (visit_status !== 'scheduled') return;
        const at = vietnamTime(visit.start_at);
        const name = '#' + visit.id.slice(0, 8).toUpperCase();
        if (visit.pickup) {
          if (visit.start_at > now) await this.notifications.notify(customer_id, 'pickup_reminder',
            `Nhắc lịch: ${visit.shop} tới lấy ${visit.device} từ ${windowText(visit.start_at)}. Mã hẹn ${name}. Bận thì đổi hoặc hủy lịch, không mất phí.`, visit.id, tx);
          else await this.notifications.notifyShop(visit.provider_id, 'visit_late',
            `Quá khung giờ mà chưa lấy máy đơn ${name}: ${visit.device}. Hãy gọi khách và hẹn lại.`, visit.id, tx);
          return;
        }
        if (visit.start_at > now) {
          await this.notifications.notify(customer_id, 'visit_reminder', visit.on_site
            ? `Kỹ thuật viên của ${visit.shop} sẽ tới lúc ${at} để sửa ${visit.device}.`
            : `Nhắc lịch: mang ${visit.device} tới ${visit.shop}, ${visit.place} lúc ${at}. Mã hẹn ${name}. Bận thì đổi hoặc hủy lịch, không mất phí.`, visit.id, tx);
          return;
        }
        const over = closingAfter(visit.start_at, shopHours(visit.opening_hours)).getTime() + LATE_MINUTES * 60_000 <= now.getTime();
        if (over && !visit.on_site && !visit.bundle) {
          await markMissed(tx, this.notifications, visit.id);
          await this.notifications.notifyShop(visit.provider_id, 'visit_missed',
            `Khách không tới lịch ${name} lúc ${at}. Lịch đã đóng, khách có thể chọn giờ khác.`, visit.id, tx, { technicianId: visit.technician_user_id });
        } else if (!visit.late) {
          await this.notifications.notifyShop(visit.provider_id, 'visit_late',
            `Lịch ${name} lúc ${at} đã quá giờ mà chưa nhận máy: ${visit.device}. Hãy gọi khách, hoặc bấm nhận máy nếu khách đã tới.`,
            visit.id, tx, { technicianId: visit.technician_user_id });
        }
      });
    }
  }

  /** A price nobody answers: remind the customer, have the shop call, then stop. Silence is never a yes (BR-092). */
  async followAnswers(now = new Date()) {
    for (const due of await dueAnswers(this.db, now)) {
      await this.db.$transaction(async tx => {
        await lockSubject(tx, null, due.id);
        const order = await tx.repair_orders.findUniqueOrThrow({ where: { id: due.id } });
        if (order.status !== due.status) return;
        const name = '#' + due.id.slice(0, 8).toUpperCase();
        const extra = due.status === 'awaiting_additional_approval';
        const what = extra ? 'phần phát sinh' : 'giá sửa';
        const crew = { technicianId: due.technician_user_id };
        if (due.next === 'remind') {
          await this.notifications.notify(due.customer_id, 'approval_reminder',
            `${due.shop} đang chờ bạn trả lời ${what} của ${due.device} (${name}). Chưa có câu trả lời thì cửa hàng chưa làm. Bạn mở Đơn hàng để đồng ý hoặc từ chối.`, due.id, tx);
        } else if (due.next === 'call') {
          await this.notifications.notifyShop(due.provider_id, 'approval_call',
            `Khách chưa trả lời ${what} đơn ${name} sau 2 ngày. Hãy gọi khách, rồi ghi câu trả lời ở mục Sửa chữa.`, due.id, tx, crew);
        } else if (extra) {
          await tx.quotations.updateMany({ where: { repair_order_id: due.id, kind: 'change', status: 'sent' }, data: { status: 'rejected' } });
          await tx.repair_orders.update({ where: { id: due.id }, data: { status: 'repairing' } });
          await this.notifications.notifyShop(due.provider_id, 'change_lapsed',
            `Khách không trả lời phần phát sinh đơn ${name} sau ${ANSWER_DAYS} ngày. Sửa tiếp theo giá cũ, không thu thêm.`, due.id, tx, crew);
          await this.notifications.notify(due.customer_id, 'change_lapsed',
            `Bạn chưa trả lời phần phát sinh đơn ${name} nên cửa hàng sửa tiếp theo giá đã duyệt, không thu thêm.`, due.id, tx);
        } else {
          const trip = order.trip_fee !== null;
          // Nobody answers, so nobody can be asked to stay at home for the device.
          if (trip) await tx.repair_orders.update({ where: { id: due.id }, data: { return_home: false } });
          const { total } = await declineRepair(tx, order);
          const pay = trip ? `Chỉ thu phí đi lại ${money(total)}.` : total ? 'Chỉ thu phần khách đã duyệt trước đó.' : 'Không thu phí kiểm tra.';
          await this.notifications.notifyShop(due.provider_id, 'approval_closed',
            `Khách không trả lời giá sửa đơn ${name} sau ${ANSWER_DAYS} ngày nên đơn đã dừng.${due.on_site ? '' : ' Hãy giữ máy cẩn thận và trả khi khách tới.'} ${pay}`, due.id, tx, crew);
          await this.notifications.notify(due.customer_id, 'approval_closed',
            `Bạn chưa trả lời giá sửa đơn ${name} nên cửa hàng không sửa.${due.on_site ? '' : ` Mời bạn tới ${due.shop} nhận lại máy.`} ${trip ? `Bạn không mất phí kiểm tra, chỉ trả phí tới lấy máy ${money(total)}. Muốn mang trả tận nơi thì gọi cửa hàng.` : total ? 'Bạn chỉ trả phần đã duyệt trước đó.' : 'Bạn không mất phí kiểm tra.'}`, due.id, tx);
        }
      });
    }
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
        FROM claims r JOIN warranties w ON w.id=r.warranty_id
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

  // Delivery completes an order at once. This closes any left over from when the customer had to confirm (BR-042).
  async completeDelivered() {
    await this.db.$transaction(async tx => {
      const due = await tx.orders.findMany({ where: { status: 'delivered' }, orderBy: [{ checkout_group_id: 'asc' }, { id: 'asc' }] });
      for (const { id, checkout_group_id } of due) {
        await lockSubject(tx, checkout_group_id);
        const order = await tx.orders.findUniqueOrThrow({ where: { id } });
        if (order.status === 'delivered') await completeDelivery(tx, this.notifications, order);
      }
    }, { timeout: 30000 });
  }
}
