import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';
import { PrismaService } from '../../prisma/prisma.module';
import { Tx } from '../../middleware/transaction.helper';

export type Message = { from: string; to: string; subject: string; text: string; html: string };
export type MailTransport = { sendMail(message: Message): Promise<unknown> };
type Section = { title: string; lines: { label: string; count: number }[]; codes?: string[] };

export const DAILY_KIND = 'daily_summary';
const SEND_HOUR = 7;
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const VIETNAM_OFFSET = 7 * HOUR;
const CHECK_EVERY = 60_000;
const RETRY_AFTER = 15 * 60_000;
const MAX_CODES = 10;
// Seeded and test accounts have no mailbox, and a stranger may own some of these domains.
const SAMPLE_ADDRESS = /@(?:repairtech\.vn|example\.(?:com|net|org)|(?:.+\.)?(?:invalid|test|example|localhost))$/i;

const escape = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
/** Midnight in Vietnam at the start of the day that contains `now`. */
const dayStart = (now: Date) => new Date(Math.floor((now.getTime() + VIETNAM_OFFSET) / DAY) * DAY - VIETNAM_OFFSET);
const dateLabel = (day: Date) => new Date(day.getTime() + VIETNAM_OFFSET).toISOString().slice(0, 10).split('-').reverse().join('/');

/**
 * One email each morning to admins and to shop staff who handle orders (BR-083).
 * The in-app notice written with it records that the day is done, so a restart never sends it twice.
 */
@Injectable()
export class DailyMailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DailyMailService.name);
  private transport?: MailTransport;
  private timer?: NodeJS.Timeout;
  private busy = false;
  private retryAt = 0;
  private sender = '';

  constructor(private readonly config: ConfigService, private readonly db: PrismaService) {}

  onModuleInit() {
    // Gmail signs in with the bare name too, but cannot send to or from it.
    const user = this.config.get<string>('SMTP_USER')?.trim().replace(/^[^@]+$/, '$&@gmail.com');
    // Google shows an app password in groups of four.
    const pass = this.config.get<string>('SMTP_PASS')?.replace(/\s/g, '');
    if (!user || !pass || this.config.get('NODE_ENV') === 'test') return;
    this.use(createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass },
      connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    }), user);
    const tick = () => void this.run().catch(() => this.logger.error('Không gửi được bản tin đầu ngày'));
    this.timer = setInterval(tick, CHECK_EVERY);
    tick();
    this.logger.log(`Đã bật bản tin Gmail lúc ${SEND_HOUR} giờ sáng`);
  }

  onModuleDestroy() { clearInterval(this.timer); }

  /** Tests pass their own transport here. */
  use(transport: MailTransport | undefined, sender: string) { this.transport = transport; this.sender = sender; }

  /** Sends what is still missing today. After a late start the email goes out then, not the next day. */
  async run(now = new Date()) {
    if (!this.transport || this.busy || now.getTime() < this.retryAt) return 0;
    if (now.getTime() < dayStart(now).getTime() + SEND_HOUR * HOUR) return 0;
    this.busy = true;
    let sent = 0;
    try {
      for (const { id } of await this.recipients(now)) {
        try {
          if (await this.sendTo(id, now)) sent++;
        } catch (error) {
          // Error objects can carry the address and the account name, so only the code is logged.
          const code = (error as { code?: string })?.code ?? 'UNKNOWN';
          this.logger.warn(`Chưa gửi được bản tin (${code}), sẽ thử lại sau 15 phút.${code === 'EAUTH' ? ' Kiểm tra SMTP_USER và mật khẩu ứng dụng SMTP_PASS.' : ''}`);
          this.retryAt = now.getTime() + RETRY_AFTER;
          // One bad address must not stop the others; a refused sign-in or a dead network stops everyone.
          if (code !== 'EENVELOPE') break;
        }
      }
    } finally {
      this.busy = false;
    }
    return sent;
  }

  /** Admins, and active members of a verified selling shop unless they only repair. Customers never. */
  recipients(now: Date) {
    return this.db.$queryRaw<{ id: string }[]>`
      SELECT u.id FROM users u
      WHERE u.status='active' AND u.email_verified_at IS NOT NULL
        AND ('admin'=ANY(u.roles) OR EXISTS (SELECT FROM provider_members m JOIN providers p ON p.id=m.provider_id
          WHERE m.user_id=u.id AND m.active AND p.status='verified' AND p.is_seller
            AND NOT (m.member_role='staff' AND m.technician_active)))
        AND NOT EXISTS (SELECT FROM notifications n WHERE n.user_id=u.id AND n.kind=${DAILY_KIND} AND n.created_at>=${dayStart(now)})
      ORDER BY u.created_at, u.id`;
  }

  /** The notice is saved only if the email left; the lock keeps two API processes from sending the same one. */
  async sendTo(userId: string, now: Date) {
    const today = dayStart(now);
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'daily-mail:' + userId}, 0))`;
      if (await tx.notifications.findFirst({ where: { user_id: userId, kind: DAILY_KIND, created_at: { gte: today } } })) return false;
      const user = await tx.users.findUniqueOrThrow({ where: { id: userId } });
      const admin = user.roles.includes('admin');
      const sections = admin ? [await this.adminSection(tx, today)] : await this.shopSections(tx, userId, today);
      if (!sections.length) return false;
      const summary = sections.map(s => {
        const busy = s.lines.filter(l => l.count);
        return `${s.title}: ${busy.length ? busy.map(l => `${l.count} ${l.label}`).join(', ') : 'không có việc chờ'}`;
      }).join('. ');
      await tx.notifications.create({
        data: { user_id: userId, kind: DAILY_KIND, body: `Việc hôm nay ${dateLabel(today)}. ${summary}.`, created_at: now },
      });
      await this.transport!.sendMail(this.compose(user.email, dateLabel(today), sections, admin ? '/quan-tri' : '/dieu-hanh'));
      return true;
    }, { timeout: 60_000, maxWait: 10_000 });
  }

  private async shopSections(tx: Tx, userId: string, today: Date) {
    const tomorrow = new Date(today.getTime() + DAY);
    const shops = await tx.$queryRaw<{
      name: string; is_service: boolean; pending: number; codes: string[] | null; packing: number; returns: number;
      requests: number; visits: number; claims: number;
    }[]>`
      SELECT p.name, p.is_service, w.pending, w.codes,
        (SELECT count(*)::int FROM orders o WHERE o.provider_id=p.id AND o.status IN ('confirmed','processing')) AS packing,
        (SELECT count(*)::int FROM orders o WHERE o.provider_id=p.id AND o.status='return_requested') AS returns,
        (SELECT count(*)::int FROM repair_requests r WHERE p.id=ANY(r.recipient_ids) AND NOT p.id=ANY(r.declined_ids)
          AND r.status IN ('requested','quoted')
          AND NOT EXISTS (SELECT FROM quotations q WHERE q.request_id=r.id AND q.provider_id=p.id)) AS requests,
        (SELECT count(*)::int FROM repair_orders s WHERE s.provider_id=p.id AND s.visit_status='scheduled'
          AND s.start_at>=${today} AND s.start_at<${tomorrow}) AS visits,
        (SELECT count(*)::int FROM claims c JOIN warranties g ON g.id=c.warranty_id
          LEFT JOIN order_items i ON i.id=g.order_item_id LEFT JOIN repair_orders s ON s.id=g.repair_order_id
          WHERE c.kind='warranty' AND c.status IN ('pending','accepted') AND coalesce(i.provider_id,s.provider_id)=p.id) AS claims
      FROM provider_members m JOIN providers p ON p.id=m.provider_id
      CROSS JOIN LATERAL (SELECT count(*)::int AS pending, array_agg(o.id::text ORDER BY o.created_at) AS codes FROM orders o
        WHERE o.provider_id=p.id AND o.status='pending' AND EXISTS (SELECT FROM payments pay
          WHERE pay.checkout_group_id=o.checkout_group_id AND (pay.status='paid' OR pay.method='cod' AND pay.status='unpaid'))) w
      WHERE m.user_id=${userId}::uuid AND m.active AND p.status='verified' AND p.is_seller
        AND NOT (m.member_role='staff' AND m.technician_active)
      ORDER BY p.name`;
    return shops.map((s): Section => ({
      title: s.name, codes: s.codes ?? [],
      lines: [
        { label: 'đơn chờ xác nhận', count: s.pending },
        { label: 'đơn cần chuẩn bị và giao', count: s.packing },
        { label: 'yêu cầu trả hàng', count: s.returns },
        ...(s.is_service ? [
          { label: 'yêu cầu sửa chữa chưa báo giá', count: s.requests },
          { label: 'lịch hẹn sửa hôm nay', count: s.visits },
        ] : []),
        { label: 'yêu cầu bảo hành đang xử lý', count: s.claims },
      ],
    }));
  }

  private async adminSection(tx: Tx, today: Date): Promise<Section> {
    const yesterday = new Date(today.getTime() - DAY);
    const [n] = await tx.$queryRaw<Record<'fresh' | 'pending' | 'shops' | 'products' | 'refunds' | 'disputes', number>[]>`
      SELECT (SELECT count(*)::int FROM orders WHERE created_at>=${yesterday} AND created_at<${today}) AS fresh,
        (SELECT count(*)::int FROM orders o WHERE o.status='pending' AND EXISTS (SELECT FROM payments pay
          WHERE pay.checkout_group_id=o.checkout_group_id AND (pay.status='paid' OR pay.method='cod' AND pay.status='unpaid'))) AS pending,
        (SELECT count(*)::int FROM providers WHERE status='pending') AS shops,
        (SELECT count(*)::int FROM products WHERE status='pending') AS products,
        (SELECT count(*)::int FROM payment_transactions WHERE kind='refund' AND status='pending') AS refunds,
        (SELECT count(*)::int FROM claims WHERE kind='dispute' AND status IN ('open','investigating')) AS disputes`;
    return { title: 'Toàn hệ thống', lines: [
      { label: 'đơn mới hôm qua', count: n.fresh },
      { label: 'đơn cửa hàng chưa xác nhận', count: n.pending },
      { label: 'cửa hàng chờ duyệt', count: n.shops },
      { label: 'sản phẩm chờ duyệt', count: n.products },
      { label: 'phiếu hoàn tiền chờ xác nhận', count: n.refunds },
      { label: 'khiếu nại đang mở', count: n.disputes },
    ] };
  }

  /** Counts and order codes only: an email can reach the wrong person, so no customer names, phones or amounts. */
  private compose(email: string, date: string, sections: Section[], path: string): Message {
    const sample = SAMPLE_ADDRESS.test(email);
    const url = (this.config.get<string>('WEB_URL') || 'http://localhost:5173').replace(/\/+$/, '') + path;
    const codes = (s: Section) => {
      const all = s.codes ?? [];
      const shown = all.slice(0, MAX_CODES).map(id => '#' + id.slice(0, 8).toUpperCase()).join(', ');
      return shown && `Đơn chờ xác nhận: ${shown}${all.length > MAX_CODES ? ` và ${all.length - MAX_CODES} đơn khác` : ''}`;
    };
    const footer = 'Email tự động gửi mỗi sáng cho quản trị viên và nhân viên nhận đơn. Vui lòng không trả lời.';
    return {
      from: `"RepairTech AI" <${this.sender}>`, to: sample ? this.sender : email,
      subject: `${sample ? `[Tài khoản mẫu ${email}] ` : ''}Việc hôm nay ${date}`,
      text: [`Việc hôm nay ${date}`,
        ...sections.map(s => [s.title, ...s.lines.map(l => `- ${l.count} ${l.label}`), codes(s)].filter(Boolean).join('\n')),
        `Mở trang làm việc: ${url}`, footer].join('\n\n'),
      html: `<div style="max-width:560px;margin:auto;padding:16px;font:16px/1.6 Arial,sans-serif;color:#1b1f1d">
<p style="margin:0;font-size:20px;font-weight:bold;color:#0b6b43">RepairTech AI</p>
<p style="margin:4px 0 0">Việc hôm nay ${date}</p>
${sections.map(s => `<h2 style="margin:24px 0 8px;font-size:18px">${escape(s.title)}</h2>
<table role="presentation" style="width:100%;border-collapse:collapse">${s.lines.map(l => `<tr>
<td style="padding:8px 0;border-top:1px solid #dfe4e1">${escape(l.label[0].toUpperCase() + l.label.slice(1))}</td>
<td style="padding:8px 0;border-top:1px solid #dfe4e1;text-align:right;font-weight:bold;color:${l.count ? '#0b6b43' : '#5b635f'}">${l.count}</td></tr>`).join('')}</table>
${codes(s) ? `<p style="margin:12px 0 0">${codes(s)}</p>` : ''}`).join('\n')}
<p style="margin:24px 0"><a href="${escape(url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#0b6b43;color:#fff;text-decoration:none">Mở trang làm việc</a></p>
<p style="font-size:13px;color:#5b635f">${footer}</p></div>`,
    };
  }
}
