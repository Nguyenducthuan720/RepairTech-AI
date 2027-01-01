import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Tx } from '../../middleware/transaction.helper';
import { PrismaService } from '../../prisma/prisma.module';
import { escape, Mailer, mailErrorCode, RETRY_AFTER } from './mailer.service';

const CHECK_EVERY = 30_000;
export const MAX_PER_ROUND = 50;
export type Notice = { id: string; kind: string; ref: string };
type Letter = { heading: string; lines: string[]; button: string; path: string; footer: string };
export const itemsText = (items: { quantity: number; product_name: string }[]) => items.map(i => `${i.quantity} x ${i.product_name}`).join(', ');

/** Emails follow the in-app notices, which are saved with the change itself, so none is lost when Gmail is down. */
@Injectable()
export abstract class NoticeMail implements OnModuleInit, OnModuleDestroy {
  protected abstract readonly kinds: string[];
  protected abstract readonly audience: string;
  private readonly logger = new Logger(this.constructor.name);
  private timer?: NodeJS.Timeout;
  private busy = false;
  private retryAt = 0;

  constructor(protected readonly db: PrismaService, private readonly mailer: Mailer) {}

  /** People with news that no email has told them yet. */
  abstract waiting(): Promise<{ id: string }[]>;
  /** The email for these notices, or nothing when none of them matters any more. */
  protected abstract write(tx: Tx, userId: string, notices: Notice[]): Promise<Letter | undefined>;

  onModuleInit() {
    this.timer = setInterval(() => void this.run().catch(() => this.logger.error(`Không gửi được email cho ${this.audience}`)), CHECK_EVERY);
  }

  onModuleDestroy() { clearInterval(this.timer); }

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
          this.logger.warn(`Chưa gửi được email cho ${this.audience} (${code})`);
          // An address Gmail refuses stays refused. Anything else concerns everyone, so wait.
          if (code === 'EENVELOPE') await this.db.notifications.updateMany({
            where: { user_id: id, kind: { in: this.kinds }, emailed_at: null }, data: { emailed_at: new Date() },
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
      // A notice about extra work points at its quote; the reader knows the repair.
      const notices = await tx.$queryRaw<Notice[]>`
        SELECT n.id, n.kind, coalesce((SELECT q.repair_order_id
          FROM quotations q WHERE q.id=n.resource_id), n.resource_id)::text AS ref
        FROM notifications n
        WHERE n.user_id=${userId}::uuid AND n.emailed_at IS NULL AND n.kind=ANY(${this.kinds})
          AND n.created_at>now()-interval '24 hours' AND n.resource_id IS NOT NULL
        ORDER BY n.created_at, n.id FOR UPDATE OF n SKIP LOCKED`;
      if (!notices.length) return false;
      const letter = await this.write(tx, userId, notices);
      if (letter) {
        const { email } = await tx.users.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
        const lines = [...new Set(letter.lines)];
        await this.mailer.send(email, {
          subject: letter.heading, heading: letter.heading, body: lines,
          html: lines.map(l => `<p style="margin:16px 0 0">${escape(l)}</p>`).join('\n'),
          button: letter.button, path: letter.path, footer: letter.footer,
        });
      }
      await tx.notifications.updateMany({ where: { id: { in: notices.map(n => n.id) } }, data: { emailed_at: new Date() } });
      return Boolean(letter);
    }, { timeout: 60_000, maxWait: 10_000 });
  }
}
