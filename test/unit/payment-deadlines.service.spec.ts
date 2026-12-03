import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaymentDeadlinesService, deadlineOptIn } from '../../src/payments/payment-deadlines.service.js';
import { expireVerifiedTestCheckout } from '../../src/payments/paymongo-client.js';
vi.mock('../../src/payments/paymongo-client.js', () => ({ expireVerifiedTestCheckout: vi.fn() }));
const id = '11111111-1111-4111-8111-111111111111';
function setup(overrides = {}) {
  const row = { id, customerUserId: 'customer', bookingStatus: 'AWAITING_PAYMENT', salesChannel: 'ONLINE', paymentDueAt: new Date(0), paymentPolicySnapshot: { automaticCancellationEnabled: true }, cancellation: null, assignmentRequest: null, assignments: [], paymongoCheckout: null, payments: [], ...overrides };
  const tx = { $queryRaw: vi.fn(), booking: { findMany: vi.fn().mockResolvedValue([{ id }]), findUnique: vi.fn().mockResolvedValue(row), update: vi.fn() }, bookingCancellation: { create: vi.fn() }, bookingTransition: { create: vi.fn() }, userProfile: { findMany: vi.fn().mockResolvedValue([]) }, notification: { createMany: vi.fn() }, payment: { update: vi.fn() }, paymentAudit: { findUnique: vi.fn() } };
  const prisma = { ...tx, $transaction: vi.fn(async (work: (tx: unknown) => unknown) => work(tx)) };
  const reconcileDeadlineSession = vi.fn();
  return { row, tx, prisma, reconcileDeadlineSession, service: new PaymentDeadlinesService(prisma as never, { reconcileDeadlineSession } as never) };
}
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });
describe('Stored payment deadline worker', () => {
  it('defaults to a bounded dry run without provider calls or writes', async () => {
    const { service, prisma } = setup();
    expect(await service.process()).toMatchObject({ scanned: 1, dryRun: true, cancelled: 0 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(expireVerifiedTestCheckout).not.toHaveBeenCalled();
    await expect(service.process(101)).rejects.toMatchObject({ status: 400 });
    await expect(service.process(20, false, 'bad')).rejects.toMatchObject({ status: 400 });
  });
  it('requires the server execution gate', async () => {
    vi.stubEnv('PAYMENT_DEADLINE_WORKER_ENABLED', 'false');
    const { service, tx } = setup();
    await expect(service.process(20, true)).rejects.toMatchObject({ status: 400 });
    expect(tx.booking.findMany).not.toHaveBeenCalled();
  });
  it('keeps legacy snapshots and opted-out bookings unchanged', async () => {
    vi.stubEnv('PAYMENT_DEADLINE_WORKER_ENABLED', 'true');
    for (const snapshot of [null, {}, [], { automaticCancellationEnabled: false }, { automaticCancellationEnabled: 'true' }]) {
      expect(deadlineOptIn(snapshot)).toBe(false);
      const { service, prisma } = setup({ paymentPolicySnapshot: snapshot });
      expect(await service.process(20, true)).toMatchObject({ skipped: 1, cancelled: 0 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    }
  });
  it('records system cancellation without impersonating a customer', async () => {
    vi.stubEnv('PAYMENT_DEADLINE_WORKER_ENABLED', 'true');
    const { service, tx } = setup();
    expect(await service.process(20, true)).toMatchObject({ cancelled: 1, errors: 0 });
    const data = tx.bookingCancellation.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ actorSource: 'SYSTEM', cancellationCategory: 'PAYMENT_DEADLINE', penaltyAmount: '0.00' });
    expect(data.requestedByUserId).toBeUndefined();
    expect(tx.bookingTransition.create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorSource: 'SYSTEM', nextState: 'CANCELLED' }) });
    expect(tx.notification.createMany).toHaveBeenCalledOnce();
  });
  it('keeps paid, manual, unmatched and ongoing payment evidence in review', async () => {
    vi.stubEnv('PAYMENT_DEADLINE_WORKER_ENABLED', 'true');
    for (const payment of [{ paymentStatus: 'PAID', paidAt: new Date() }, { paymentStatus: 'PENDING', paidAt: null, provider: 'manual' }, { paymentStatus: 'PROCESSING', paidAt: null, provider: 'paymongo:test', providerReference: 'cs_test', paymentChannel: 'ONLINE' }]) {
      const { service, prisma } = setup({ paymongoCheckout: { sessionId: 'cs_test' }, payments: [payment] });
      expect(await service.process(20, true)).toMatchObject({ review: 1, cancelled: 0 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    }
    expect(expireVerifiedTestCheckout).not.toHaveBeenCalled();
  });
  it('does not cancel when provider expiry is uncertain and checks a paid race', async () => {
    vi.stubEnv('PAYMENT_DEADLINE_WORKER_ENABLED', 'true');
    vi.mocked(expireVerifiedTestCheckout).mockRejectedValue(new Error('uncertain'));
    const { service, prisma, reconcileDeadlineSession } = setup({ paymongoCheckout: { sessionId: 'cs_test' }, payments: [{ paymentStatus: 'PENDING', paidAt: null, provider: 'paymongo:test', providerReference: 'cs_test', paymentChannel: 'ONLINE' }] });
    expect(await service.process(20, true)).toMatchObject({ review: 1, cancelled: 0 });
    expect(reconcileDeadlineSession).toHaveBeenCalledWith('cs_test');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('rechecks state under the booking lock after provider expiry', async () => {
    vi.stubEnv('PAYMENT_DEADLINE_WORKER_ENABLED', 'true');
    vi.mocked(expireVerifiedTestCheckout).mockResolvedValue(undefined as never);
    const { service, tx, row } = setup({ paymongoCheckout: { sessionId: 'cs_test' }, payments: [{ paymentStatus: 'PENDING', paidAt: null, provider: 'paymongo:test', providerReference: 'cs_test', paymentChannel: 'ONLINE' }] });
    tx.booking.findUnique.mockResolvedValueOnce(row).mockResolvedValueOnce({ ...row, bookingStatus: 'CANCELLED' });
    expect(await service.process(20, true)).toMatchObject({ skipped: 1, cancelled: 0 });
    expect(tx.bookingCancellation.create).not.toHaveBeenCalled();
  });
  it('returns a continuation cursor without exceeding the batch', async () => {
    const { service, tx } = setup();
    tx.booking.findMany.mockResolvedValue([{ id }, { id: '22222222-2222-4222-8222-222222222222' }]);
    expect(await service.process(1)).toMatchObject({ scanned: 1, nextCursor: id });
  });
});
