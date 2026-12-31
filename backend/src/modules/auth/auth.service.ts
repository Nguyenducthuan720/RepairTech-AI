import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger,
  ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { compare, hash } from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.module';
import { withActor } from '../../middleware/transaction.helper';
import { Mailer, mailErrorCode } from '../mail/mailer.service';
import { GoogleService } from './google.service';
import { AttemptLimiter } from './attempt-limiter';
import { ConfirmEmailDto, ForgotPasswordDto, LoginDto, RegisterDto, ResetPasswordDto, UpdateProfileDto, VerifyEmailDto } from './auth.dto';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');

/** How long a just-replaced refresh token still works. */
const REFRESH_GRACE_MS = 10_000;
const CODE_MINUTES = 15;
const EVERYONE = '*';
type CodePurpose = 'verify_email' | 'reset_password';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly failedLogins = new AttemptLimiter(10, 15 * 60_000);
  private readonly resetRequests = new AttemptLimiter(5, 15 * 60_000);
  private readonly resetGuesses = new AttemptLimiter(5, 15 * 60_000);

  private readonly codeRequests = new AttemptLimiter(5, 15 * 60_000);
  private readonly codeGuesses = new AttemptLimiter(5, 15 * 60_000);
  // Gmail stops a sender after about 500 emails a day, so strangers must not use them all up here.
  private readonly codesSent = new AttemptLimiter(60, 60 * 60_000);

  constructor(
    private readonly db: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly mailer: Mailer,
    private readonly google: GoogleService,
  ) {}

  /** A new customer proves the mailbox is theirs (BR-095). Sample addresses have none, and without Gmail nothing can be sent. */
  private confirmsByMail(email: string) { return this.mailer.ready && !this.mailer.isSample(email); }

  /** Each code replaces the one before it. */
  private async newCode(userId: string, purpose: CodePurpose) {
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const salt = randomUUID();
    await this.db.$transaction(async tx => {
      await tx.user_tokens.updateMany({
        where: { user_id: userId, purpose, revoked_at: null }, data: { revoked_at: new Date() },
      });
      await tx.user_tokens.create({ data: {
        user_id: userId, purpose, family_id: salt, token_hash: digest(`${salt}:${code}`),
        expires_at: new Date(Date.now() + CODE_MINUTES * 60_000),
      } });
    });
    return code;
  }

  /** Uses up the code when it is the live one. */
  private async spendCode(tx: Prisma.TransactionClient, userId: string, purpose: CodePurpose, code: string) {
    const now = new Date();
    const token = await tx.user_tokens.findFirst({
      where: { user_id: userId, purpose, revoked_at: null, expires_at: { gt: now } }, orderBy: { created_at: 'desc' },
    });
    if (!token || token.token_hash !== digest(`${token.family_id}:${code}`)) return false;
    return (await tx.user_tokens.updateMany({ where: { id: token.id, revoked_at: null }, data: { revoked_at: now } })).count === 1;
  }

  private async mailCode(email: string, code: string, words: { name: string; heading: string; where: string; ignore: string }) {
    const use = `Nhập mã này trên trang ${words.where} trong ${CODE_MINUTES} phút.`;
    try {
      await this.mailer.send(email, {
        subject: `${code} là ${words.name} RepairTech AI`, heading: words.heading,
        body: [`Mã của bạn: ${code}`, use],
        html: `<p style="margin:16px 0;font-size:32px;font-weight:bold;letter-spacing:6px">${code}</p>
<p style="margin:0">${use}</p>`,
        button: 'Mở RepairTech AI', path: '/',
        footer: `${words.ignore} Không đưa mã cho ai, kể cả người xưng là nhân viên.`,
      });
    } catch (error) {
      const reason = mailErrorCode(error);
      this.logger.warn(`Chưa gửi được ${words.name} (${reason})`);
      if (reason === 'EENVELOPE') throw new BadRequestException('Địa chỉ email này không nhận được thư. Hãy kiểm tra lại.');
      throw new ServiceUnavailableException(`Chưa gửi được ${words.name}. Vui lòng thử lại sau ít phút.`);
    }
  }

  private async sendCode(userId: string, email: string) {
    if (this.codeRequests.blocked(email) || this.codesSent.blocked(EVERYONE)) this.tooMany();
    this.codeRequests.add(email);
    this.codesSent.add(EVERYONE);
    const code = await this.newCode(userId, 'verify_email');
    this.codeGuesses.clear(email);
    await this.mailCode(email, code, {
      name: 'mã xác nhận', heading: 'Xác nhận email để tạo tài khoản', where: 'đăng ký',
      ignore: 'Không phải bạn đăng ký thì bỏ qua email này.',
    });
  }

  async resendCode(address: string) {
    const email = address.toLowerCase();
    if (this.codeRequests.blocked(email)) this.tooMany();
    const user = await this.db.users.findFirst({ where: { email, status: 'pending' }, select: { id: true } });
    if (user && this.confirmsByMail(email)) await this.sendCode(user.id, email);
    else this.codeRequests.add(email);
    return { sent: true };
  }

  /** The password is asked for too: someone else may have typed this address first with a password of their own. */
  async confirmEmail(input: ConfirmEmailDto) {
    const email = input.email.toLowerCase();
    if (this.codeGuesses.blocked(email)) this.tooMany();
    this.codeGuesses.add(email);
    const wrong = () => new BadRequestException('Mã xác nhận không đúng hoặc đã hết hạn');
    const user = await this.db.users.findFirst({ where: { email, status: 'pending' } });
    if (!user?.password_hash || !(await compare(input.password, user.password_hash))) throw wrong();
    const session = await this.db.$transaction(async tx => {
      if (!(await this.spendCode(tx, user.id, 'verify_email', input.code))) throw wrong();
      await tx.$executeRaw`SELECT set_config('app.actor_id', ${user.id}, true)`;
      // Registering again meanwhile changes the password, and this code belonged to the old one.
      const activated = await tx.users.updateMany({
        where: { id: user.id, status: 'pending', password_hash: user.password_hash },
        data: { status: 'active', email_verified_at: new Date() },
      });
      if (activated.count !== 1) throw wrong();
      return this.issue(tx, user.id);
    });
    this.codeGuesses.clear(email);
    return session;
  }

  /** Without Gmail the operator reads the code in the API window. The website never receives it. */
  private printCode(kind: string, userId: string, code: string) {
    if (this.config.get('NODE_ENV') !== 'production') this.logger.warn(`${kind} cho tài khoản ${userId}: ${code}`);
  }

  private tooMany(): never {
    throw new HttpException('Bạn đã thử quá nhiều lần. Vui lòng đợi 15 phút rồi thử lại.', HttpStatus.TOO_MANY_REQUESTS);
  }

  async register(input: RegisterDto) {
    if (Buffer.byteLength(input.password) > 72) throw new BadRequestException('Mật khẩu vượt 72 byte');
    const isProd = this.config.get('NODE_ENV') === 'production';
    const enabled = !isProd && this.config.get('DEV_AUTO_ACTIVATE') === 'true';
    const email = input.email.toLowerCase();
    if (this.confirmsByMail(email)) return this.registerByMail(input, email);
    const passwordHash = await hash(input.password, 12);
    try {
      return await this.db.$transaction(async tx => {
        const user = await tx.users.create({
          data: {
            email, full_name: input.fullName.trim(),
            password_hash: passwordHash, status: enabled ? 'active' : 'pending',
            email_verified_at: enabled ? new Date() : null, roles: ['customer'],
          },
          select: { id: true, email: true, status: true },
        });
        if (!enabled) {
          const verifyToken = randomBytes(32).toString('base64url');
          await tx.user_tokens.create({
            data: {
              user_id: user.id, purpose: 'verify_email', token_hash: digest(verifyToken),
              expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
            },
          });
          this.printCode('Mã xác thực email', user.id, verifyToken);
        }
        return user;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException('Email đã được đăng ký');
      throw error;
    }
  }

  private async registerByMail(input: RegisterDto, email: string) {
    if (this.codeRequests.blocked(email)) this.tooMany();
    const password_hash = await hash(input.password, 12);
    const full_name = input.fullName.trim();
    const select = { id: true, email: true, status: true };
    // An address nobody confirmed is still free, so typing it again starts over.
    const pending = await this.db.users.findFirst({
      where: { email, status: 'pending', email_verified_at: null, is_walk_in: false }, select,
    });
    let user = pending;
    if (pending) {
      await withActor(this.db, pending.id, async tx => {
        const changed = await tx.users.updateMany({ where: { id: pending.id, status: 'pending' }, data: { password_hash, full_name } });
        if (changed.count !== 1) throw new ConflictException('Email đã được đăng ký');
      });
    } else {
      user = await this.db.users.create({ data: { email, full_name, password_hash, status: 'pending', roles: ['customer'] }, select })
        .catch(error => {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
            throw new ConflictException('Email đã được đăng ký');
          throw error;
        });
    }
    await this.sendCode(user!.id, email);
    return { ...user!, codeSent: true };
  }

  async verifyEmail(input: VerifyEmailDto) {
    const token_hash = digest(input.token);
    const now = new Date();
    return this.db.$transaction(async tx => {
      const token = await tx.user_tokens.findUnique({ where: { token_hash } });
      if (!token || token.purpose !== 'verify_email' || token.revoked_at || token.expires_at <= now) {
        throw new BadRequestException('Mã xác thực không hợp lệ hoặc đã hết hạn');
      }
      const consumed = await tx.user_tokens.updateMany({
        where: { id: token.id, revoked_at: null },
        data: { revoked_at: now },
      });
      if (consumed.count !== 1) throw new BadRequestException('Mã xác thực đã được sử dụng');
      await tx.$executeRaw`SELECT set_config('app.actor_id', ${token.user_id}, true)`;
      await tx.users.update({
        where: { id: token.user_id },
        data: { status: 'active', email_verified_at: now },
      });
      return { verified: true };
    });
  }

  async forgotPassword(input: ForgotPasswordDto) {
    const email = input.email.toLowerCase();
    if (this.resetRequests.blocked(email)) this.tooMany();
    this.resetRequests.add(email);
    const user = await this.db.users.findFirst({
      where: { email, status: { in: ['active', 'pending'] } },
      select: { id: true },
    });
    if (!user) return { sent: true };
    if (!this.mailer.ready) {
      this.printCode('Mã đặt lại mật khẩu', user.id, await this.newCode(user.id, 'reset_password'));
      return { sent: true };
    }
    if (this.codesSent.blocked(EVERYONE)) this.tooMany();
    this.codesSent.add(EVERYONE);
    // A sample account's code lands in the sender's own mailbox, never on the page (BR-098).
    await this.mailCode(email, await this.newCode(user.id, 'reset_password'), {
      name: 'mã đặt lại mật khẩu', heading: 'Đặt lại mật khẩu', where: 'quên mật khẩu',
      ignore: 'Không phải bạn yêu cầu thì bỏ qua email này, mật khẩu vẫn giữ nguyên.',
    });
    return { sent: true };
  }

  async resetPassword(input: ResetPasswordDto) {
    if (Buffer.byteLength(input.newPassword) > 72) throw new BadRequestException('Mật khẩu vượt 72 byte');
    const email = input.email.toLowerCase();
    // A new code does not reset this count, or asking again would buy more guesses.
    if (this.resetGuesses.blocked(email)) this.tooMany();
    this.resetGuesses.add(email);
    const wrong = () => new BadRequestException('Mã đặt lại mật khẩu không đúng hoặc đã hết hạn');
    const user = await this.db.users.findFirst({ where: { email, status: { in: ['active', 'pending'] } }, select: { id: true } });
    if (!user) throw wrong();
    const password_hash = await hash(input.newPassword, 12);
    await this.db.$transaction(async tx => {
      if (!(await this.spendCode(tx, user.id, 'reset_password', input.code))) throw wrong();
      await tx.$executeRaw`SELECT set_config('app.actor_id', ${user.id}, true)`;
      await tx.users.update({ where: { id: user.id }, data: { password_hash } });
      await tx.user_tokens.updateMany({
        where: { user_id: user.id, purpose: 'refresh', revoked_at: null }, data: { revoked_at: new Date() },
      });
    });
    this.resetGuesses.clear(email);
    this.failedLogins.clear(email);
    return { reset: true };
  }

  private async issue(tx: Prisma.TransactionClient, userId: string, family?: string) {
    const refreshToken = randomBytes(32).toString('base64url');
    await tx.user_tokens.create({ data: {
      user_id: userId, purpose: 'refresh', token_hash: digest(refreshToken), family_id: family,
      expires_at: new Date(Date.now() + 30 * 86400000),
    } });
    return { accessToken: await this.jwt.signAsync({ sub: userId }), refreshToken, expiresIn: 900 };
  }

  async login(input: LoginDto) {
    const email = input.email.toLowerCase();
    if (this.failedLogins.blocked(email)) this.tooMany();
    // Count before the slow hash check so parallel guesses cannot slip through.
    this.failedLogins.add(email);
    const user = await this.db.users.findFirst({ where: { email, status: { in: ['active', 'pending'] } } });
    if (!user?.password_hash || Buffer.byteLength(input.password) > 72 ||
        !(await compare(input.password, user.password_hash))) throw new UnauthorizedException();
    if (user.status !== 'active' && !this.confirmsByMail(email)) throw new UnauthorizedException();
    this.failedLogins.clear(email);
    if (user.status !== 'active') throw new ForbiddenException('Email chưa được xác nhận. Hãy nhập mã đã gửi tới hộp thư của bạn.');
    return this.db.$transaction(tx => this.issue(tx, user.id));
  }

  options() { return { googleClientId: this.google.clientId }; }

  /** One account per email, however its owner signs in (BR-097). */
  async loginWithGoogle(credential: string) {
    const { email, name } = await this.google.identify(credential);
    const find = () => this.db.users.findFirst({ where: { email }, select: { id: true, status: true } });
    const user = await find() ?? await this.db.users.create({
      data: { email, full_name: name, status: 'active', email_verified_at: new Date(), roles: ['customer'] },
      select: { id: true, status: true },
    }).catch(async error => {
      // Two tabs signing up at once: the second finds what the first created.
      const made = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' ? await find() : null;
      if (!made) throw error;
      return made;
    });
    if (user.status !== 'active' && user.status !== 'pending') throw new ForbiddenException('Tài khoản này đang bị khóa. Vui lòng liên hệ hỗ trợ.');
    return withActor(this.db, user.id, async tx => {
      if (user.status === 'pending') {
        // Whoever typed this address before never proved it, so their password must not open it.
        await tx.users.updateMany({
          where: { id: user.id, status: 'pending' }, data: { status: 'active', email_verified_at: new Date(), password_hash: null },
        });
        await tx.user_tokens.updateMany({ where: { user_id: user.id, revoked_at: null }, data: { revoked_at: new Date() } });
      }
      return this.issue(tx, user.id);
    });
  }

  async refresh(token: string) {
    const token_hash = digest(token);
    return this.db.$transaction(async tx => {
      const now = new Date();
      const consumed = await tx.user_tokens.updateMany({
        where: { token_hash, purpose: 'refresh', revoked_at: null, expires_at: { gt: now }, users: { status: 'active' } },
        data: { revoked_at: now },
      });
      const old = await tx.user_tokens.findFirst({
        where: { token_hash, purpose: 'refresh', expires_at: { gt: now }, users: { status: 'active' } },
      });
      if (!old) throw new UnauthorizedException();
      if (consumed.count !== 1) {
        // A page reloaded mid-refresh never received the new cookie. Accept the old one briefly,
        // but only while its session is alive: logout and password reset leave no active token.
        const recent = old.revoked_at && old.revoked_at.getTime() > now.getTime() - REFRESH_GRACE_MS;
        const alive = recent && await tx.user_tokens.findFirst({
          where: { family_id: old.family_id, purpose: 'refresh', revoked_at: null, expires_at: { gt: now } },
          select: { id: true },
        });
        if (!alive) throw new UnauthorizedException();
      }
      return this.issue(tx, old.user_id, old.family_id);
    });
  }

  async logout(token: string) {
    const session = await this.db.user_tokens.findFirst({
      where: { token_hash: digest(token), purpose: 'refresh' }, select: { family_id: true },
    });
    // The grace period can leave several live tokens in one session, so end them together.
    if (session) await this.db.user_tokens.updateMany({
      where: { family_id: session.family_id, purpose: 'refresh', revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }

  async profile(authorization?: string) {
    if (!authorization?.startsWith('Bearer ')) throw new UnauthorizedException();
    const claims = await this.jwt.verifyAsync<{ sub: string }>(authorization.slice(7))
      .catch(() => { throw new UnauthorizedException(); });
    if (!claims.sub) throw new UnauthorizedException();
    const user = await this.db.users.findFirst({
      where: { id: claims.sub, status: 'active' },
      select: {
        id: true, email: true, full_name: true, phone: true, email_verified_at: true,
        roles: true,
      },
    });
    if (!user) throw new UnauthorizedException();
    return {
      id: user.id, email: user.email, fullName: user.full_name,
      phone: user.phone, emailVerifiedAt: user.email_verified_at,
      roles: user.roles,
    };
  }

  async updateProfile(authorization: string | undefined, dto: UpdateProfileDto) {
    const current = await this.profile(authorization);
    return withActor(this.db, current.id, async tx => {
      const updated = await tx.users.update({
        where: { id: current.id },
        data: {
          ...(dto.fullName !== undefined ? { full_name: dto.fullName.trim() } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        },
        select: { id: true, email: true, full_name: true, phone: true, email_verified_at: true },
      });
      return {
        id: updated.id, email: updated.email, fullName: updated.full_name,
        phone: updated.phone, emailVerifiedAt: updated.email_verified_at, roles: current.roles,
      };
    });
  }
}
