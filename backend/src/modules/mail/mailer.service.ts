import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';

export type Message = { from: string; to: string; subject: string; text: string; html: string };
export type MailTransport = { sendMail(message: Message): Promise<unknown> };

export const RETRY_AFTER = 15 * 60_000;
// Seeded and test accounts have no mailbox, and a stranger may own some of these domains.
const SAMPLE_ADDRESS = /@(?:repairtech\.vn|example\.(?:com|net|org)|(?:.+\.)?(?:invalid|test|example|localhost))$/i;
export const escape = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
/** Error objects can carry the address and the account name, so only the code is logged. */
export const mailErrorCode = (error: unknown) => (error as { code?: string })?.code ?? 'UNKNOWN';

/** The Gmail account that sends every email. Any address can receive. */
@Injectable()
export class Mailer implements OnModuleInit {
  private transport?: MailTransport;
  private sender = '';

  constructor(private readonly config: ConfigService) {}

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
  }

  /** Tests pass their own transport here. */
  use(transport: MailTransport | undefined, sender: string) { this.transport = transport; this.sender = sender; }

  get ready() { return Boolean(this.transport); }

  link(path: string) { return (this.config.get<string>('WEB_URL') || 'http://localhost:5173').replace(/\/+$/, '') + path; }

  isSample(email: string) { return SAMPLE_ADDRESS.test(email); }

  /** A sample account's email goes to the sender's own mailbox. `body` and `html` must already be safe to show. */
  async send(email: string, content: { subject: string; heading: string; body: string[]; html: string; button: string; path: string; footer: string }) {
    const { subject, heading, body, html, button, path, footer } = content;
    const sample = this.isSample(email);
    const url = this.link(path);
    await this.transport!.sendMail({
      from: `"RepairTech AI" <${this.sender}>`, to: sample ? this.sender : email,
      subject: `${sample ? `[Tài khoản mẫu ${email}] ` : ''}${subject}`,
      text: [heading, ...body, `${button}: ${url}`, footer].join('\n\n'),
      html: `<div style="max-width:560px;margin:auto;padding:16px;font:16px/1.6 Arial,sans-serif;color:#1b1f1d">
<p style="margin:0;font-size:20px;font-weight:bold;color:#0b6b43">RepairTech AI</p>
<p style="margin:4px 0 0">${escape(heading)}</p>
${html}
<p style="margin:24px 0"><a href="${escape(url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#0b6b43;color:#fff;text-decoration:none">${escape(button)}</a></p>
<p style="font-size:13px;color:#5b635f">${escape(footer)}</p></div>`,
    });
  }
}
