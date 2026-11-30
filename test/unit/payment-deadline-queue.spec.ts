import { describe, expect, it, vi } from 'vitest';
import { PaymentsService } from '../../src/payments/payments.service.js';

describe('Overdue payment support queue', () => {
  function setup() {
    const tx = { $queryRaw: vi.fn(), userProfile: { findUnique: vi.fn().mockResolvedValue({ role: 'ADMIN', accountStatus: 'ACTIVE', staff: null }) }, booking: { findMany: vi.fn().mockResolvedValue([]) } };
    return { tx, service: new PaymentsService({ $transaction: (work: (client: typeof tx) => unknown) => work(tx) } as never, {} as never) };
  }
  it('rejects stale Driver-linked operator identity before reading bookings', async () => {
    const { tx, service } = setup(); tx.userProfile.findUnique.mockResolvedValue({ role: 'ADMIN', accountStatus: 'ACTIVE', staff: { driver: {} } });
    await expect(service.overdue('actor', { limit: 20 })).rejects.toMatchObject({ status: 403 });
    expect(tx.booking.findMany).not.toHaveBeenCalled();
  });
  it('uses stored deadlines and preserves paid evidence as review-only', async () => {
    const { tx, service } = setup();
    tx.booking.findMany.mockResolvedValue([{ id: 'booking', paymentDueAt: new Date(0), startDatetime: new Date('2099-01-01'), salesChannel: 'ONLINE', paymongoCheckout: { sessionId: null }, payments: [{ paymentStatus: 'PAID', paidAt: new Date() }], assignmentRequest: null }]);
    const result = await service.overdue('actor', { limit: 20 });
    expect(tx.booking.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { bookingStatus: 'AWAITING_PAYMENT', paymentDueAt: { lte: expect.any(Date) } }, take: 21 }));
    expect(result.items[0]).toMatchObject({ providerReview: 'AMBIGUOUS_SESSION', requiresFinancialReview: true, allocationReviewRequired: false });
  });
});
