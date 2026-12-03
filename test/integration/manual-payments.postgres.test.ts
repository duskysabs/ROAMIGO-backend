import { PaymentDeadlinesService } from '../../src/payments/payment-deadlines.service.js';
import { PaymentPoliciesService } from '../../src/payment-policies/payment-policies.service.js';
import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import { PrismaClient, type Prisma } from '../../src/generated/prisma/client.js';
import { AccountStatus, AssignmentStatus, BookingSalesChannel, BookingStatus, BookingType, DriverStatus, EmploymentStatus, FuelType, PackageStatus, PaymentChannel, PaymentMethod, PaymentStatus, StopType, UserRole, VehicleStatus, VehicleTypeName } from '../../src/generated/prisma/enums.js';
import { AssignmentsService } from '../../src/assignments/assignments.service.js';
import { PaymentsService } from '../../src/payments/payments.service.js';
import { UnpaidCancellationsService } from '../../src/bookings/unpaid-cancellations.service.js';
import { BookingsService } from '../../src/bookings/bookings.service.js';
import { TourPackagesService } from '../../src/tour-packages/tour-packages.service.js';
import { VehicleTypesService } from '../../src/vehicle-types/vehicle-types.service.js';
import { PricingConfigurationsService } from '../../src/pricing/pricing-configurations.service.js';
import { BookingOptionsService } from '../../src/booking-options/booking-options.service.js';
import { DriverService } from '../../src/driver/driver.service.js';
import { TurnaroundService } from '../../src/driver/turnaround.service.js';
import { TurnaroundItem } from '../../src/driver/dto/turnaround.dto.js';
import { BookingCommandAuditService } from '../../src/booking-audit/booking-command-audit.service.js';
import { BookingTransitionConflict } from '../../src/bookings/booking-transition.policy.js';
import { BookingReviewsService } from '../../src/bookings/booking-reviews.service.js';
import { BookingReviewDecision } from '../../src/bookings/dto/booking-review-decision.dto.js';
import { PaymongoService } from '../../src/payments/paymongo.service.js';

const connectionString = process.env.ROAMIGO_TEST_DATABASE_URL;
if (!connectionString || process.env.ROAMIGO_ALLOW_DATABASE_TESTS !== 'yes') {
  throw new Error('Set ROAMIGO_TEST_DATABASE_URL and ROAMIGO_ALLOW_DATABASE_TESTS=yes for the dedicated database suite');
}
const target = new URL(connectionString);
if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || !/^\/[a-zA-Z0-9_]+_test$/.test(target.pathname)) {
  throw new Error('Database tests require a local disposable database with a name ending in _test');
}
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
const assignments = new AssignmentsService(prisma as never);
const payments = new PaymentsService(prisma as never, assignments);
const cancellations = new UnpaidCancellationsService(prisma as never);
const drivers = new DriverService(prisma as never, assignments);
const turnarounds = new TurnaroundService(prisma as never);
const actorUserId = randomUUID();
const customerUserId = randomUUID();
const driverUserId = randomUUID();
const vehicleId = randomUUID();
const driverId = randomUUID();
const marker = randomUUID();
let vehicleTypeId: string;

describe('Manual payments and allocation on isolated Postgres', () => {
  it('retains independent rejection evidence after command rollback and prevents edits or deletion', async () => {
    const audit = new BookingCommandAuditService(prisma as never);
    const actor = randomUUID();
    const reference = randomUUID();
    const before = await prisma.vehicleType.findUniqueOrThrow({ where: { id: vehicleTypeId } });
    const error = await prisma.$transaction(async tx => {
      await tx.vehicleType.update({ where: { id: vehicleTypeId }, data: { isActive: !before.isActive } });
      throw new BookingTransitionConflict(BookingStatus.COMPLETED, BookingStatus.CANCELLED);
    }).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(BookingTransitionConflict);
    await audit.record({ command: 'CANCEL_UNPAID', subject: 'BOOKING' }, actor, reference, error);
    expect((await prisma.vehicleType.findUniqueOrThrow({ where: { id: vehicleTypeId } })).isActive).toBe(before.isActive);
    const rows = await prisma.bookingCommandAttempt.findMany({ where: { actorUserId: actor } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ requestedReference: reference, previousState: BookingStatus.COMPLETED, nextState: BookingStatus.CANCELLED });
    await expect(prisma.bookingCommandAttempt.update({ where: { id: rows[0].id }, data: { reasonCode: 'REWRITTEN' } })).rejects.toThrow();
    await expect(prisma.bookingCommandAttempt.delete({ where: { id: rows[0].id } })).rejects.toThrow();
    await expect(prisma.$executeRaw`TRUNCATE TABLE public.booking_command_attempt`).rejects.toThrow();
    const privileges = await prisma.$queryRaw<Array<{ allowed: boolean }>>`
      SELECT has_table_privilege('anon', 'public.booking_command_attempt', 'SELECT,INSERT,UPDATE,DELETE') AS allowed
      UNION ALL SELECT has_table_privilege('authenticated', 'public.booking_command_attempt', 'SELECT,INSERT,UPDATE,DELETE') AS allowed
    `;
    expect(privileges.map(row => row.allowed)).toEqual([false, false]);
  });

  beforeAll(async () => {
    if (await prisma.userProfile.count()) {
      throw new Error('Use a freshly migrated disposable database without application records');
    }
    for (const [userId, role] of [[actorUserId, UserRole.ADMIN], [customerUserId, UserRole.CUSTOMER], [driverUserId, UserRole.STAFF]] as const) {
      await prisma.authUser.create({ data: { id: userId } });
      await prisma.userProfile.create({ data: {
        userId, role, accountStatus: AccountStatus.ACTIVE, firstName: 'Fixture', lastName: marker,
      } });
    }
    await prisma.staff.create({ data: { userId: actorUserId, employmentStatus: EmploymentStatus.ACTIVE } });
    const type = await prisma.vehicleType.upsert({ where: { vehicleType: VehicleTypeName.VAN }, update: {}, create: { vehicleType: VehicleTypeName.VAN } });
    vehicleTypeId = type.id;
    const staff = await prisma.staff.create({ data: { userId: driverUserId, employmentStatus: EmploymentStatus.ACTIVE } });
    await prisma.driver.create({ data: { id: driverId, staffId: staff.id, licenseNumber: marker, licenseExpiry: new Date('2099-12-31'), driverStatus: DriverStatus.AVAILABLE } });
    await prisma.vehicle.create({ data: {
      id: vehicleId, vehicleTypeId, assignedDriverId: driverId, plateNumber: marker.slice(0, 20), fuelType: FuelType.DIESEL,
      fuelEfficiency: '10.00', vehicleModel: 'Fixture van', passengerCapacity: 10, yearModel: 2026, color: 'White', vehicleStatus: VehicleStatus.AVAILABLE,
    } });
  });
  afterAll(async () => { await prisma.$disconnect(); });

  async function booking(day: number, hour = 8, createdAt = new Date('2098-01-01'), salesChannel: BookingSalesChannel = BookingSalesChannel.FACE_TO_FACE) {
    return prisma.booking.create({ data: {
      customerUserId, vehicleTypeId, salesChannel, bookingType: BookingType.CUSTOM_TRIP,
      startDatetime: new Date(Date.UTC(2099, 0, day, hour)), endDatetime: new Date(Date.UTC(2099, 0, day, hour + 2)),
      passengerCount: 4, bookingStatus: BookingStatus.AWAITING_PAYMENT,
      totalDistanceKm: '10.00', estimatedDurationMinutes: 120, finalQuotedPrice: '1200.00', createdAt,
    } });
  }


  it.each(['OFFER', 'DECISION'] as const)('serializes %s behind review resolution and preserves the accepted state boundary', async operation => {
    const trip = await booking(operation === 'OFFER' ? 27 : 28);
    await prisma.booking.update({ where: { id: trip.id }, data: { bookingStatus: BookingStatus.BOOKING_REVIEW } });
    const initialOffer = { expectedVersion: 0, customerTerms: 'Synthetic customer terms', vehicleModel: 'Synthetic van', plateNumber: 'TEST-REVIEW', vehicleProvider: 'Original synthetic provider', driverName: 'Synthetic Driver', driverContact: 'Synthetic contact', agreedCost: 1000 };
    await new BookingReviewsService(prisma as never).manageClaim(actorUserId, trip.id, 'claim', 0);
    await new BookingReviewsService(prisma as never).recordOutsourcedDetails(actorUserId, trip.id, initialOffer);
    const notificationCount = await prisma.notification.count();
    const applicationName = `review-race-${randomUUID()}`;
    const workerUrl = new URL(connectionString!); workerUrl.searchParams.set('application_name', applicationName);
    const worker = new PrismaClient({ adapter: new PrismaPg({ connectionString: workerUrl.toString() }) });
    const reviews = new BookingReviewsService(worker as never);
    const blocker = new Client({ connectionString });
    let pending: Promise<{ status: string; error?: unknown }> | undefined;
    let settled = false;
    try {
      await blocker.connect(); await blocker.query('BEGIN');
      await blocker.query('SELECT booking_id FROM public.booking WHERE booking_id=$1 FOR UPDATE', [trip.id]);
      await blocker.query('UPDATE public.booking SET booking_status=\'REJECTED\' WHERE booking_id=$1', [trip.id]);
      const command = operation === 'OFFER'
        ? reviews.recordOutsourcedDetails(actorUserId, trip.id, { ...initialOffer, vehicleProvider: 'Changed synthetic provider' })
        : reviews.decide(customerUserId, trip.id, { decision: BookingReviewDecision.APPROVE, offerVersion: 1 });
      pending = command.then(() => ({ status: 'success' }), error => ({ status: 'rejected', error })).finally(() => { settled = true; });
      let waiting = false;
      const deadline = Date.now() + 3000;
      while (!waiting && !settled && Date.now() < deadline) {
        const rows = await prisma.$queryRaw<Array<{ waiting: boolean }>>`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = ${applicationName} AND wait_event_type = 'Lock') AS waiting
        `;
        waiting = rows[0].waiting;
        if (!waiting && !settled) await new Promise(resolve => setTimeout(resolve, 20));
      }
      expect(waiting).toBe(true);
      await blocker.query('COMMIT');
      expect(await pending).toMatchObject({ status: 'rejected', error: { status: 400 } });
      expect((await prisma.booking.findUniqueOrThrow({ where: { id: trip.id } })).bookingStatus).toBe(BookingStatus.REJECTED);
      expect((await prisma.outsourcedDetails.findUniqueOrThrow({ where: { bookingId: trip.id } })).vehicleProvider).toBe(initialOffer.vehicleProvider);
      expect(await prisma.bookingTransition.count({ where: { bookingId: trip.id } })).toBe(0);
      expect(await prisma.notification.count()).toBe(notificationCount);
      expect(await prisma.bookingAssignment.count({ where: { bookingId: trip.id } })).toBe(0);
    } finally {
      await blocker.query('ROLLBACK').catch(() => undefined); await blocker.end();
      if (pending) await pending;
      await worker.$disconnect();
    }
  }, 15_000);

  it('serializes offer revisions, binds consent to the latest version and preserves history', async () => {
    const trip = await booking(29);
    await prisma.booking.update({ where: { id: trip.id }, data: { bookingStatus: BookingStatus.BOOKING_REVIEW } });
    const reviews = new BookingReviewsService(prisma as never);
    const offer = { expectedVersion: 0, customerTerms: 'Synthetic pickup included', vehicleModel: 'Synthetic van', plateNumber: 'REVIEW-TEST', vehicleProvider: 'Synthetic provider', driverName: 'Synthetic Driver', driverContact: 'Synthetic contact', agreedCost: 1000 };
    await reviews.manageClaim(actorUserId, trip.id, 'claim', 0);
    await reviews.recordOutsourcedDetails(actorUserId, trip.id, offer);
    const results = await Promise.allSettled([
      reviews.recordOutsourcedDetails(actorUserId, trip.id, { ...offer, expectedVersion: 1, vehicleProvider: 'Revision A' }),
      reviews.recordOutsourcedDetails(actorUserId, trip.id, { ...offer, expectedVersion: 1, vehicleProvider: 'Revision B' }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toEqual([expect.objectContaining({ reason: expect.objectContaining({ status: 409 }) })]);
    await expect(reviews.decide(customerUserId, trip.id, { decision: BookingReviewDecision.APPROVE, offerVersion: 1 })).rejects.toMatchObject({ status: 409 });
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: trip.id } })).bookingStatus).toBe(BookingStatus.BOOKING_REVIEW);
    const decision = { decision: BookingReviewDecision.APPROVE, offerVersion: 2 };
    await reviews.decide(customerUserId, trip.id, decision);
    await reviews.decide(customerUserId, trip.id, decision);
    expect(await prisma.bookingReviewEvent.count({ where: { bookingId: trip.id, action: 'CUSTOMER_APPROVED' } })).toBe(1);
    expect(await prisma.bookingTransition.count({ where: { bookingId: trip.id } })).toBe(1);
    const history = await prisma.bookingReviewEvent.findMany({ where: { bookingId: trip.id, action: 'OFFER_RECORDED' }, orderBy: { offerVersion: 'asc' } });
    expect(history.map(event => event.offerVersion)).toEqual([1, 2]);
    expect(history[0].snapshot).toMatchObject({ vehicleProvider: 'Synthetic provider' });
    await expect(prisma.bookingReviewEvent.update({ where: { id: history[0].id }, data: { action: 'STAFF_REJECTED' } })).rejects.toThrow();
    await expect(prisma.bookingReviewEvent.delete({ where: { id: history[0].id } })).rejects.toThrow();
    await expect(prisma.$executeRaw`TRUNCATE TABLE public.booking_review_event`).rejects.toThrow();
    expect(await prisma.bookingAssignment.count({ where: { bookingId: trip.id } })).toBe(0);
  });

  it('rolls back offer replacement when the immutable history insert fails', async () => {
    const trip = await booking(30);
    await prisma.booking.update({ where: { id: trip.id }, data: { bookingStatus: BookingStatus.BOOKING_REVIEW } });
    const offer = { expectedVersion: 0, customerTerms: 'Synthetic terms', vehicleModel: 'Synthetic van', plateNumber: 'ROLLBACK-TEST', vehicleProvider: 'Original provider', driverName: 'Synthetic Driver', driverContact: 'Synthetic contact', agreedCost: 1000 };
    await new BookingReviewsService(prisma as never).manageClaim(actorUserId, trip.id, 'claim', 0);
    await new BookingReviewsService(prisma as never).recordOutsourcedDetails(actorUserId, trip.id, offer);
    const notificationCount = await prisma.notification.count();
    const failing = new BookingReviewsService({ $transaction: (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => prisma.$transaction(tx => work(new Proxy(tx, { get(target, key) {
      if (key === 'bookingReviewEvent') return new Proxy(target.bookingReviewEvent, { get(delegate, method) {
        if (method === 'create') return async () => { throw new Error('Synthetic review history failure'); };
        return Reflect.get(delegate, method);
      } });
      return Reflect.get(target, key);
    } }))) } as never);
    await expect(failing.recordOutsourcedDetails(actorUserId, trip.id, { ...offer, expectedVersion: 1, vehicleProvider: 'Should roll back' })).rejects.toThrow('Synthetic review history failure');
    expect(await prisma.outsourcedDetails.findUniqueOrThrow({ where: { bookingId: trip.id } })).toMatchObject({ version: 1, vehicleProvider: 'Original provider' });
    expect(await prisma.bookingReviewEvent.count({ where: { bookingId: trip.id, action: 'OFFER_RECORDED' } })).toBe(1);
    expect(await prisma.notification.count()).toBe(notificationCount);
    await expect(failing.decide(customerUserId, trip.id, { decision: BookingReviewDecision.APPROVE, offerVersion: 1 })).rejects.toThrow('Synthetic review history failure');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: trip.id } })).bookingStatus).toBe(BookingStatus.BOOKING_REVIEW);
    expect(await prisma.bookingTransition.count({ where: { bookingId: trip.id } })).toBe(0);
  });

  it('commits one signed PayMongo test payment and handoff while blocking checkout cancellation', async () => {
    const trip = await booking(31, 8, new Date('2098-01-01'), BookingSalesChannel.ONLINE);
    const sessionId = 'cs_' + randomUUID().replaceAll('-', '');
    const eventId = 'evt_' + randomUUID().replaceAll('-', '');
    const webhookSecret = 'synthetic-local-webhook-secret';
    const allocation = { process: vi.fn().mockResolvedValue({ status: 'PENDING' }) };
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY', 'sk_test_synthetic');
    vi.stubEnv('PAYMONGO_TEST_WEBHOOK_SECRET', webhookSecret);
    vi.stubEnv('PAYMONGO_TEST_SUCCESS_URL', 'http://localhost:3003/payments/paymongo/return');
    vi.stubEnv('PAYMONGO_TEST_CANCEL_URL', 'http://localhost:3003/payments/paymongo/return');
    vi.stubEnv('PAYMONGO_TEST_PAYMENT_METHODS', 'card');
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => ({ ok: true, json: async () => ({ data: { id: sessionId, attributes: init.method === 'POST'
      ? { livemode: false, checkout_url: 'https://checkout.paymongo.com/' + sessionId }
      : { livemode: false, payments: [{ attributes: { status: 'paid', amount: 120000, currency: 'PHP', source: { type: 'card' } } }] } } }) })));
    try {
      const paymongo = new PaymongoService(prisma as never, allocation as never);
      await paymongo.createCheckout(customerUserId, trip.id);
      await paymongo.createCheckout(customerUserId, trip.id);
      expect(await prisma.paymongoCheckout.count({ where: { bookingId: trip.id } })).toBe(1);
      await expect(cancellations.cancel(customerUserId, trip.id, { reason: 'Cannot abandon an active provider session' })).rejects.toMatchObject({ status: 409 });
      const payload = Buffer.from(JSON.stringify({ data: { id: eventId, attributes: { type: 'checkout_session.payment.paid', livemode: false, data: { id: sessionId } } } }));
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = 't=' + timestamp + ',te=' + createHmac('sha256', webhookSecret).update(timestamp + '.').update(payload).digest('hex') + ',li=';
      const failingReconciliation = new PaymongoService({ $transaction: (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => prisma.$transaction(tx => work(new Proxy(tx, { get(target, key) {
        if (key === 'paymentAudit') return { findUnique: target.paymentAudit.findUnique.bind(target.paymentAudit), create: async () => { throw new Error('Synthetic reconciliation audit failure'); } };
        return Reflect.get(target, key);
      } }))) } as never, allocation as never);
      await expect(failingReconciliation.reconcile(actorUserId, trip.id, 'Synthetic rollback check')).rejects.toThrow('Synthetic reconciliation audit failure');
      expect(await prisma.payment.count({ where: { bookingId: trip.id, paymentStatus: PaymentStatus.PENDING } })).toBe(1);
      expect(await prisma.assignmentRequest.count({ where: { bookingId: trip.id } })).toBe(0);
      expect(await prisma.paymentAudit.count({ where: { payment: { bookingId: trip.id }, action: 'RECONCILED' } })).toBe(0);
      await paymongo.reconcile(actorUserId, trip.id, 'Synthetic missed callback recovery');
      expect(await prisma.paymongoWebhookEvent.count({ where: { sessionId } })).toBe(0);
      await Promise.all([paymongo.acceptWebhook(signature, payload), paymongo.reconcile(actorUserId, trip.id, 'Concurrent recovery retry')]);
      expect((await prisma.booking.findUniqueOrThrow({ where: { id: trip.id } })).bookingStatus).toBe(BookingStatus.PAID_AWAITING_ASSIGNMENT);
      expect(await prisma.payment.count({ where: { bookingId: trip.id, paymentStatus: PaymentStatus.PAID } })).toBe(1);
      expect(await prisma.payment.count({ where: { bookingId: trip.id, paymentMethod: PaymentMethod.CARD } })).toBe(1);
      const method = await prisma.paymentAudit.findFirstOrThrow({ where: { payment: { bookingId: trip.id }, action: 'METHOD_VERIFIED' } });
      expect(method).toMatchObject({ actorSource: 'SYSTEM', reason: 'PayMongo test payment source independently verified: card' });
      await expect(prisma.paymentAudit.delete({ where: { id: method.id } })).rejects.toThrow();
      expect(await prisma.assignmentRequest.count({ where: { bookingId: trip.id } })).toBe(1);
      expect(await prisma.paymongoWebhookEvent.count({ where: { eventId } })).toBe(1);
      const audit = await prisma.paymentAudit.findFirstOrThrow({ where: { payment: { bookingId: trip.id }, action: 'DECIDED' } });
      expect(audit).toMatchObject({ actorSource: 'SYSTEM', actorUserId: null, actorRole: null });
      const reconciled = await prisma.paymentAudit.findFirstOrThrow({ where: { payment: { bookingId: trip.id }, action: 'RECONCILED' } });
      expect(reconciled).toMatchObject({ actorSource: 'USER', actorUserId, reason: 'Synthetic missed callback recovery' });
      expect(await prisma.paymentAudit.count({ where: { payment: { bookingId: trip.id }, action: 'RECONCILED' } })).toBe(1);
      await expect(prisma.paymentAudit.delete({ where: { id: reconciled.id } })).rejects.toThrow();
      await expect(prisma.paymongoWebhookEvent.delete({ where: { eventId } })).rejects.toThrow();
      expect(allocation.process).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
  });

  it('enriches a legacy paid OTHER method once without changing financial evidence or dispatching', async () => {
    const trip = await booking(31, 8, new Date('2098-02-01'), BookingSalesChannel.ONLINE);
    const sessionId = 'cs_' + randomUUID().replaceAll('-', '');
    const paidAt = new Date('2026-01-01T00:00:00Z');
    const payment = await prisma.payment.create({ data: { bookingId: trip.id, provider: 'paymongo:test', providerReference: sessionId, paymentChannel: PaymentChannel.ONLINE, paymentMethod: PaymentMethod.OTHER, amount: '1200.00', currency: 'PHP', paymentStatus: PaymentStatus.PAID, paidAt } });
    await prisma.paymongoCheckout.create({ data: { bookingId: trip.id, sessionId } });
    const allocation = { process: vi.fn() };
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY', 'sk_test_synthetic');
    let source = 'gcash';
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: { id: sessionId, attributes: {
      livemode: false, payments: [{ attributes: { status: 'paid', amount: 120000, currency: 'PHP', source: { type: source } } }],
    } } }) })));
    try {
      const paymongo = new PaymongoService(prisma as never, allocation as never);
      await Promise.all([paymongo.reconcile(actorUserId, trip.id, 'Verify historical method'), paymongo.reconcile(actorUserId, trip.id, 'Concurrent method verification')]);
      expect(await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ paymentMethod: PaymentMethod.E_WALLET, paymentStatus: PaymentStatus.PAID, paidAt, amount: payment.amount, providerReference: sessionId });
      expect(await prisma.paymentAudit.count({ where: { paymentId: payment.id, action: 'METHOD_VERIFIED' } })).toBe(1);
      expect(await prisma.assignmentRequest.count({ where: { bookingId: trip.id } })).toBe(0);
      expect(await prisma.bookingTransition.count({ where: { bookingId: trip.id } })).toBe(0);
      expect(allocation.process).not.toHaveBeenCalled();
      source = 'paymaya';
      await expect(paymongo.reconcile(actorUserId, trip.id, 'Check conflicting wallet')).rejects.toMatchObject({ status: 409 });
      expect(await prisma.paymentAudit.count({ where: { paymentId: payment.id, action: 'METHOD_VERIFIED' } })).toBe(1);
    } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
  });

  it('recovers provider expiry after local failure and permits one owned unpaid cancellation', async () => {
    const trip = await booking(32, 8, new Date('2098-01-01'), BookingSalesChannel.ONLINE);
    const sessionId = 'cs_' + randomUUID().replaceAll('-', '');
    let providerStatus = 'active';
    const allocation = { process: vi.fn() };
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY', 'sk_test_synthetic');
    vi.stubEnv('PAYMONGO_TEST_WEBHOOK_SECRET', 'synthetic-local-webhook-secret');
    vi.stubEnv('PAYMONGO_TEST_SUCCESS_URL', 'http://localhost:3003/payments/paymongo/return');
    vi.stubEnv('PAYMONGO_TEST_CANCEL_URL', 'http://localhost:3003/payments/paymongo/return');
    const provider = vi.fn(async (url, init) => {
      if (String(url).endsWith('/expire')) providerStatus = 'expired';
      return { ok: true, json: async () => ({ data: { id: sessionId, attributes: {
        livemode: false, status: providerStatus, payments: [],
        ...(init.method === 'POST' && !String(url).endsWith('/expire') ? { checkout_url: 'https://checkout.paymongo.com/' + sessionId } : {}),
      } } }) };
    });
    vi.stubGlobal('fetch', provider);
    try {
      const paymongo = new PaymongoService(prisma as never, allocation as never);
      await paymongo.createCheckout(customerUserId, trip.id);
      await expect(cancellations.cancel(customerUserId, trip.id, { reason: 'Cannot cancel active session' })).rejects.toMatchObject({ status: 409 });
      const failing = new PaymongoService({ $transaction: (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => prisma.$transaction(tx => work(new Proxy(tx, { get(target, key) {
        if (key === 'payment') return { findFirst: target.payment.findFirst.bind(target.payment), findUnique: target.payment.findUnique.bind(target.payment), update: async () => { throw new Error('Synthetic expiry commit failure'); } };
        return Reflect.get(target, key);
      } }))) } as never, allocation as never);
      await expect(failing.expireCheckout(actorUserId, trip.id, 'Synthetic expiry recovery')).rejects.toThrow('Synthetic expiry commit failure');
      expect(providerStatus).toBe('expired');
      expect(await prisma.payment.count({ where: { bookingId: trip.id, paymentStatus: PaymentStatus.PENDING } })).toBe(1);
      await expect(cancellations.cancel(customerUserId, trip.id, { reason: 'No durable expiry evidence yet' })).rejects.toMatchObject({ status: 409 });
      await Promise.all([paymongo.expireCheckout(actorUserId, trip.id, 'Retry verified expiry'), paymongo.expireCheckout(actorUserId, trip.id, 'Concurrent expiry retry')]);
      expect(provider.mock.calls.filter(call => String(call[0]).endsWith('/expire'))).toHaveLength(1);
      expect(await prisma.paymentAudit.count({ where: { payment: { bookingId: trip.id }, action: 'CHECKOUT_EXPIRED' } })).toBe(1);
      await expect(paymongo.createCheckout(customerUserId, trip.id)).rejects.toMatchObject({ status: 409 });
      await Promise.all([cancellations.cancel(customerUserId, trip.id, { reason: 'Cancel after verified expiry' }), cancellations.cancel(customerUserId, trip.id, { reason: 'Cancel after verified expiry' })]);
      expect((await prisma.booking.findUniqueOrThrow({ where: { id: trip.id } })).bookingStatus).toBe(BookingStatus.CANCELLED);
      expect(await prisma.bookingCancellation.count({ where: { bookingId: trip.id } })).toBe(1);
      expect(await prisma.paymongoCheckout.count({ where: { bookingId: trip.id, sessionId } })).toBe(1);
      expect(await prisma.assignmentRequest.count({ where: { bookingId: trip.id } })).toBe(0);
      expect(allocation.process).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
  });


  it('recovers deadline cancellation after provider closure and local rollback, exactly once', async () => {
    const due = async (enabled: boolean) => prisma.booking.create({ data: {
      customerUserId, vehicleTypeId, salesChannel: BookingSalesChannel.ONLINE, bookingType: BookingType.CUSTOM_TRIP,
      startDatetime: new Date('2099-11-01T08:00:00Z'), endDatetime: new Date('2099-11-01T10:00:00Z'), passengerCount: 1,
      bookingStatus: BookingStatus.AWAITING_PAYMENT, totalDistanceKm: '1.00', estimatedDurationMinutes: 120, finalQuotedPrice: '1200.00',
      paymentDueAt: new Date('2000-01-01'), paymentPolicySnapshot: { automaticCancellationEnabled: enabled },
    } });
    const trip = await due(true);
    const optedOut = await due(false);
    const sessionId = 'cs_' + randomUUID().replaceAll('-', '');
    const payment = await prisma.payment.create({ data: { bookingId: trip.id, amount: '1200.00', paymentMethod: PaymentMethod.OTHER, paymentChannel: PaymentChannel.ONLINE, paymentStatus: PaymentStatus.PENDING, provider: 'paymongo:test', providerReference: sessionId } });
    await prisma.paymongoCheckout.create({ data: { bookingId: trip.id, sessionId, checkoutUrl: 'https://checkout.paymongo.com/' + sessionId } });
    let providerStatus = 'active';
    vi.stubEnv('PAYMENT_DEADLINE_WORKER_ENABLED', 'true');
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY', 'sk_test_synthetic');
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (String(url).endsWith('/expire')) providerStatus = 'expired';
      return { ok: true, json: async () => ({ data: { id: sessionId, attributes: { livemode: false, status: providerStatus, payments: [] } } }) };
    }));
    try {
      const failingPrisma = new Proxy(prisma, { get(target, key) {
        if (key === '$transaction') return (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => target.$transaction(tx => work(new Proxy(tx, { get(client, field) {
          if (field === 'notification') return { createMany: async () => { throw new Error('Synthetic notification failure'); } };
          return Reflect.get(client, field);
        } })));
        return Reflect.get(target, key);
      } });
      const reconcileDeadlineSession = vi.fn();
      const failing = new PaymentDeadlinesService(failingPrisma as never, { reconcileDeadlineSession } as never);
      expect((await failing.process(100, true)).errors).toBeGreaterThan(0);
      expect(providerStatus).toBe('expired');
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).paymentStatus).toBe(PaymentStatus.PENDING);
      expect(await prisma.bookingCancellation.count({ where: { bookingId: trip.id } })).toBe(0);
      const worker = new PaymentDeadlinesService(prisma as never, { reconcileDeadlineSession } as never);
      await Promise.all([worker.process(100, true), worker.process(100, true)]);
      expect(await prisma.bookingCancellation.findUnique({ where: { bookingId: trip.id } })).toMatchObject({ actorSource: 'SYSTEM', requestedByUserId: null, cancellationCategory: 'PAYMENT_DEADLINE' });
      expect(await prisma.bookingTransition.count({ where: { bookingId: trip.id, nextState: BookingStatus.CANCELLED } })).toBe(1);
      expect(await prisma.paymentAudit.count({ where: { paymentId: payment.id, action: 'CHECKOUT_EXPIRED' } })).toBe(1);
      expect(await prisma.notification.count({ where: { recipientUserId: customerUserId, actionUrl: '/my-bookings/' + trip.id, title: 'Booking cancelled after payment deadline' } })).toBe(1);
      expect(await prisma.assignmentRequest.count({ where: { bookingId: trip.id } })).toBe(0);
      expect((await prisma.booking.findUniqueOrThrow({ where: { id: optedOut.id } })).bookingStatus).toBe(BookingStatus.AWAITING_PAYMENT);
      expect(reconcileDeadlineSession).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
  });

  it('permits one review handler, audits Admin recovery and clears the claim on Customer resolution', async () => {
    const trip = await booking(31);
    await prisma.booking.update({ where: { id: trip.id }, data: { bookingStatus: BookingStatus.BOOKING_REVIEW } });
    const operators = [randomUUID(), randomUUID()];
    for (const userId of operators) {
      await prisma.authUser.create({ data: { id: userId } });
      await prisma.userProfile.create({ data: { userId, role: UserRole.STAFF, accountStatus: AccountStatus.ACTIVE, firstName: 'Queue', lastName: 'Fixture', staff: { create: { employmentStatus: EmploymentStatus.ACTIVE } } } });
    }
    const reviews = new BookingReviewsService(prisma as never);
    const failing = new BookingReviewsService({ $transaction: (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => prisma.$transaction(tx => work(new Proxy(tx, { get(target, key) {
      if (key === 'bookingReviewEvent') return { create: async () => { throw new Error('Synthetic claim history failure'); } };
      return Reflect.get(target, key);
    } }))) } as never);
    await expect(failing.manageClaim(operators[0], trip.id, 'claim', 0)).rejects.toThrow('Synthetic claim history failure');
    expect(await prisma.bookingReviewClaim.findUnique({ where: { bookingId: trip.id } })).toBeNull();
    const results = await Promise.allSettled(operators.map(userId => reviews.manageClaim(userId, trip.id, 'claim', 0)));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const initial = await prisma.bookingReviewClaim.findUniqueOrThrow({ where: { bookingId: trip.id } });
    const loser = operators.find(userId => userId !== initial.claimedByUserId)!;
    await expect(reviews.manageClaim(loser, trip.id, 'release', 1, 'Cannot steal handler')).rejects.toMatchObject({ status: 403 });
    await expect(reviews.rejectByStaff(loser, trip.id, 'Cannot mutate another handler review')).rejects.toMatchObject({ status: 409 });
    await reviews.manageClaim(actorUserId, trip.id, 'takeover', 1, 'Synthetic unavailable handler');
    await expect(reviews.manageClaim(initial.claimedByUserId!, trip.id, 'release', 1, 'Stale release')).rejects.toMatchObject({ status: 409 });
    await reviews.manageClaim(actorUserId, trip.id, 'release', 2, 'Return to queue');
    await reviews.manageClaim(loser, trip.id, 'claim', 3);
    await reviews.recordOutsourcedDetails(loser, trip.id, { expectedVersion: 0, customerTerms: 'Synthetic handover terms', vehicleModel: 'Synthetic van', plateNumber: 'CLAIM-TEST', vehicleProvider: 'Synthetic provider', driverName: 'Synthetic Driver', driverContact: 'Synthetic contact', agreedCost: 1000 });
    await reviews.decide(customerUserId, trip.id, { decision: BookingReviewDecision.APPROVE, offerVersion: 1 });
    expect(await prisma.bookingReviewClaim.findUniqueOrThrow({ where: { bookingId: trip.id } })).toMatchObject({ version: 5, claimedByUserId: null, claimedAt: null });
    expect(await prisma.bookingReviewEvent.count({ where: { bookingId: trip.id, action: { in: ['REVIEW_CLAIMED', 'REVIEW_TAKEN_OVER', 'REVIEW_RELEASED'] } } })).toBe(5);
    expect(await prisma.bookingAssignment.count({ where: { bookingId: trip.id } })).toBe(0);
  });

  it.each([BookingSalesChannel.ONLINE, BookingSalesChannel.LEGACY_UNKNOWN])('blocks manual receipts at service and database boundaries for %s', async (salesChannel) => {
    const trip = await booking(20, 8, new Date('2098-01-01'), salesChannel);
    await expect(payments.record(actorUserId, trip.id, { method: PaymentMethod.CASH, reference: randomUUID(), amount: '1200.00', reason: 'Synthetic denied receipt' })).rejects.toMatchObject({ status: 409 });
    await expect(prisma.payment.create({ data: { bookingId: trip.id, paymentChannel: PaymentChannel.MANUAL,
      paymentMethod: PaymentMethod.CASH, amount: '1200.00', currency: 'PHP', paymentStatus: PaymentStatus.PENDING,
    } })).rejects.toBeDefined();
    expect(await prisma.payment.count({ where: { bookingId: trip.id } })).toBe(0);
    expect(await prisma.assignmentRequest.count({ where: { bookingId: trip.id } })).toBe(0);
  });

  it('cannot reclassify the booking while manual receipts are recorded and reviewed concurrently', async () => {
    const trip = await booking(21);
    const [record, reclassify] = await Promise.allSettled([
      payments.record(actorUserId, trip.id, { method: PaymentMethod.CASH, reference: randomUUID(), amount: '1200.00', reason: 'Synthetic face-to-face receipt' }),
      prisma.booking.update({ where: { id: trip.id }, data: { salesChannel: BookingSalesChannel.ONLINE } }),
    ]);
    expect(record.status).toBe('fulfilled');
    expect(reclassify.status).toBe('rejected');
    const receipt = await prisma.payment.findFirstOrThrow({ where: { bookingId: trip.id } });
    const decisions = await Promise.allSettled([
      payments.review(actorUserId, receipt.id, true, { reason: 'Synthetic approval' }),
      payments.review(actorUserId, receipt.id, false, { reason: 'Synthetic competing rejection' }),
    ]);
    expect(decisions.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.paymentAudit.count({ where: { paymentId: receipt.id, action: 'DECIDED' } })).toBe(1);
    const paid = (await prisma.payment.findUniqueOrThrow({ where: { id: receipt.id } })).paymentStatus === PaymentStatus.PAID;
    expect(await prisma.assignmentRequest.count({ where: { bookingId: trip.id } })).toBe(paid ? 1 : 0);
  });


  it('creates and replays a face-to-face booking only through its issuing operator', async () => {
    const config = await prisma.pricingConfiguration.create({ data: { vehicleTypeId, baseRate: '1200', minAdjustmentPct: '0', maxAdjustmentPct: '0', isActive: false, updatedByAdminId: actorUserId, effectiveFrom: new Date('2098-01-01') } });
    const gateway = { quote: async () => ({ pricingConfigurationId: config.id, totalDistanceKm: '10.00', estimatedDurationMinutes: 60, finalQuotedPrice: '1200.00', baseRateUsed: '1200.00', adjustmentPercentage: '0.00', modelVersion: 'synthetic' }) };
    const routing = { preview: async () => ({ stops: [
      { formattedAddress: 'Synthetic pickup', latitude: 10.3, longitude: 123.9 },
      { formattedAddress: 'Synthetic dropoff', latitude: 10.4, longitude: 123.9 },
    ] }) };
    const bookings = new BookingsService(prisma as never, gateway, routing as never, new VehicleTypesService(prisma as never), new TourPackagesService(prisma as never));
    const quote = await bookings.issueFaceToFaceQuote(actorUserId, { customerUserId, reason: 'Synthetic customer present', vehicleTypeId, bookingType: BookingType.CUSTOM_TRIP,
      routePlaceIds: ['synthetic-start', 'synthetic-end'], startDatetime: '2099-01-22T08:00:00Z', endDatetime: '2099-01-22T10:00:00Z', passengerCount: 1 });
    const command = { quoteId: quote.quoteId, idempotencyKey: randomUUID() };
    await expect(bookings.submitQuote(customerUserId, command)).rejects.toMatchObject({ status: 400 });
    const trip = await bookings.submitFaceToFaceQuote(actorUserId, command);
    const replay = await bookings.submitFaceToFaceQuote(actorUserId, command);
    expect(replay.id).toBe(trip.id);
    expect(trip.salesChannel).toBe(BookingSalesChannel.FACE_TO_FACE);
    expect(await prisma.booking.count({ where: { customerUserId, idempotencyKey: command.idempotencyKey } })).toBe(1);
    expect(await prisma.bookingTransition.findFirst({ where: { bookingId: trip.id, actorUserId } })).not.toBeNull();
    await expect(prisma.bookingQuote.update({ where: { id: quote.quoteId }, data: { operatorUserId: customerUserId } })).rejects.toBeDefined();
    await expect(payments.record(actorUserId, trip.id, { method: PaymentMethod.CASH, reference: randomUUID(), amount: '1200.00', reason: 'Synthetic operator receipt' })).resolves.toMatchObject({ paymentStatus: PaymentStatus.PENDING });
  });


  it('serializes duplicate owner cancellation and never exposes the booking to another Customer', async () => {
    const trip = await booking(24);
    const otherCustomer = randomUUID();
    await prisma.authUser.create({ data: { id: otherCustomer } });
    await prisma.userProfile.create({ data: { userId: otherCustomer, firstName: 'Fixture', lastName: marker, role: UserRole.CUSTOMER, accountStatus: AccountStatus.ACTIVE } });
    await expect(cancellations.cancel(otherCustomer, trip.id, { reason: 'Synthetic cross-owner denial' })).rejects.toMatchObject({ status: 404 });
    const results = await Promise.all([
      cancellations.cancel(customerUserId, trip.id, { reason: 'Synthetic original request' }),
      cancellations.cancel(customerUserId, trip.id, { reason: 'Synthetic duplicate request' }),
    ]);
    expect(results[0].id).toBe(results[1].id);
    expect(await prisma.bookingCancellation.count({ where: { bookingId: trip.id } })).toBe(1);
    expect(await prisma.bookingTransition.count({ where: { bookingId: trip.id, nextState: BookingStatus.CANCELLED } })).toBe(1);
    expect(await prisma.notification.count({ where: { recipientUserId: customerUserId, actionUrl: `/my-bookings/${trip.id}` } })).toBe(1);
    expect(await prisma.payment.count({ where: { bookingId: trip.id } })).toBe(0);
  });

  it('lets only payment approval or unpaid cancellation win, preserving the other outcome as a conflict', async () => {
    const trip = await booking(25);
    const receipt = await payments.record(actorUserId, trip.id, { method: PaymentMethod.CASH, reference: randomUUID(), amount: '1200.00', reason: 'Synthetic race receipt' });
    const outcomes = await Promise.allSettled([
      cancellations.cancel(customerUserId, trip.id, { reason: 'Synthetic cancellation race' }),
      payments.review(actorUserId, receipt.id, true, { reason: 'Synthetic payment race' }),
    ]);
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const saved = await prisma.booking.findUniqueOrThrow({ where: { id: trip.id } });
    const cancelled = saved.bookingStatus === BookingStatus.CANCELLED;
    expect(await prisma.bookingCancellation.count({ where: { bookingId: trip.id } })).toBe(cancelled ? 1 : 0);
    expect(await prisma.assignmentRequest.count({ where: { bookingId: trip.id } })).toBe(cancelled ? 0 : 1);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: receipt.id } })).paymentStatus).toBe(cancelled ? PaymentStatus.PENDING : PaymentStatus.PAID);
    if (cancelled) expect(await prisma.bookingAssignment.count({ where: { bookingId: trip.id } })).toBe(0);
  });

  it('rolls cancellation and transition back if the atomic notification write fails', async () => {
    const trip = await booking(26);
    const faulty = new UnpaidCancellationsService({ $transaction: (work: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      prisma.$transaction(tx => work(new Proxy(tx, { get(target, key) {
        if (key === 'notification') return { createMany: async () => { throw new Error('Synthetic notification failure'); } };
        return Reflect.get(target, key);
      } }))),
    } as never);
    await expect(faulty.cancel(customerUserId, trip.id, { reason: 'Synthetic rollback fixture' })).rejects.toThrow('Synthetic notification failure');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: trip.id } })).bookingStatus).toBe(BookingStatus.AWAITING_PAYMENT);
    expect(await prisma.bookingCancellation.count({ where: { bookingId: trip.id } })).toBe(0);
    expect(await prisma.bookingTransition.count({ where: { bookingId: trip.id, nextState: BookingStatus.CANCELLED } })).toBe(0);
  });

  it('concurrent approval commits one audit decision and assignment request', async () => {
    const trip = await booking(1);
    const receipt = await payments.record(actorUserId, trip.id, {
      method: PaymentMethod.BANK_TRANSFER, reference: randomUUID(), amount: '1200.00', reason: 'Synthetic test receipt',
    });
    await Promise.all([
      payments.review(actorUserId, receipt.id, true, { reason: 'Synthetic received funds' }),
      payments.review(actorUserId, receipt.id, true, { reason: 'Synthetic received funds retry' }),
    ]);
    expect(await prisma.paymentAudit.count({ where: { paymentId: receipt.id, action: 'DECIDED' } })).toBe(1);
    expect(await prisma.assignmentRequest.count({ where: { bookingId: trip.id } })).toBe(1);
    expect(await prisma.bookingAssignment.count({ where: { bookingId: trip.id } })).toBe(1);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: trip.id } })).bookingStatus).toBe(BookingStatus.DISPATCHED);
    const decision = await prisma.paymentAudit.findFirstOrThrow({ where: { paymentId: receipt.id, action: 'DECIDED' } });
    await expect(prisma.paymentAudit.update({ where: { id: decision.id }, data: { reason: 'Modified' } })).rejects.toBeDefined();
  });

  it('overlapping paid requests allocate only the older original submission', async () => {
    const older = await booking(2, 8, new Date('2098-01-01'));
    const newer = await booking(2, 8, new Date('2098-01-02'));
    for (const trip of [older, newer]) {
      await prisma.payment.create({ data: {
        bookingId: trip.id, paymentChannel: PaymentChannel.MANUAL, paymentMethod: PaymentMethod.CASH,
        amount: '1200.00', currency: 'PHP', paymentStatus: PaymentStatus.PAID, paidAt: new Date(),
      } });
      await prisma.booking.update({ where: { id: trip.id }, data: { bookingStatus: BookingStatus.PAID_AWAITING_ASSIGNMENT } });
      await prisma.assignmentRequest.create({ data: { bookingId: trip.id, actorUserId } });
    }
    await Promise.all([assignments.process(newer.id), assignments.process(older.id)]);
    expect(await prisma.bookingAssignment.count({ where: { bookingId: { in: [older.id, newer.id] } } })).toBe(1);
    expect((await prisma.bookingAssignment.findFirstOrThrow({ where: { bookingId: older.id, assignmentStatus: AssignmentStatus.ASSIGNED } })).driverId).toBe(driverId);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: newer.id } })).bookingStatus).toBe(BookingStatus.PAID_AWAITING_ASSIGNMENT);
  });

  it('database constraints reject competing overlap writes even outside the allocator', async () => {
    const first = await booking(3);
    const second = await booking(3);
    const insert = (trip: typeof first) => prisma.bookingAssignment.create({ data: {
      bookingId: trip.id, vehicleId, driverId, assignmentStatus: AssignmentStatus.ASSIGNED,
      reservedFrom: trip.startDatetime, reservedUntil: trip.endDatetime,
    } });
    const results = await Promise.allSettled([insert(first), insert(second)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
  });

  it('permits adjacent intervals and blocks invalidating active resource changes', async () => {
    for (const hour of [8, 10]) {
      const trip = await booking(4, hour);
      await prisma.bookingAssignment.create({ data: {
        bookingId: trip.id, vehicleId, driverId, assignmentStatus: AssignmentStatus.ASSIGNED,
        reservedFrom: trip.startDatetime, reservedUntil: trip.endDatetime,
      } });
    }
    await expect(prisma.vehicle.update({ where: { id: vehicleId }, data: { vehicleStatus: VehicleStatus.UNAVAILABLE } })).rejects.toBeDefined();
  });

  it('automatically dispatches with owned reads and preserves decline/replacement history', async () => {
    const trip = await booking(5);
    const receipt = await payments.record(actorUserId, trip.id, { method: PaymentMethod.CASH, reference: randomUUID(), amount: '1200.00', reason: 'Synthetic receipt' });
    await payments.review(actorUserId, receipt.id, true, { reason: 'Synthetic funds checked' });
    const original = await prisma.bookingAssignment.findFirstOrThrow({ where: { bookingId: trip.id, assignmentStatus: AssignmentStatus.ASSIGNED } });
    expect(original.responseDeadline!.getTime()).toBeGreaterThan(original.dispatchedAt!.getTime());
    expect(await prisma.driverEvent.count({ where: { assignmentId: original.id, action: 'DISPATCHED' } })).toBe(1);
    expect(await prisma.notification.count({ where: { recipientUserId: driverUserId, actionUrl: `/driver/assignments/${original.id}` } })).toBe(1);

    const replacementUser = randomUUID();
    await prisma.authUser.create({ data: { id: replacementUser } });
    await prisma.userProfile.create({ data: { userId: replacementUser, firstName: 'Fixture', lastName: marker, role: UserRole.STAFF, accountStatus: AccountStatus.ACTIVE } });
    const staff = await prisma.staff.create({ data: { userId: replacementUser, employmentStatus: EmploymentStatus.ACTIVE } });
    const replacement = await prisma.driver.create({ data: { staffId: staff.id, licenseNumber: randomUUID(), licenseExpiry: new Date('2099-12-31'), driverStatus: DriverStatus.UNAVAILABLE } });
    await expect(drivers.detail(replacementUser, original.id)).rejects.toMatchObject({ status: 404 });
    await drivers.act(driverUserId, original.id, 'DECLINED', 'Synthetic unavailability');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: trip.id } })).bookingStatus).toBe(BookingStatus.RECOVERY_REQUIRED);

    await prisma.vehicle.create({ data: {
      vehicleTypeId, assignedDriverId: replacement.id, plateNumber: randomUUID().slice(0, 20), fuelType: FuelType.DIESEL,
      fuelEfficiency: '10.00', vehicleModel: 'Replacement fixture', passengerCapacity: 10, yearModel: 2026, color: 'White', vehicleStatus: VehicleStatus.AVAILABLE,
    } });
    await prisma.driver.update({ where: { id: replacement.id }, data: { driverStatus: DriverStatus.AVAILABLE } });
    await assignments.retry(actorUserId, trip.id);
    const history = await prisma.bookingAssignment.findMany({ where: { bookingId: trip.id } });
    expect(history).toHaveLength(2);
    expect(history.find((entry) => entry.id === original.id)?.assignmentStatus).toBe(AssignmentStatus.DECLINED);
    const current = history.find((entry) => entry.assignmentStatus === AssignmentStatus.ASSIGNED)!;
    expect(current.driverId).toBe(replacement.id);
    await expect(drivers.detail(driverUserId, original.id)).resolves.toMatchObject({ customerContact: null, stops: [] });
    await expect(drivers.detail(replacementUser, current.id)).resolves.toHaveProperty('responseDeadline');
  });

  it('expires a response once and records a system recovery event', async () => {
    const trip = await booking(6);
    await prisma.payment.create({ data: { bookingId: trip.id, paymentChannel: PaymentChannel.MANUAL, paymentMethod: PaymentMethod.CASH, amount: '1200.00', paymentStatus: PaymentStatus.PAID } });
    await prisma.booking.update({ where: { id: trip.id }, data: { bookingStatus: BookingStatus.DISPATCHED } });
    await prisma.assignmentRequest.create({ data: { bookingId: trip.id, actorUserId, completedAt: new Date() } });
    const expired = await prisma.bookingAssignment.create({ data: {
      bookingId: trip.id, vehicleId, driverId, assignmentStatus: AssignmentStatus.ASSIGNED, tripState: 'DISPATCHED',
      reservedFrom: trip.startDatetime, reservedUntil: trip.endDatetime,
      dispatchedAt: new Date(Date.now() - 10800000), responseDeadline: new Date(Date.now() - 3600000),
    } });
    await drivers.processExpired(undefined, 100);
    await drivers.processExpired(undefined, 100);
    const events = await prisma.driverEvent.findMany({ where: { assignmentId: expired.id, action: 'EXPIRED' } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorSource: 'SYSTEM', actorUserId: null });
    expect((await prisma.bookingAssignment.findUniqueOrThrow({ where: { id: expired.id } })).assignmentStatus).toBe(AssignmentStatus.DECLINED);
  });

  it.each([false, true])('completes a trip atomically and prevents availability overrides (Driver release: %s)', async (ownedDriver) => {
    const trip = await prisma.booking.create({ data: {
      customerUserId, vehicleTypeId, salesChannel: BookingSalesChannel.FACE_TO_FACE, bookingType: BookingType.CUSTOM_TRIP, passengerCount: 4,
      startDatetime: new Date(Date.now() - 3600000), endDatetime: new Date(Date.now() + 7200000),
      bookingStatus: BookingStatus.AWAITING_PAYMENT, totalDistanceKm: '10.00', estimatedDurationMinutes: 180, finalQuotedPrice: '1200.00',
    } });
    const receipt = await payments.record(actorUserId, trip.id, { method: PaymentMethod.CASH, reference: randomUUID(), amount: '1200.00', reason: 'Synthetic receipt' });
    await payments.review(actorUserId, receipt.id, true, { reason: 'Synthetic received funds' });
    const active = await prisma.bookingAssignment.findFirstOrThrow({ where: { bookingId: trip.id, assignmentStatus: AssignmentStatus.ASSIGNED }, include: { driver: { include: { staff: true } } } });
    const actor = active.driver.staff.userId;
    for (const action of ['ACKNOWLEDGED', 'EN_ROUTE', 'ARRIVED', 'STARTED', 'ENDED'] as const) await drivers.act(actor, active.id, action);
    await drivers.act(actor, active.id, 'ENDED');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: trip.id } })).bookingStatus).toBe(BookingStatus.COMPLETED);
    expect((await prisma.resourceHold.findUniqueOrThrow({ where: { assignmentId: active.id } })).phase).toBe('TURNAROUND');
    expect(await prisma.driverEvent.count({ where: { assignmentId: active.id, action: 'ENDED' } })).toBe(1);
    const completion = await prisma.travelSlip.findUniqueOrThrow({ where: { bookingAssignmentId: active.id } });
    expect(completion.completionSnapshot).toMatchObject({ version: 1, bookingId: trip.id, driverId: active.driverId, originalQuotedAmount: '1200' });
    await expect(prisma.travelSlip.update({ where: { id: completion.id }, data: { remarks: 'Changed afterwards' } })).rejects.toBeDefined();
    await expect(prisma.vehicle.update({ where: { id: active.vehicleId }, data: { vehicleStatus: VehicleStatus.AVAILABLE } })).rejects.toBeDefined();
    await expect(prisma.driver.update({ where: { id: active.driverId }, data: { driverStatus: DriverStatus.AVAILABLE } })).rejects.toBeDefined();
    const turnaround = await turnarounds.current(actor);
    await turnarounds.completeItem(actor, turnaround.id, TurnaroundItem.CLEANING);
    await turnarounds.completeItem(actor, turnaround.id, TurnaroundItem.INSPECTION);
    await turnarounds.completeItem(actor, turnaround.id, TurnaroundItem.REFUELING);
    await turnarounds.release(ownedDriver ? actor : actorUserId, turnaround.id, 'Synthetic readiness review complete', ownedDriver);
    await turnarounds.release(ownedDriver ? actor : actorUserId, turnaround.id, 'Synthetic retry returns existing release', ownedDriver);
    expect((await prisma.resourceHold.findUniqueOrThrow({ where: { assignmentId: active.id } })).releasedAt).not.toBeNull();
    expect((await prisma.vehicle.findUniqueOrThrow({ where: { id: active.vehicleId } })).vehicleStatus).toBe(VehicleStatus.AVAILABLE);
    expect((await prisma.driver.findUniqueOrThrow({ where: { id: active.driverId } })).driverStatus).toBe(DriverStatus.AVAILABLE);
    expect(await prisma.turnaroundEvent.count({ where: { turnaroundId: turnaround.id, action: 'RELEASED' } })).toBe(1);
    const releaseEvent = await prisma.turnaroundEvent.findFirstOrThrow({ where: { turnaroundId: turnaround.id, action: 'RELEASED' } });
    await expect(prisma.turnaroundEvent.update({ where: { id: releaseEvent.id }, data: { reason: 'Rewritten' } })).rejects.toBeDefined();
  });

  it('denies direct shared-role access to application records', async () => {
    const client = new Client({ connectionString });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE authenticated');
      await expect(client.query('SELECT driver_id FROM public.driver')).rejects.toMatchObject({ code: '42501' });
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  });
  it('persists immutable package audit evidence without rewriting a booked route snapshot', async () => {
    const packages = new TourPackagesService(prisma as never);
    const stops = [
      { stopType: StopType.PICKUP, locationName: 'Original pickup', formattedAddress: 'Synthetic A', activity: 'Meet', latitude: 10.3, longitude: 123.9, defaultStopMinutes: 0 },
      { stopType: StopType.DROPOFF, locationName: 'Original dropoff', formattedAddress: 'Synthetic B', activity: 'End', latitude: 10.4, longitude: 123.9, defaultStopMinutes: 0 },
    ];
    const tour = await packages.create(actorUserId, { packageName: 'Audit fixture', description: 'Synthetic only', basePrice: 100, estimatedDurationMinutes: 120, stops });
    await packages.setStatus(actorUserId, tour.id, PackageStatus.ACTIVE);
    const trip = await booking(27);
    await prisma.booking.update({ where: { id: trip.id }, data: { tourPackageId: tour.id, stops: { create: stops.map((stop, index) => ({
      stopType: stop.stopType, locationName: stop.locationName, formattedAddress: stop.formattedAddress, latitude: stop.latitude, longitude: stop.longitude, sequenceNumber: index + 1,
    })) } } });
    await packages.replaceStops(actorUserId, tour.id, { stops: stops.map(stop => ({ ...stop, locationName: 'Revised '+stop.locationName })) });
    await packages.setStatus(actorUserId, tour.id, PackageStatus.INACTIVE);
    expect(await packages.findForCustomers()).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: tour.id })]));
    expect((await prisma.bookingStop.findMany({ where: { bookingId: trip.id }, orderBy: { sequenceNumber: 'asc' } })).map(stop => stop.locationName)).toEqual(['Original pickup', 'Original dropoff']);
    const audit = await prisma.masterDataAudit.findFirstOrThrow({ where: { recordId: tour.id, action: 'REPLACE_STOPS' } });
    expect(audit.actorUserId).toBe(actorUserId);
    expect(audit.before).toMatchObject({ stops: expect.arrayContaining([expect.objectContaining({ locationName: 'Original pickup' })]) });
    expect(audit.after).toMatchObject({ stops: expect.arrayContaining([expect.objectContaining({ locationName: 'Revised Original pickup' })]) });
    await expect(prisma.masterDataAudit.update({ where: { id: audit.id }, data: { reason: 'Tampered' } })).rejects.toBeDefined();
    await expect(prisma.masterDataAudit.delete({ where: { id: audit.id } })).rejects.toBeDefined();
  });

  it('rolls a package edit back if its audit insert fails', async () => {
    const packages = new TourPackagesService(prisma as never);
    const tour = await packages.create(actorUserId, { packageName: 'Rollback original', description: 'Synthetic', basePrice: 1, estimatedDurationMinutes: 1, stops: [
      { stopType: StopType.PICKUP, locationName: 'A', formattedAddress: 'A', activity: 'Meet', latitude: 10.3, longitude: 123.9, defaultStopMinutes: 0 },
      { stopType: StopType.DROPOFF, locationName: 'B', formattedAddress: 'B', activity: 'End', latitude: 10.4, longitude: 123.9, defaultStopMinutes: 0 },
    ] });
    const failing = new TourPackagesService({ $transaction: (work: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      prisma.$transaction(tx => work(new Proxy(tx, { get(target, key) {
        if (key === 'masterDataAudit') return { create: async () => { throw new Error('Synthetic audit failure'); } };
        return Reflect.get(target, key);
      } }))),
    } as never);
    await expect(failing.update(actorUserId, tour.id, { packageName: 'Should roll back' })).rejects.toThrow('Synthetic audit failure');
    expect((await prisma.tourPackage.findUniqueOrThrow({ where: { id: tour.id } })).packageName).toBe('Rollback original');
    expect(await prisma.masterDataAudit.count({ where: { recordId: tour.id } })).toBe(1);
  });

  it('audits category visibility changes without mutating existing booking identity', async () => {
    const types = new VehicleTypesService(prisma as never);
    const before = await prisma.booking.findFirstOrThrow({ where: { vehicleTypeId } });
    await types.update(actorUserId, vehicleTypeId, { isActive: false });
    expect(await new BookingOptionsService(new VehicleTypesService(prisma as never)).vehicleTypes()).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: vehicleTypeId })]));
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: before.id } })).vehicleTypeId).toBe(vehicleTypeId);
    await types.update(actorUserId, vehicleTypeId, { isActive: true });
    expect(await prisma.masterDataAudit.count({ where: { recordId: vehicleTypeId, recordType: 'VEHICLE_TYPE' } })).toBe(2);
  });

  it('permits one winner when overlapping pricing rows are activated concurrently', async () => {
    const prices = new PricingConfigurationsService(prisma as never);
    const isolatedType = await prisma.vehicleType.create({ data: { vehicleType: VehicleTypeName.MINIBUS, isActive: false } });
    const request = { vehicleTypeId: isolatedType.id, baseRate: 1200, minAdjustmentPct: 0, maxAdjustmentPct: 0, effectiveFrom: '2199-01-01T00:00:00Z' };
    const first = await prices.create(actorUserId, request);
    const second = await prices.create(actorUserId, request);
    const results = await Promise.allSettled([prices.setActive(actorUserId, first.id, true), prices.setActive(actorUserId, second.id, true)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.pricingConfiguration.count({ where: { id: { in: [first.id, second.id] }, isActive: true } })).toBe(1);
    expect(await prisma.masterDataAudit.count({ where: { recordId: { in: [first.id, second.id] }, action: 'ACTIVATE' } })).toBe(1);
  });

  it('rolls back a failed switch and permits one confirmed replacement under concurrency', async () => {
    const prices = new PricingConfigurationsService(prisma as never);
    const type = await prisma.vehicleType.create({ data: { vehicleType: VehicleTypeName.SUV, isActive: false } });
    const request = { vehicleTypeId: type.id, baseRate: 1400, minAdjustmentPct: 0, maxAdjustmentPct: 0, effectiveFrom: '2000-01-01T00:00:00Z' };
    const original = await prices.create(actorUserId, request);
    const first = await prices.create(actorUserId, { ...request, baseRate: 1500 });
    const second = await prices.create(actorUserId, { ...request, baseRate: 1600 });
    await prices.setActive(actorUserId, original.id, true);
    const failing = new PricingConfigurationsService({
      $transaction: (callback: (tx: Prisma.TransactionClient) => Promise<unknown>) => prisma.$transaction(tx => callback(new Proxy(tx, { get(target, key) {
        if (key === 'masterDataAudit') return { create: async () => { throw new Error('Synthetic switch audit failure'); } };
        return Reflect.get(target, key);
      } }))),
    } as never);
    await expect(failing.switchActive(actorUserId, first.id, [original.id])).rejects.toThrow('Synthetic switch audit failure');
    expect((await prisma.pricingConfiguration.findUniqueOrThrow({ where: { id: original.id } })).isActive).toBe(true);
    expect((await prisma.pricingConfiguration.findUniqueOrThrow({ where: { id: first.id } })).isActive).toBe(false);
    const results = await Promise.allSettled([prices.switchActive(actorUserId, first.id, [original.id]), prices.switchActive(actorUserId, second.id, [original.id])]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.pricingConfiguration.count({ where: { vehicleTypeId: type.id, isActive: true } })).toBe(1);
    expect((await prisma.pricingConfiguration.findUniqueOrThrow({ where: { id: original.id } })).isActive).toBe(false);
    expect(await prisma.masterDataAudit.count({ where: { recordId: original.id, action: 'DEACTIVATE' } })).toBe(1);
  });
  it('versions payment policies, rolls back failed activation and preserves booking deadlines', async () => {
    const policies = new PaymentPoliciesService(prisma as never);
    const command = { daysBefore: 3, cutoffMinute: 1020, lateBookingMode: 'REJECT' as const, graceMinutes: 0, expectedActiveId: null, confirmed: true };
    const first = await policies.activate(actorUserId, command);
    const trip = await prisma.booking.create({ data: { customerUserId, vehicleTypeId, bookingType: BookingType.CUSTOM_TRIP, salesChannel: BookingSalesChannel.ONLINE, startDatetime: new Date('2099-12-10T04:00:00Z'), endDatetime: new Date('2099-12-10T05:00:00Z'), passengerCount: 1, bookingStatus: BookingStatus.AWAITING_PAYMENT, totalDistanceKm: '1.00', estimatedDurationMinutes: 60, finalQuotedPrice: '1200.00', paymentDueAt: new Date('2099-12-07T09:00:00Z'), paymentPolicySnapshot: { policyId: first.id, daysBefore: 3 } } });
    const failing = new PaymentPoliciesService({ $transaction: (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => prisma.$transaction(tx => work(new Proxy(tx, { get(target, key) {
      if (key === 'masterDataAudit') return { create: async () => { throw new Error('Synthetic policy audit failure'); } };
      return Reflect.get(target,key);
    } }))) } as never);
    await expect(failing.activate(actorUserId, { ...command, expectedActiveId: first.id })).rejects.toThrow('Synthetic policy audit failure');
    expect((await prisma.paymentPolicy.findUniqueOrThrow({ where: { id: first.id } })).isActive).toBe(true);
    const results = await Promise.allSettled([2,4].map(daysBefore => policies.activate(actorUserId, { ...command, daysBefore, expectedActiveId: first.id })));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.paymentPolicy.count({ where: { isActive: true } })).toBe(1);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: trip.id } })).paymentDueAt?.toISOString()).toBe('2099-12-07T09:00:00.000Z');
    await expect(prisma.booking.update({ where: { id: trip.id }, data: { paymentDueAt: new Date('2099-12-08') } })).rejects.toThrow();
    await expect(prisma.paymentPolicy.update({ where: { id: first.id }, data: { daysBefore: 1 } })).rejects.toThrow();
    expect(await prisma.$queryRaw<Array<{ allowed: boolean }>>`SELECT has_table_privilege('authenticated', 'public.payment_policy', 'SELECT,INSERT,UPDATE,DELETE') AS allowed`).toEqual([{ allowed: false }]);
  });
  it('blocks overdue checkout reuse and retains late verified funds in the support queue without allocation', async () => {
    const trip = await prisma.booking.create({ data: { customerUserId, vehicleTypeId, salesChannel: BookingSalesChannel.ONLINE, bookingType: BookingType.CUSTOM_TRIP, startDatetime: new Date('2099-12-20T04:00:00Z'), endDatetime: new Date('2099-12-20T05:00:00Z'), passengerCount: 1, bookingStatus: BookingStatus.AWAITING_PAYMENT, totalDistanceKm: '1.00', estimatedDurationMinutes: 60, finalQuotedPrice: '1200.00', paymentDueAt: new Date('2000-01-01'), paymentPolicySnapshot: { policyId: randomUUID(), timezone: 'Asia/Manila' } } });
    const sessionId = 'cs_' + randomUUID().replaceAll('-','');
    await prisma.paymongoCheckout.create({ data: { bookingId: trip.id, sessionId, checkoutUrl: 'https://checkout.paymongo.com/' + sessionId } });
    await prisma.payment.create({ data: { bookingId: trip.id, provider: 'paymongo:test', providerReference: sessionId, paymentChannel: PaymentChannel.ONLINE, paymentMethod: PaymentMethod.OTHER, amount: '1200.00', currency: 'PHP', paymentStatus: PaymentStatus.PENDING } });
    const allocation = { process: vi.fn() };
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY','sk_test_synthetic');vi.stubEnv('PAYMONGO_TEST_WEBHOOK_SECRET','synthetic');
    vi.stubEnv('PAYMONGO_TEST_SUCCESS_URL','http://localhost:3000/payments/paymongo/return');vi.stubEnv('PAYMONGO_TEST_CANCEL_URL','http://localhost:3000/payments/paymongo/return');
    const provider = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { id: sessionId, attributes: { livemode: false, payments: [{ attributes: { status: 'paid', amount: 120000, currency: 'PHP' } }] } } }) });
    vi.stubGlobal('fetch',provider);
    try {
      const service = new PaymongoService(prisma as never,allocation as never);
      await expect(service.createCheckout(customerUserId,trip.id)).rejects.toMatchObject({ status: 409 });
      expect(provider).not.toHaveBeenCalled();
      await service.reconcile(actorUserId,trip.id,'Synthetic delayed confirmation review');
      expect(await prisma.payment.count({ where: { bookingId: trip.id, paymentStatus: PaymentStatus.PAID } })).toBe(1);
      expect(await prisma.assignmentRequest.count({ where: { bookingId: trip.id } })).toBe(0);
      const queue = await payments.overdue(actorUserId,{ limit: 100 });
      expect(queue.items.find(row => row.bookingId === trip.id)).toMatchObject({ providerReview: 'KNOWN_SESSION', requiresFinancialReview: true });
      expect(allocation.process).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals();vi.unstubAllEnvs(); }
  });
});
