import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { compare, hash } from 'bcryptjs';
import { withActor } from '../../middleware/transaction.helper';
import { PrismaService } from '../../prisma/prisma.module';

/** Keeps one admin account exactly as ADMIN_EMAIL and ADMIN_PASSWORD say, at every start (BR-109). Off when either is empty. */
@Injectable()
export class FixedAdminService implements OnApplicationBootstrap {
  private readonly logger = new Logger(FixedAdminService.name);

  constructor(private readonly db: PrismaService, private readonly config: ConfigService) {}

  async onApplicationBootstrap() {
    // A wrong setting must not keep the shop closed. The error may name the address, so only the fact is logged.
    await this.ensure(this.config.get<string>('ADMIN_EMAIL'), this.config.get<string>('ADMIN_PASSWORD'))
      .catch(() => this.logger.error('Không đặt được tài khoản quản trị cố định'));
  }

  async ensure(address?: string, password?: string) {
    const email = address?.trim().toLowerCase();
    if (!email || !password) return false;
    // The sign-in form takes 8 to 72 characters, so anything else could never be used.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8 || Buffer.byteLength(password) > 72) {
      this.logger.error('ADMIN_EMAIL phải là một email và ADMIN_PASSWORD phải dài từ 8 đến 72 ký tự');
      return false;
    }
    const user = await this.db.users.findFirst({ where: { email } });
    const samePassword = Boolean(user?.password_hash && await compare(password, user.password_hash));
    if (user && samePassword && user.status === 'active' && user.email_verified_at && user.roles.includes('admin')) return true;
    const data = {
      status: 'active', email_verified_at: user?.email_verified_at ?? new Date(),
      roles: [...new Set([...(user?.roles ?? ['customer']), 'admin'])],
      ...(samePassword ? {} : { password_hash: await hash(password, 12) }),
    };
    if (!user) await this.db.users.create({ data: { ...data, email, full_name: 'Quản trị viên' } });
    else await withActor(this.db, user.id, async tx => {
      await tx.users.update({ where: { id: user.id }, data });
      // Sessions opened with another password end.
      if (!samePassword) await tx.user_tokens.updateMany({ where: { user_id: user.id, revoked_at: null }, data: { revoked_at: new Date() } });
    });
    this.logger.log('Đã đặt lại tài khoản quản trị theo cấu hình');
    return true;
  }
}
