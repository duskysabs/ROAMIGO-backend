import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ListNotificationsDto } from './dto/list-notifications.dto.js';
import { notificationActionUrl } from './notification-links.js';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(recipientUserId: string, query: ListNotificationsDto) {
    const now = new Date();
    const where: Prisma.NotificationWhereInput = {
      recipientUserId,
      ...this.unexpired(now),
      notificationType: query.type,
      isRead: query.status === undefined ? undefined : query.status === 'read',
    };
    const rows = await this.prisma.notification.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const items = rows.slice(0, query.limit).map(row => {
      const actionUrl = notificationActionUrl(row.actionUrl);
      return actionUrl === row.actionUrl ? row : { ...row, actionUrl };
    });
    return {
      items,
      nextCursor: rows.length > query.limit ? items.at(-1)?.id ?? null : null,
    };
  }

  async unreadCount(recipientUserId: string) {
    const count = await this.prisma.notification.count({
      where: { recipientUserId, isRead: false, ...this.unexpired(new Date()) },
    });
    return { count };
  }

  async markRead(recipientUserId: string, notificationId: string) {
    const now = new Date();
    const where: Prisma.NotificationWhereInput = {
      id: notificationId,
      recipientUserId,
      ...this.unexpired(now),
    };
    const existing = await this.prisma.notification.findFirst({ where });
    if (!existing) throw new NotFoundException('Notification not found');
    if (!existing.isRead) {
      await this.prisma.notification.updateMany({
        where: { ...where, isRead: false },
        data: { isRead: true, readAt: now },
      });
    }
    const notification = await this.prisma.notification.findFirst({ where });
    if (!notification) throw new NotFoundException('Notification not found');
    const actionUrl = notificationActionUrl(notification.actionUrl);
    return actionUrl === notification.actionUrl ? notification : { ...notification, actionUrl };
  }

  async markAllRead(recipientUserId: string) {
    const now = new Date();
    const result = await this.prisma.notification.updateMany({
      where: {
        recipientUserId,
        isRead: false,
        createdAt: { lte: now },
        ...this.unexpired(now),
      },
      data: { isRead: true, readAt: now },
    });
    return { updatedCount: result.count };
  }

  private unexpired(now: Date): Prisma.NotificationWhereInput {
    return { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
  }
}
