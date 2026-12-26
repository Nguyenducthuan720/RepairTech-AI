import {
  BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { compare, hash } from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.module';
import { withActor } from '../../middleware/transaction.helper';
import { AttemptLimiter } from './attempt-limiter';
import { ForgotPasswordDto, LoginDto, RegisterDto, ResetPasswordDto, UpdateProfileDto, VerifyEmailDto } from './auth.dto';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');

/** How long a just-replaced refresh token still works. */
const REFRESH_GRACE_MS = 10_000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly failedLogins = new AttemptLimiter(10, 15 * 60_000);
  private readonly resetRequests = new AttemptLimiter(5, 15 * 60_000);

  constructor(
    private readonly db: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  // No mail service exists. Demo mode returns the code. Other local runs print it for the operator only.
  private demoCode(kind: string, userId: string, code: string) {
    if (this.config.get('NODE_ENV') === 'production') return false;
    if (this.config.get('DEV_AUTO_ACTIVATE') === 'true') return true;
    this.logger.warn(`${kind} cho tài khoản ${userId}: ${code}`);
    return false;
  }

  private tooMany(): never {
    throw new HttpException('Bạn đã thử quá nhiều lần. Vui lòng đợi 15 phút rồi thử lại.', HttpStatus.TOO_MANY_REQUESTS);
  }

  async register(input: RegisterDto) {
    if (Buffer.byteLength(input.password) > 72) throw new BadRequestException('Mật khẩu vượt 72 byte');
    const isProd = this.config.get('NODE_ENV') === 'production';
    const enabled = !isProd && this.config.get('DEV_AUTO_ACTIVATE') === 'true';
    const passwordHash = await hash(input.password, 12);
    try {
      return await this.db.$transaction(async tx => {
        const customer = await tx.roles.findUniqueOrThrow({ where: { code: 'customer' } });
        const user = await tx.users.create({
          data: {
            email: input.email.toLowerCase(), full_name: input.fullName.trim(),
            password_hash: passwordHash, status: enabled ? 'active' : 'pending',
            email_verified_at: enabled ? new Date() : null,
          },
          select: { id: true, email: true, status: true },
        });
        await tx.user_roles.create({ data: { user_id: user.id, role_id: customer.id } });
        if (!enabled) {
          const verifyToken = randomBytes(32).toString('base64url');
          await tx.user_tokens.create({
            data: {
              user_id: user.id, purpose: 'verify_email', token_hash: digest(verifyToken),
              expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
            },
          });
          this.demoCode('Mã xác thực email', user.id, verifyToken);
        }
        return user;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException('Email đã được đăng ký');
      throw error;
    }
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
    const resetToken = randomBytes(32).toString('base64url');
    await this.db.user_tokens.create({
      data: {
        user_id: user.id, purpose: 'reset_password', token_hash: digest(resetToken),
        expires_at: new Date(Date.now() + 30 * 60 * 1000),
      },
    });
    return this.demoCode('Mã đặt lại mật khẩu', user.id, resetToken) ? { sent: true, devResetToken: resetToken } : { sent: true };
  }

  async resetPassword(input: ResetPasswordDto) {
    if (Buffer.byteLength(input.newPassword) > 72) throw new BadRequestException('Mật khẩu vượt 72 byte');
    const token_hash = digest(input.token);
    const now = new Date();
    const passwordHash = await hash(input.newPassword, 12);
    return this.db.$transaction(async tx => {
      const token = await tx.user_tokens.findUnique({ where: { token_hash } });
      if (!token || token.purpose !== 'reset_password' || token.revoked_at || token.expires_at <= now) {
        throw new BadRequestException('Mã đặt lại mật khẩu không hợp lệ hoặc đã hết hạn');
      }
      const consumed = await tx.user_tokens.updateMany({
        where: { id: token.id, revoked_at: null },
        data: { revoked_at: now },
      });
      if (consumed.count !== 1) throw new BadRequestException('Mã đặt lại mật khẩu đã được sử dụng');
      await tx.$executeRaw`SELECT set_config('app.actor_id', ${token.user_id}, true)`;
      await tx.users.update({ where: { id: token.user_id }, data: { password_hash: passwordHash } });
      await tx.user_tokens.updateMany({
        where: { user_id: token.user_id, purpose: 'refresh', revoked_at: null },
        data: { revoked_at: now },
      });
      return { reset: true };
    });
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
    const user = await this.db.users.findFirst({ where: { email, status: 'active' } });
    if (!user?.password_hash || Buffer.byteLength(input.password) > 72 ||
        !(await compare(input.password, user.password_hash))) throw new UnauthorizedException();
    this.failedLogins.clear(email);
    return this.db.$transaction(tx => this.issue(tx, user.id));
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
        user_roles: { select: { roles: { select: { code: true } } } },
      },
    });
    if (!user) throw new UnauthorizedException();
    return {
      id: user.id, email: user.email, fullName: user.full_name,
      phone: user.phone, emailVerifiedAt: user.email_verified_at,
      roles: user.user_roles.map(r => r.roles.code),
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
