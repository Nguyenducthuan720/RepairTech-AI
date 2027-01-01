import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.module';
import { Tx } from '../../middleware/transaction.helper';
import { NotificationsQueryDto } from './notifications.dto';

// Out-of-hours notices are no longer sent; ones already saved stay hidden.
const SHOWN = { kind: { not: 'order_after_hours' } };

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

  /** A new order or booking: whoever takes orders at the shop, the technician on it, and every admin (BR-108). */
  async notifyNewWork(providerId: string, kind: string, body: string, resourceId: string, tx: Tx, technicianId?: string) {
    const [shop, members, admins] = await Promise.all([
      tx.providers.findUniqueOrThrow({ where: { id: providerId }, select: { name: true } }),
      tx.provider_members.findMany({
        where: { provider_id: providerId, active: true }, select: { user_id: true, member_role: true, technician_active: true },
      }),
      tx.users.findMany({ where: { roles: { has: 'admin' }, status: 'active' }, select: { id: true } }),
    ]);
    const crew = members.filter(m => !technicianId || m.user_id === technicianId || m.member_role !== 'staff' || !m.technician_active).map(m => m.user_id);
    await tx.notifications.createMany({ data: [
      ...crew.map(id => ({ user_id: id, kind, body, resource_id: resourceId })),
      ...admins.filter(a => !crew.includes(a.id)).map(a => ({ user_id: a.id, kind, body: `${shop.name}: ${body}`, resource_id: resourceId })),
    ] });
  }

  async notifyAdmins(kind: string, body: string, resourceId: string, tx: Tx) {
    const admins = await tx.users.findMany({
      where: { roles: { has: 'admin' }, status: 'active' }, select: { id: true },
    });
    await tx.notifications.createMany({
      data: admins.map(a => ({ user_id: a.id, kind, body, resource_id: resourceId })),
    });
  }

  async list(userId: string, query: NotificationsQueryDto) {
    const items = await this.db.notifications.findMany({
      where: { user_id: userId, ...SHOWN, ...(query.unreadOnly ? { read_at: null } : {}) },
      orderBy: { created_at: 'desc' },
      take: query.limit,
    });
    const unreadCount = await this.db.notifications.count({ where: { user_id: userId, ...SHOWN, read_at: null } });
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
