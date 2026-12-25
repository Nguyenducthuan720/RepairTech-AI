import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.module';
import { Tx } from '../../middleware/transaction.helper';
import { NotificationsQueryDto } from './notifications.dto';

@Injectable()
export class NotificationsService {
  constructor(private readonly db: PrismaService) {}

  async notify(userId: string, kind: string, body: string, resourceId?: string, tx: Tx = this.db) {
    return tx.notifications.create({
      data: { user_id: userId, kind, body, resource_id: resourceId ?? null },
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
