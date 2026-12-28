import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.module';
import { Tx } from '../../middleware/transaction.helper';
import { nextOpening, ShopHours, vietnamTime } from '../repair/booking-window';
import { NotificationsQueryDto } from './notifications.dto';

@Injectable()
export class NotificationsService {
  constructor(private readonly db: PrismaService) {}

  async notify(userId: string, kind: string, body: string, resourceId?: string, tx: Tx = this.db) {
    return tx.notifications.create({
      data: { user_id: userId, kind, body, resource_id: resourceId ?? null },
    });
  }

  /** Tells the shop something needs its attention. Repair jobs concern only managers and the assigned technician. */
  async notifyShop(
    providerId: string, kind: string, body: string, resourceId: string, tx: Tx,
    options: { technicianId?: string; actorId?: string } = {},
  ) {
    const members = await tx.provider_members.findMany({
      where: {
        provider_id: providerId, active: true,
        ...(options.actorId ? { user_id: { not: options.actorId } } : {}),
        ...(options.technicianId ? { OR: [
          { member_role: { in: ['owner', 'manager'] } }, { user_id: options.technicianId },
        ] } : {}),
      },
      select: { user_id: true },
    });
    await tx.notifications.createMany({
      data: members.map(m => ({ user_id: m.user_id, kind, body, resource_id: resourceId })),
    });
  }

  /** Tells a customer who ordered outside opening hours when to expect an answer (BR-063). */
  async notifyClosed(customerId: string, shop: string, orderId: string, hours: ShopHours, expires: Date, tx: Tx, now = new Date()) {
    const opens = nextOpening(now, hours);
    if (opens <= now) return false;
    await this.notify(customerId, 'order_after_hours',
      `${shop} đang ngoài giờ làm việc và mở lại lúc ${vietnamTime(opens)}. Đơn #${orderId.slice(0, 8).toUpperCase()} đã được ghi nhận, hàng giữ cho bạn đến ${vietnamTime(expires)}.`,
      orderId, tx);
    return true;
  }

  async notifyAdmins(kind: string, body: string, resourceId: string, tx: Tx) {
    const admins = await tx.user_roles.findMany({
      where: { roles: { code: 'admin' }, users: { status: 'active' } }, select: { user_id: true },
    });
    await tx.notifications.createMany({
      data: admins.map(a => ({ user_id: a.user_id, kind, body, resource_id: resourceId })),
    });
  }

  async list(userId: string, query: NotificationsQueryDto) {
    const items = await this.db.notifications.findMany({
      where: { user_id: userId, ...(query.unreadOnly ? { read_at: null } : {}) },
      orderBy: { created_at: 'desc' },
      take: query.limit,
    });
    const unreadCount = await this.db.notifications.count({ where: { user_id: userId, read_at: null } });
    return {
      unreadCount,
      items: items.map(n => ({
        id: n.id, kind: n.kind, body: n.body, resourceId: n.resource_id,
        createdAt: n.created_at, readAt: n.read_at,
      })),
    };
  }

  async markRead(userId: string, id: string) {
    const result = await this.db.notifications.updateMany({
      where: { id, user_id: userId, read_at: null },
      data: { read_at: new Date() },
    });
    const found = await this.db.notifications.findFirst({ where: { id, user_id: userId } });
    if (!found) throw new NotFoundException('Không tìm thấy thông báo');
    return { id: found.id, readAt: found.read_at, updated: result.count > 0 };
  }

  async markAllRead(userId: string) {
    const result = await this.db.notifications.updateMany({
      where: { user_id: userId, read_at: null },
      data: { read_at: new Date() },
    });
    return { marked: result.count };
  }
}
