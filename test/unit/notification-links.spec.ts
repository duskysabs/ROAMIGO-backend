import { describe, expect, it, vi } from 'vitest';
import { notificationActionUrl } from '../../src/notifications/notification-links.js';
import { NotificationsService } from '../../src/notifications/notifications.service.js';

const id = '00000000-0000-4000-8000-000000000031';
describe('Customer notification destinations', () => {
  it('adapts legacy booking links to the owned Customer route', () => {
    expect(notificationActionUrl(`/bookings/${id}`)).toBe(`/my-bookings/${id}`);
    for (const value of [null, `/my-bookings/${id}`, `/staff/bookings/${id}?review=1`, `/driver/assignments/${id}`, '/accounting/payments', '//outside.example', '/bookings/not-a-booking', `/bookings/${id}/other`]) {
      expect(notificationActionUrl(value)).toBe(value);
    }
  });

  it('returns adapted legacy links in the owned inbox without rewriting stored rows', async () => {
    const original = { id, actionUrl: `/bookings/${id}`, recipientUserId: 'customer' };
    const prisma = { notification: { findMany: vi.fn().mockResolvedValue([original]) } };
    const result = await new NotificationsService(prisma as never).list('customer', { limit: 20 });
    expect(result.items[0].actionUrl).toBe(`/my-bookings/${id}`);
    expect(original.actionUrl).toBe(`/bookings/${id}`);
    expect(prisma.notification.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ recipientUserId: 'customer' }) }));
  });

  it('returns the same adapted destination after marking a notification read', async () => {
    const row = { id, actionUrl: `/bookings/${id}`, isRead: true };
    const prisma = { notification: { findFirst: vi.fn().mockResolvedValue(row) } };
    const result = await new NotificationsService(prisma as never).markRead('customer', id);
    expect(result.actionUrl).toBe(`/my-bookings/${id}`);
    expect(row.actionUrl).toBe(`/bookings/${id}`);
  });
});
