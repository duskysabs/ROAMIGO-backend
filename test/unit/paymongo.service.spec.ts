import { createHmac } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../src/generated/prisma/client.js';
import { AccountStatus, BookingSalesChannel, BookingStatus, PaymentChannel, PaymentMethod, PaymentStatus, UserRole } from '../../src/generated/prisma/enums.js';
import { PaymongoService } from '../../src/payments/paymongo.service.js';
import { createTestCheckout, expireVerifiedTestCheckout, getVerifiedTestPayment, PaymongoRejectedRequest } from '../../src/payments/paymongo-client.js';

vi.mock('../../src/payments/paymongo-client.js', () => ({
  testSecretKey: vi.fn(() => 'sk_test_example'),
  createTestCheckout: vi.fn(),
  getVerifiedTestPayment: vi.fn(),
  expireVerifiedTestCheckout: vi.fn(),
  PaymongoRejectedRequest: class extends Error {},
}));

describe('PayMongo booking payment workflow', () => {
  const booking = { id: 'booking-id', customerUserId: 'customer-id', bookingStatus: BookingStatus.AWAITING_PAYMENT, salesChannel: BookingSalesChannel.ONLINE, finalQuotedPrice: new Prisma.Decimal('1200.00') };
  const payment = { id: 'payment-id', bookingId: booking.id, paymentChannel: PaymentChannel.ONLINE, paymentMethod: PaymentMethod.OTHER, paymentStatus: PaymentStatus.PENDING, amount: booking.finalQuotedPrice, booking };
  const tx = {
    $queryRaw: vi.fn(),
    userProfile: { findUnique: vi.fn() },
    booking: { findFirst: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn() },
    paymongoCheckout: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), deleteMany: vi.fn() },
    paymongoWebhookEvent: { findUnique: vi.fn(), create: vi.fn() },
    payment: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    paymentAudit: { findUnique: vi.fn(), create: vi.fn() },
    bookingTransition: { create: vi.fn() }, assignmentRequest: { create: vi.fn(), findUnique: vi.fn() },
    bookingAssignment: { findFirst: vi.fn() },
  };
  const prisma = { ...tx, $transaction: vi.fn((fn: (client: typeof tx) => unknown) => fn(tx)) };
  const assignments = { process: vi.fn().mockResolvedValue({ status: 'PENDING' }) };
  const service = new PaymongoService(prisma as never, assignments as never);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('PAYMONGO_TEST_SUCCESS_URL', 'https://example.com/success');
    vi.stubEnv('PAYMONGO_TEST_CANCEL_URL', 'https://example.com/cancel');
    vi.stubEnv('PAYMONGO_TEST_WEBHOOK_SECRET', 'whsk_test_example');
    tx.booking.findFirst.mockResolvedValue(booking);
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.CUSTOMER, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.booking.findUniqueOrThrow.mockResolvedValue(booking);
    tx.paymongoCheckout.findUnique.mockResolvedValue(null);
    tx.payment.findFirst.mockResolvedValue(null);
    tx.paymongoWebhookEvent.findUnique.mockResolvedValue(null);
    tx.payment.findUnique.mockResolvedValue(payment);
    tx.paymentAudit.findUnique.mockResolvedValue(null);
    tx.assignmentRequest.findUnique.mockResolvedValue(null);
    tx.bookingAssignment.findFirst.mockResolvedValue(null);
    vi.mocked(expireVerifiedTestCheckout).mockResolvedValue(undefined);
    vi.mocked(createTestCheckout).mockResolvedValue({ sessionId: 'cs_123', checkoutUrl: 'https://checkout.paymongo.com/cs_123' });
    vi.mocked(getVerifiedTestPayment).mockResolvedValue({ amountCentavos: 120000, currency: 'PHP' });
  });

  it('enriches a paid record from verified source without changing its financial outcome or allocating again', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    tx.payment.findUnique.mockResolvedValue({ ...payment, paymentStatus: PaymentStatus.PAID });
    vi.mocked(getVerifiedTestPayment).mockResolvedValue({ amountCentavos: 120000, currency: 'PHP', method: { category: PaymentMethod.E_WALLET, source: 'gcash' } });
    await service.reconcile('operator', booking.id, 'Verify recorded method');
    expect(tx.payment.update).toHaveBeenCalledExactlyOnceWith({ where: { id: payment.id }, data: { paymentMethod: PaymentMethod.E_WALLET } });
    expect(tx.paymentAudit.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'METHOD_VERIFIED', actorSource: 'SYSTEM', previousState: PaymentStatus.PAID, nextState: PaymentStatus.PAID, reason: 'PayMongo test payment source independently verified: gcash' }) });
    expect(tx.booking.update).not.toHaveBeenCalled();
    expect(tx.assignmentRequest.create).not.toHaveBeenCalled();
    expect(assignments.process).not.toHaveBeenCalled();
  });

  it('does not replace conflicting category or wallet evidence', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    vi.mocked(getVerifiedTestPayment).mockResolvedValue({ amountCentavos: 120000, currency: 'PHP', method: { category: PaymentMethod.E_WALLET, source: 'gcash' } });
    tx.payment.findUnique.mockResolvedValue({ ...payment, paymentMethod: PaymentMethod.CARD });
    await expect(service.reconcile('operator', booking.id, 'Verify recorded method')).rejects.toThrow('method conflicts');
    tx.payment.findUnique.mockResolvedValue({ ...payment, paymentMethod: PaymentMethod.E_WALLET });
    tx.paymentAudit.findUnique.mockResolvedValue({ reason: 'PayMongo test payment source independently verified: paymaya' });
    await expect(service.reconcile('operator', booking.id, 'Verify recorded method')).rejects.toThrow('source conflicts');
    expect(tx.payment.update).not.toHaveBeenCalled();
    expect(tx.paymentAudit.create).not.toHaveBeenCalled();
  });

  it('replays verified method evidence without another method audit or allocation', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    tx.payment.findUnique.mockResolvedValue({ ...payment, paymentMethod: PaymentMethod.CARD, paymentStatus: PaymentStatus.PAID });
    vi.mocked(getVerifiedTestPayment).mockResolvedValue({ amountCentavos: 120000, currency: 'PHP', method: { category: PaymentMethod.CARD, source: 'card' } });
    tx.paymentAudit.findUnique.mockImplementation(async ({ where }) => where.paymentId_action.action === 'METHOD_VERIFIED'
      ? { reason: 'PayMongo test payment source independently verified: card' } : { reason: 'Already reconciled' });
    await service.reconcile('operator', booking.id, 'Verify recorded method');
    expect(tx.payment.update).not.toHaveBeenCalled();
    expect(tx.paymentAudit.create).not.toHaveBeenCalled();
    expect(assignments.process).not.toHaveBeenCalled();
  });

  it('keeps checkout private to the owning customer', async () => {
    tx.booking.findFirst.mockResolvedValue(null);
    await expect(service.createCheckout('other-customer', booking.id)).rejects.toBeInstanceOf(NotFoundException);
    expect(createTestCheckout).not.toHaveBeenCalled();
  });

  it('requires an eligible operator before expiry provider work', async () => {
    await expect(service.expireCheckout('customer', booking.id, 'Close unpaid session')).rejects.toMatchObject({ status: 403 });
    expect(expireVerifiedTestCheckout).not.toHaveBeenCalled();
  });

  it('records verified expiry without cancelling or deleting checkout evidence', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    await expect(service.expireCheckout('operator', booking.id, ' Close unpaid session ')).resolves.toEqual({ expired: true, bookingCancelled: false });
    expect(expireVerifiedTestCheckout).toHaveBeenCalledWith('cs_123');
    expect(tx.payment.update).toHaveBeenCalledWith({ where: { id: payment.id }, data: { paymentStatus: PaymentStatus.EXPIRED, audits: { create: expect.objectContaining({ action: 'CHECKOUT_EXPIRED', actorUserId: 'operator', reason: 'Close unpaid session' }) } } });
    expect(tx.booking.update).not.toHaveBeenCalled();
    expect(tx.paymongoCheckout.deleteMany).not.toHaveBeenCalled();
  });

  it('keeps local payment pending after provider refusal or uncertainty', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    vi.mocked(expireVerifiedTestCheckout).mockRejectedValueOnce(new Error('Uncertain expiry'));
    await expect(service.expireCheckout('operator', booking.id, 'Close unpaid session')).rejects.toThrow('Uncertain expiry');
    expect(tx.payment.update).not.toHaveBeenCalled();
  });

  it('does not overwrite a payment settled while provider expiry was in progress', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    tx.payment.findUnique.mockResolvedValueOnce(payment).mockResolvedValueOnce({ ...payment, paymentStatus: PaymentStatus.PAID });
    await expect(service.expireCheckout('operator', booking.id, 'Close unpaid session')).rejects.toMatchObject({ status: 409 });
    expect(tx.payment.update).not.toHaveBeenCalled();
  });

  it('refuses expiry after payment or allocation and rechecks actor after provider work', async () => {
    const admin = { role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null };
    tx.userProfile.findUnique.mockResolvedValue(admin);
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    tx.assignmentRequest.findUnique.mockResolvedValueOnce({ bookingId: booking.id });
    await expect(service.expireCheckout('operator', booking.id, 'Close unpaid session')).rejects.toMatchObject({ status: 409 });
    expect(expireVerifiedTestCheckout).not.toHaveBeenCalled();
    tx.userProfile.findUnique.mockResolvedValueOnce(admin).mockResolvedValueOnce(null);
    await expect(service.expireCheckout('operator', booking.id, 'Close unpaid session')).rejects.toMatchObject({ status: 403 });
    expect(tx.payment.update).not.toHaveBeenCalled();
  });

  it('replays recorded expiry without another audit and never reopens its checkout URL', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123', checkoutUrl: 'https://checkout.paymongo.com/example' });
    tx.payment.findUnique.mockResolvedValue({ ...payment, paymentStatus: PaymentStatus.EXPIRED });
    tx.paymentAudit.findUnique.mockResolvedValue({ action: 'CHECKOUT_EXPIRED' });
    await service.expireCheckout('operator', booking.id, 'Replay expiry');
    expect(tx.payment.update).not.toHaveBeenCalled();
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.CUSTOMER, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.payment.findFirst.mockResolvedValueOnce({ id: payment.id });
    await expect(service.createCheckout('customer', booking.id)).rejects.toMatchObject({ status: 409 });
    expect(createTestCheckout).not.toHaveBeenCalled();
  });

  it('blocks opening or resuming checkout at the immutable booking deadline', async () => {
    tx.booking.findFirst.mockResolvedValue({ ...booking, paymentDueAt: new Date(0) });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123', checkoutUrl: 'https://checkout.paymongo.com/example' });
    await expect(service.createCheckout(booking.customerUserId, booking.id)).rejects.toMatchObject({ status: 409 });
    expect(createTestCheckout).not.toHaveBeenCalled();
    expect(tx.paymongoCheckout.create).not.toHaveBeenCalled();
    expect(tx.payment.update).not.toHaveBeenCalled();
  });

  it('preserves verified funds after the deadline without automatic assignment', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    tx.payment.findUnique.mockResolvedValue({ ...payment, booking: { ...booking, paymentDueAt: new Date(0) } });
    await service.reconcile('operator', booking.id, 'Late confirmation review');
    expect(tx.payment.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ paymentStatus: PaymentStatus.PAID }) }));
    expect(tx.assignmentRequest.create).not.toHaveBeenCalled();
    expect(tx.booking.update).not.toHaveBeenCalled();
  });

  it('denies ineligible reconciliation before provider work', async () => {
    for (const actor of [null, { role: UserRole.CUSTOMER, accountStatus: AccountStatus.ACTIVE },
      { role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: { driver: {} } },
      { role: UserRole.STAFF, accountStatus: AccountStatus.ACTIVE, staff: { employmentStatus: 'INACTIVE' } }]) {
      tx.userProfile.findUnique.mockResolvedValue(actor);
      await expect(service.reconcile('operator', booking.id, 'Missing callback')).rejects.toMatchObject({ status: 403 });
    }
    expect(getVerifiedTestPayment).not.toHaveBeenCalled();
  });

  it('reconciles a stored paid checkout with separate operator and SYSTEM evidence', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    await expect(service.reconcile('operator', booking.id, ' Missing callback ')).resolves.toEqual({ reconciled: true });
    expect(getVerifiedTestPayment).toHaveBeenCalledWith('cs_123');
    expect(tx.paymentAudit.create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorUserId: 'operator', actorSource: 'USER', action: 'RECONCILED', reason: 'Missing callback' }) });
    expect(tx.payment.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ audits: { create: expect.objectContaining({ actorSource: 'SYSTEM' }) } }) }));
    expect(tx.paymongoWebhookEvent.create).not.toHaveBeenCalled();
    expect(tx.assignmentRequest.create).toHaveBeenCalledTimes(1);
  });

  it('does not invent a session for an ambiguous preparation', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: null });
    await expect(service.reconcile('operator', booking.id, 'Missing callback')).rejects.toMatchObject({ status: 409 });
    expect(getVerifiedTestPayment).not.toHaveBeenCalled();
    expect(createTestCheckout).not.toHaveBeenCalled();
  });

  it('rechecks operator eligibility after provider retrieval', async () => {
    tx.userProfile.findUnique.mockResolvedValueOnce({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null }).mockResolvedValueOnce(null);
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    await expect(service.reconcile('operator', booking.id, 'Missing callback')).rejects.toMatchObject({ status: 403 });
    expect(tx.payment.update).not.toHaveBeenCalled();
    expect(tx.paymentAudit.create).not.toHaveBeenCalled();
  });

  it('refuses unverified or mismatched reconciliation without posting evidence', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    vi.mocked(getVerifiedTestPayment).mockRejectedValueOnce(new Error('Provider unavailable'));
    await expect(service.reconcile('operator', booking.id, 'Missing callback')).rejects.toThrow('Provider unavailable');
    vi.mocked(getVerifiedTestPayment).mockResolvedValueOnce({ amountCentavos: 1, currency: 'PHP' });
    await expect(service.reconcile('operator', booking.id, 'Missing callback')).rejects.toMatchObject({ status: 409 });
    expect(tx.payment.update).not.toHaveBeenCalled();
    expect(tx.paymentAudit.create).not.toHaveBeenCalled();
  });

  it('keeps reconciliation retries free of duplicate audits and handoffs', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    tx.payment.findUnique.mockResolvedValue({ ...payment, paymentStatus: PaymentStatus.PAID });
    tx.paymentAudit.findUnique.mockResolvedValue({ action: 'RECONCILED' });
    await service.reconcile('operator', booking.id, 'Repeated recovery');
    expect(tx.paymentAudit.create).not.toHaveBeenCalled();
    expect(tx.payment.update).not.toHaveBeenCalled();
    expect(assignments.process).not.toHaveBeenCalled();
  });

  it('preserves late payment for review without assigning a resolved booking', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    tx.payment.findUnique.mockResolvedValue({ ...payment, booking: { ...booking, bookingStatus: BookingStatus.CANCELLED } });
    await service.reconcile('operator', booking.id, 'Late callback review');
    expect(tx.payment.update).toHaveBeenCalled();
    expect(tx.booking.update).not.toHaveBeenCalled();
    expect(tx.assignmentRequest.create).not.toHaveBeenCalled();
  });

  it('denies stale Driver-linked Customer access at the data boundary before provider work', async () => {
    tx.userProfile.findUnique.mockResolvedValue({ role: UserRole.CUSTOMER, accountStatus: AccountStatus.ACTIVE, staff: { driver: {} } });
    await expect(service.createCheckout(booking.customerUserId, booking.id)).rejects.toMatchObject({ status: 403 });
    expect(createTestCheckout).not.toHaveBeenCalled();
  });

  it('requires an online booking without an active payment', async () => {
    tx.booking.findFirst.mockResolvedValueOnce({ ...booking, salesChannel: BookingSalesChannel.FACE_TO_FACE });
    await expect(service.createCheckout(booking.customerUserId, booking.id)).rejects.toBeInstanceOf(ConflictException);
    expect(createTestCheckout).not.toHaveBeenCalled();

    tx.payment.findFirst.mockResolvedValueOnce({ id: 'manual-payment' });
    await expect(service.createCheckout(booking.customerUserId, booking.id)).rejects.toBeInstanceOf(ConflictException);
    expect(createTestCheckout).not.toHaveBeenCalled();
  });

  it('reserves one checkout before contacting PayMongo and records the pending payment', async () => {
    await service.createCheckout(booking.customerUserId, booking.id);
    expect(tx.paymongoCheckout.create.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(createTestCheckout).mock.invocationCallOrder[0]!);
    expect(createTestCheckout).toHaveBeenCalledWith(expect.objectContaining({ amountCentavos: 120000, bookingId: booking.id }));
    expect(tx.payment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ paymentStatus: PaymentStatus.PENDING, providerReference: 'cs_123' }) });
  });

  it('clears a reservation after PayMongo definitively rejects the request', async () => {
    vi.mocked(createTestCheckout).mockRejectedValue(new PaymongoRejectedRequest('rejected'));
    await expect(service.createCheckout(booking.customerUserId, booking.id)).rejects.toThrow('rejected');
    expect(tx.paymongoCheckout.deleteMany).toHaveBeenCalledWith({ where: { bookingId: booking.id, sessionId: null } });
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  it('verifies a signed paid event and commits payment before assignment', async () => {
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    const payload = Buffer.from(JSON.stringify({ data: { id: 'evt_123', attributes: {
      type: 'checkout_session.payment.paid', livemode: false, data: { id: 'cs_123' },
    } } }));
    const timestamp = Math.floor(Date.now() / 1000);
    const digest = createHmac('sha256', 'whsk_test_example').update(`${timestamp}.`).update(payload).digest('hex');
    await service.acceptWebhook(`t=${timestamp},te=${digest},li=`, payload);
    expect(tx.payment.update).toHaveBeenCalledWith({ where: { id: payment.id }, data: expect.objectContaining({ paymentStatus: PaymentStatus.PAID }) });
    expect(tx.payment.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ audits: { create: expect.objectContaining({ actorSource: 'SYSTEM' }) } }) }));
    expect(tx.assignmentRequest.create).toHaveBeenCalledWith({ data: { bookingId: booking.id, actorUserId: booking.customerUserId } });
    expect(assignments.process.mock.invocationCallOrder[0]).toBeGreaterThan(tx.assignmentRequest.create.mock.invocationCallOrder[0]!);
  });

  it('refuses a mismatched paid amount without changing the booking', async () => {
    tx.paymongoCheckout.findUnique.mockResolvedValue({ bookingId: booking.id, sessionId: 'cs_123' });
    vi.mocked(getVerifiedTestPayment).mockResolvedValue({ amountCentavos: 60000, currency: 'PHP' });
    const payload = Buffer.from(JSON.stringify({ data: { id: 'evt_123', attributes: {
      type: 'checkout_session.payment.paid', livemode: false, data: { id: 'cs_123' },
    } } }));
    const timestamp = Math.floor(Date.now() / 1000);
    const digest = createHmac('sha256', 'whsk_test_example').update(`${timestamp}.`).update(payload).digest('hex');
    await expect(service.acceptWebhook(`t=${timestamp},te=${digest},li=`, payload)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.payment.update).not.toHaveBeenCalled();
    expect(assignments.process).not.toHaveBeenCalled();
  });
});
