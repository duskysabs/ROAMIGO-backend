import { type INestApplication, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../src/auth/auth.service.js';
import { UserRole } from '../../src/generated/prisma/enums.js';
import { PaymentsController } from '../../src/payments/payments.controller.js';
import { PaymentsService } from '../../src/payments/payments.service.js';
import { PaymongoService } from '../../src/payments/paymongo.service.js';
import { AssignmentsController } from '../../src/assignments/assignments.controller.js';
import { AssignmentsService } from '../../src/assignments/assignments.service.js';

describe('Manual payment HTTP boundaries', () => {
  let app: INestApplication;
  const id = '00000000-0000-4000-8000-000000000001';
  const getUser = vi.fn();
  const payments = { record: vi.fn(), review: vi.fn(), listMine: vi.fn(), pending: vi.fn(), overdue: vi.fn() };
  const paymongo = { createCheckout: vi.fn(), acceptWebhook: vi.fn(), reconcile: vi.fn(), expireCheckout: vi.fn() };
  const assignments = { retry: vi.fn(), pending: vi.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PaymentsController, AssignmentsController],
      providers: [
        { provide: PaymentsService, useValue: payments },
        { provide: PaymongoService, useValue: paymongo },
        { provide: AssignmentsService, useValue: assignments },
        { provide: AuthService, useValue: { getUser } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  beforeEach(() => vi.resetAllMocks());
  afterAll(async () => { await app.close(); });

  it.each([UserRole.CUSTOMER, UserRole.DRIVER])('forbids %s payment approval', async (role) => {
    getUser.mockResolvedValue({ id, profile: { role } });
    await request(app.getHttpServer()).post(`/staff/payment-reviews/${id}/approve`).set('Authorization', 'Bearer token').send({ reason: 'Receipt checked' }).expect(403);
    expect(payments.review).not.toHaveBeenCalled();
  });

  it.each([UserRole.ADMIN, UserRole.STAFF])('allows %s to request payment verification', async (role) => {
    getUser.mockResolvedValue({ id, profile: { role } });
    payments.review.mockResolvedValue({ payment: { paymentStatus: 'PAID' }, assignment: { status: 'PENDING' } });
    await request(app.getHttpServer()).post(`/staff/payment-reviews/${id}/approve`).set('Authorization', 'Bearer token').send({ reason: 'Receipt checked' }).expect(201);
    expect(payments.review).toHaveBeenCalledWith(id, id, true, { reason: 'Receipt checked' });
  });

  it('rejects client-controlled status fields', async () => {
    getUser.mockResolvedValue({ id, profile: { role: UserRole.STAFF } });
    await request(app.getHttpServer()).post(`/staff/bookings/${id}/payments/manual`).set('Authorization', 'Bearer token')
      .send({ method: 'BANK_TRANSFER', reference: 'BANK-123', amount: '1200.00', reason: 'Receipt entered', paymentStatus: 'PAID' }).expect(400);
    expect(payments.record).not.toHaveBeenCalled();
  });

  it('normalizes receipt references and requires an exact decimal string', async () => {
    getUser.mockResolvedValue({ id, profile: { role: UserRole.STAFF } });
    payments.record.mockResolvedValue({ paymentStatus: 'PENDING' });
    await request(app.getHttpServer()).post(`/staff/bookings/${id}/payments/manual`).set('Authorization', 'Bearer token')
      .send({ method: 'BANK_TRANSFER', reference: ' bank-123 ', amount: '1200.00', reason: 'Receipt entered' }).expect(201);
    expect(payments.record).toHaveBeenCalledWith(id, id, expect.objectContaining({ reference: 'BANK-123' }));
    await request(app.getHttpServer()).post(`/staff/bookings/${id}/payments/manual`).set('Authorization', 'Bearer token')
      .send({ method: 'CASH', reference: 'CASH-123', amount: 1200, reason: 'Receipt entered' }).expect(400);
  });

  it('passes authenticated customer ownership to payment reads', async () => {
    getUser.mockResolvedValue({ id: 'customer', profile: { role: UserRole.CUSTOMER } });
    payments.listMine.mockResolvedValue([]);
    await request(app.getHttpServer()).get(`/bookings/${id}/payments`).set('Authorization', 'Bearer token').expect(200);
    expect(payments.listMine).toHaveBeenCalledWith('customer', id, expect.objectContaining({ limit: 20 }));
  });

  it('allows only customers to start their own test checkout', async () => {
    getUser.mockResolvedValue({ id, profile: { role: UserRole.STAFF } });
    await request(app.getHttpServer()).post(`/bookings/${id}/payments/paymongo/checkout`).set('Authorization', 'Bearer token').expect(403);
    getUser.mockResolvedValue({ id, profile: { role: UserRole.CUSTOMER } });
    paymongo.createCheckout.mockResolvedValue({ checkoutUrl: 'https://example.test/checkout', sessionId: 'cs_test' });
    await request(app.getHttpServer()).post(`/bookings/${id}/payments/paymongo/checkout`).set('Authorization', 'Bearer token').expect(201);
    expect(paymongo.createCheckout).toHaveBeenCalledWith(id, id);
    paymongo.createCheckout.mockClear();
    await request(app.getHttpServer()).post(`/bookings/${id}/payments/paymongo/checkout`).set('Authorization', 'Bearer token')
      .send({ amount: '1.00' }).expect(400);
    expect(paymongo.createCheckout).not.toHaveBeenCalled();
  });

  it('denies unauthenticated assignment retries', async () => {
    getUser.mockRejectedValue(new UnauthorizedException());
    await request(app.getHttpServer()).post(`/staff/assignment-requests/${id}/retry`).expect(401);
    expect(assignments.retry).not.toHaveBeenCalled();
  });

  it('protects overdue queue reads and bounds pagination', async () => {
    await request(app.getHttpServer()).get('/staff/payment-deadlines/overdue').expect(401);
    for (const role of [UserRole.CUSTOMER, UserRole.DRIVER]) {
      getUser.mockResolvedValue({ id, profile: { role } });
      await request(app.getHttpServer()).get('/staff/payment-deadlines/overdue').set('Authorization','Bearer synthetic').expect(403);
    }
    getUser.mockResolvedValue({ id, profile: { role: UserRole.STAFF } });
    payments.overdue.mockResolvedValue({ items: [], nextCursor: null });
    await request(app.getHttpServer()).get('/staff/payment-deadlines/overdue?limit=10').set('Authorization','Bearer synthetic').expect(200);
    expect(payments.overdue).toHaveBeenCalledWith(id, expect.objectContaining({ limit: 10 }));
    await request(app.getHttpServer()).get('/staff/payment-deadlines/overdue?limit=101').set('Authorization','Bearer synthetic').expect(400);
  });

  it('denies anonymous, Customer and Driver reconciliation requests', async () => {
    const endpoint = `/staff/bookings/${id}/payments/paymongo/reconcile`;
    await request(app.getHttpServer()).post(endpoint).send({ reason: 'Missing callback' }).expect(401);
    expect(getUser).not.toHaveBeenCalled();
    for (const role of [UserRole.CUSTOMER, UserRole.DRIVER]) {
      getUser.mockResolvedValue({ id, profile: { role } });
      await request(app.getHttpServer()).post(endpoint).set('Authorization', 'Bearer token').send({ reason: 'Missing callback' }).expect(403);
    }
    expect(paymongo.reconcile).not.toHaveBeenCalled();
  });

  it('denies anonymous and non-operator checkout expiry', async () => {
    const endpoint = `/staff/bookings/${id}/payments/paymongo/expire`;
    await request(app.getHttpServer()).post(endpoint).send({ reason: 'Close unpaid session' }).expect(401);
    for (const role of [UserRole.CUSTOMER, UserRole.DRIVER]) {
      getUser.mockResolvedValue({ id, profile: { role } });
      await request(app.getHttpServer()).post(endpoint).set('Authorization', 'Bearer token').send({ reason: 'Close unpaid session' }).expect(403);
    }
    expect(paymongo.expireCheckout).not.toHaveBeenCalled();
  });

  it.each([UserRole.ADMIN, UserRole.STAFF])('passes verified %s identity to checkout expiry', async role => {
    getUser.mockResolvedValue({ id, profile: { role } });
    paymongo.expireCheckout.mockResolvedValue({ expired: true, bookingCancelled: false });
    await request(app.getHttpServer()).post(`/staff/bookings/${id}/payments/paymongo/expire`).set('Authorization', 'Bearer token').send({ reason: ' Close unpaid session ' }).expect(201);
    expect(paymongo.expireCheckout).toHaveBeenCalledWith(id, id, 'Close unpaid session');
  });

  it('rejects expiry overrides and invalid references', async () => {
    getUser.mockResolvedValue({ id, profile: { role: UserRole.ADMIN } });
    const endpoint = `/staff/bookings/${id}/payments/paymongo/expire`;
    for (const body of [{ reason: '  ' }, { reason: 'x'.repeat(501) }, { reason: 'Close unpaid session', sessionId: 'cs_injected' }, { reason: 'Close unpaid session', paymentStatus: 'EXPIRED' }, { reason: 'Close unpaid session', actorUserId: id }]) {
      await request(app.getHttpServer()).post(endpoint).set('Authorization', 'Bearer token').send(body).expect(400);
    }
    await request(app.getHttpServer()).post('/staff/bookings/invalid/payments/paymongo/expire').set('Authorization', 'Bearer token').send({ reason: 'Close unpaid session' }).expect(400);
    expect(paymongo.expireCheckout).not.toHaveBeenCalled();
  });

  it.each([UserRole.ADMIN, UserRole.STAFF])('forwards verified %s identity and bounded reconciliation reason', async role => {
    getUser.mockResolvedValue({ id, profile: { role } });
    paymongo.reconcile.mockResolvedValue({ reconciled: true });
    await request(app.getHttpServer()).post(`/staff/bookings/${id}/payments/paymongo/reconcile`).set('Authorization', 'Bearer token').send({ reason: ' Missing callback ' }).expect(201);
    expect(paymongo.reconcile).toHaveBeenCalledWith(id, id, 'Missing callback');
  });

  it('rejects reconciliation overrides and invalid identifiers or reasons', async () => {
    getUser.mockResolvedValue({ id, profile: { role: UserRole.ADMIN } });
    const endpoint = `/staff/bookings/${id}/payments/paymongo/reconcile`;
    for (const body of [{ reason: '  ' }, { reason: 'x'.repeat(501) }, { reason: 'Missing callback', amount: '1.00' }, { reason: 'Missing callback', sessionId: 'cs_injected' }, { reason: 'Missing callback', actorUserId: id }]) {
      await request(app.getHttpServer()).post(endpoint).set('Authorization', 'Bearer token').send(body).expect(400);
    }
    await request(app.getHttpServer()).post('/staff/bookings/invalid/payments/paymongo/reconcile').set('Authorization', 'Bearer token').send({ reason: 'Missing callback' }).expect(400);
    expect(paymongo.reconcile).not.toHaveBeenCalled();
  });
});
