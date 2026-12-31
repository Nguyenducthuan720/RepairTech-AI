import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.module';
import { escape, Mailer, mailErrorCode, RETRY_AFTER } from './mailer.service';

const CHECK_EVERY = 30_000;
const MAX_PER_ROUND = 50;
type Tab = 'orders' | 'repairs' | 'warranties';
type Notice = { id: string; kind: string; ref: string };
type Order = { status: string; items: string };

/** The steps of an order worth an email. Packing is not one. A return the shop refused is completed again. */
const ORDER_STEPS: Record<string, string> = {
  confirmed: 'đã được cửa hàng xác nhận và đang chuẩn bị hàng', shipping: 'đang được giao tới bạn',
  delivery_failed: 'giao không thành công. Cửa hàng sẽ giao lại hoặc liên hệ với bạn', cancelled: 'đã hủy',
  returned: 'đã được cửa hàng nhận lại hàng', completed: 'chưa được nhận trả hàng. Bạn mở đơn để xem lý do',
};

/** What a customer must hear about: a visit, a price to approve, a finished repair, an order, a certificate (BR-085, BR-096). */
const MOMENTS: Record<string, { subject: string; tab: Tab; line: (code: string, order?: Order) => string | undefined }> = {
  order_created: { subject: 'Đặt hàng thành công', tab: 'orders',
    line: (code, order) => `Đơn #${code} đã được ghi nhận${order ? `, gồm ${order.items}` : ''}. Chúng tôi sẽ báo cho bạn khi cửa hàng xác nhận và giao hàng.` },
  order_status: { subject: 'Đơn hàng có cập nhật mới', tab: 'orders',
    line: (code, order) => order && ORDER_STEPS[order.status] && `Đơn #${code} (${order.items}) ${ORDER_STEPS[order.status]}.` },
  inspection_completed: { subject: 'Có báo giá chờ bạn duyệt', tab: 'repairs',
    line: code => `Đơn sửa #${code} đã kiểm tra xong và có giá chính thức. Cửa hàng chỉ sửa sau khi bạn duyệt. Không sửa thì được miễn phí kiểm tra.` },
  change_request_created: { subject: 'Có báo giá chờ bạn duyệt', tab: 'repairs',
    line: code => `Đơn sửa #${code} có thêm phần phát sinh. Cửa hàng chờ bạn duyệt rồi mới làm tiếp.` },
  price_agreed: { subject: 'Giá sửa và giờ lấy máy đã chốt', tab: 'repairs',
    line: code => `Cửa hàng đã ghi giá sửa và giờ lấy máy đã chốt với bạn qua điện thoại cho đơn sửa #${code}. Bạn mở đơn để xem, nếu không đúng thì gửi khiếu nại.` },
  price_declined: { subject: 'Đơn sửa đã dừng', tab: 'repairs',
    line: code => `Cửa hàng đã ghi nhận bạn không sửa đơn #${code}. Mời bạn nhận lại máy, nếu không đúng thì báo cửa hàng.` },
  approval_reminder: { subject: 'Cửa hàng đang chờ bạn trả lời', tab: 'repairs',
    line: code => `Đơn sửa #${code} đang chờ bạn đồng ý hoặc từ chối giá. Chưa có câu trả lời thì cửa hàng chưa làm.` },
  phone_decision: { subject: 'Cửa hàng đã ghi nhận câu trả lời của bạn', tab: 'repairs',
    line: code => `Cửa hàng đã ghi nhận câu trả lời qua điện thoại cho đơn sửa #${code}. Bạn mở đơn để xem, nếu không đúng thì gửi khiếu nại.` },
  approval_closed: { subject: 'Đơn sửa đã dừng', tab: 'repairs',
    line: code => `Đơn sửa #${code} chưa có câu trả lời nên cửa hàng không sửa. Nếu máy đang ở cửa hàng, mời bạn tới nhận lại.` },
  change_lapsed: { subject: 'Cửa hàng sửa tiếp theo giá cũ', tab: 'repairs',
    line: code => `Phần phát sinh của đơn sửa #${code} chưa có câu trả lời nên cửa hàng sửa tiếp theo giá đã duyệt, không thu thêm.` },
  visit_reminder: { subject: 'Sắp tới giờ hẹn mang máy', tab: 'repairs',
    line: code => `Lịch hẹn #${code} sắp tới giờ. Bạn mang máy và sạc tới cửa hàng, đọc mã hẹn ở quầy. Bận thì đổi hoặc hủy lịch, không mất phí.` },
  visit_missed: { subject: 'Bạn chưa tới lịch hẹn', tab: 'repairs',
    line: code => `Bạn chưa mang máy tới lịch hẹn #${code}. Không mất phí, bạn chọn giờ khác khi tiện.` },
  ready_for_acceptance: { subject: 'Máy của bạn đã sửa xong', tab: 'repairs',
    line: code => `Đơn sửa #${code} đã sửa và chạy thử xong. Bạn mở đơn để xem cách nhận máy.` },
  pickup_reminder: { subject: 'Cửa hàng sắp tới lấy máy', tab: 'repairs',
    line: code => `Cửa hàng sắp tới lấy máy theo lịch #${code}. Bạn để sẵn máy và sạc, sao lưu dữ liệu trước. Bận thì đổi hoặc hủy lịch, không mất phí.` },
  device_collected: { subject: 'Cửa hàng đã nhận máy của bạn', tab: 'repairs',
    line: code => `Cửa hàng đã lấy máy của đơn sửa #${code}. Bạn mở đơn để xem phiếu nhận máy và ảnh. Nếu bạn chưa giao máy, hãy báo cửa hàng ngay.` },
  trip_missed: { subject: 'Cửa hàng tới nhưng không gặp bạn', tab: 'repairs',
    line: code => `Cửa hàng đã tới theo đơn sửa #${code} nhưng không gặp bạn. Không mất phí, bạn mở đơn để hẹn lại.` },
  order_completed: { subject: 'Đơn hàng đã giao', tab: 'orders',
    line: code => `Đơn #${code} đã giao thành công. Phiếu bảo hành của linh kiện, nếu có, đã được cấp. Hàng có vấn đề thì mở đơn để trả trong 7 ngày.` },
  warranty_issued: { subject: 'Đã cấp phiếu bảo hành', tab: 'warranties',
    line: code => `Phiếu bảo hành sửa chữa BH-${code} đã được cấp. Bạn tra cứu bằng số điện thoại đã dùng khi đặt lịch.` },
};
export const CUSTOMER_KINDS = Object.keys(MOMENTS);

/** Emails follow the in-app notices, which are saved with the change itself, so none is lost when Gmail is down. */
@Injectable()
export class CustomerMailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CustomerMailService.name);
  private timer?: NodeJS.Timeout;
  private busy = false;
  private retryAt = 0;

  constructor(private readonly db: PrismaService, private readonly mailer: Mailer) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.run().catch(() => this.logger.error('Không gửi được email cho khách')), CHECK_EVERY);
  }

  onModuleDestroy() { clearInterval(this.timer); }

  /** News older than a day is not worth an email any more. */
  waiting() {
    return this.db.$queryRaw<{ id: string }[]>`
      SELECT u.id FROM users u JOIN notifications n ON n.user_id=u.id
      WHERE n.emailed_at IS NULL AND n.kind=ANY(${CUSTOMER_KINDS}) AND n.created_at>now()-interval '24 hours'
        AND u.status='active' AND u.email_verified_at IS NOT NULL AND NOT u.is_walk_in
      GROUP BY u.id ORDER BY min(n.created_at) LIMIT ${MAX_PER_ROUND}`;
  }

  async run(now = Date.now()) {
    if (!this.mailer.ready || this.busy || now < this.retryAt) return 0;
    this.busy = true;
    let sent = 0;
    try {
      for (const { id } of await this.waiting()) {
        try {
          if (await this.sendTo(id)) sent++;
        } catch (error) {
          const code = mailErrorCode(error);
          this.logger.warn(`Chưa gửi được email cho khách (${code})`);
          // An address Gmail refuses stays refused. Anything else concerns every customer, so wait.
          if (code === 'EENVELOPE') await this.db.notifications.updateMany({
            where: { user_id: id, kind: { in: CUSTOMER_KINDS }, emailed_at: null }, data: { emailed_at: new Date() },
          });
          else { this.retryAt = now + RETRY_AFTER; break; }
        }
      }
    } finally {
      this.busy = false;
    }
    return sent;
  }

  /** One email for everything new. The row locks keep two API processes from sending it twice. */
  sendTo(userId: string) {
    return this.db.$transaction(async tx => {
      // A notice about extra work points at its quote; the customer knows the repair.
      const notices = await tx.$queryRaw<Notice[]>`
        SELECT n.id, n.kind, coalesce((SELECT q.repair_order_id
          FROM quotations q WHERE q.id=n.resource_id), n.resource_id)::text AS ref
        FROM notifications n
        WHERE n.user_id=${userId}::uuid AND n.emailed_at IS NULL AND n.kind=ANY(${CUSTOMER_KINDS})
          AND n.created_at>now()-interval '24 hours' AND n.resource_id IS NOT NULL
        ORDER BY n.created_at, n.id FOR UPDATE OF n SKIP LOCKED`;
      if (!notices.length) return false;
      const done = () => tx.notifications.updateMany({ where: { id: { in: notices.map(n => n.id) } }, data: { emailed_at: new Date() } });
      const orders = new Map((await tx.orders.findMany({
        where: { id: { in: notices.map(n => n.ref) }, customer_id: userId },
        select: { id: true, status: true, order_items: { select: { quantity: true, product_name: true } } },
      })).map(o => [o.id, { status: o.status, items: o.order_items.map(i => `${i.quantity} x ${i.product_name}`).join(', ') }]));
      const news = notices.flatMap(n => {
        const line = MOMENTS[n.kind].line(n.ref.slice(0, 8).toUpperCase(), orders.get(n.ref));
        return line ? [{ ...MOMENTS[n.kind], text: line }] : [];
      });
      if (!news.length) { await done(); return false; }
      const { email } = await tx.users.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
      const lines = [...new Set(news.map(n => n.text))];
      const subjects = new Set(news.map(n => n.subject));
      const latest = news.at(-1)!;
      const heading = subjects.size === 1 ? latest.subject : 'Đơn của bạn có cập nhật mới';
      await this.mailer.send(email, {
        subject: heading, heading, body: lines,
        html: lines.map(l => `<p style="margin:16px 0 0">${escape(l)}</p>`).join('\n'),
        button: 'Xem chi tiết', path: '/don-hang?muc=' + latest.tab,
        footer: 'Email tự động từ RepairTech AI, vui lòng không trả lời. RepairTech không bao giờ hỏi mật khẩu qua email.',
      });
      await done();
      return true;
    }, { timeout: 60_000, maxWait: 10_000 });
  }
}
