import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { Test as HttpTest } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../src/auth/auth.service.js';
import { UserRole } from '../../src/generated/prisma/enums.js';
import { BookingsController } from '../../src/bookings/bookings.controller.js';
import { BookingsService } from '../../src/bookings/bookings.service.js';
import { UnpaidCancellationsService } from '../../src/bookings/unpaid-cancellations.service.js';
import { BookingReviewsController } from '../../src/bookings/booking-reviews.controller.js';
import { BookingReviewsService } from '../../src/bookings/booking-reviews.service.js';

describe('Booking Review HTTP access and command validation', () => {
  let app: INestApplication;
  const id = '00000000-0000-4000-8000-000000000001';
  const getUser = vi.fn();
  const reviews = { listPending: vi.fn(), findPending: vi.fn(), recordOutsourcedDetails: vi.fn(), rejectByStaff: vi.fn(), decide: vi.fn(), manageClaim: vi.fn() };
  const offer = { expectedVersion: 0, customerTerms: 'Synthetic customer terms', vehicleModel: 'Synthetic van', plateNumber: 'TEST', vehicleProvider: 'Synthetic provider', driverName: 'Synthetic Driver', driverContact: 'Synthetic contact', agreedCost: 1000 };
  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [BookingsController, BookingReviewsController], providers: [
      { provide: AuthService, useValue: { getUser } }, { provide: BookingReviewsService, useValue: reviews },
      { provide: BookingsService, useValue: {} }, { provide: UnpaidCancellationsService, useValue: {} },
    ] }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  beforeEach(() => { vi.resetAllMocks(); });
  afterAll(async () => { await app?.close(); });

  it.each([null, UserRole.CUSTOMER, UserRole.DRIVER])('denies %s Staff review access on every route', async role => {
    getUser.mockResolvedValue({ id, profile: { role } });
    const authorize = (call: HttpTest) => role ? call.set('Authorization', 'Bearer synthetic') : call;
    const status = role ? 403 : 401;
    await authorize(request(app.getHttpServer()).get('/staff/booking-reviews')).expect(status);
    await authorize(request(app.getHttpServer()).get(`/staff/booking-reviews/${id}`)).expect(status);
    await authorize(request(app.getHttpServer()).put(`/staff/booking-reviews/${id}/outsourced-details`)).send(offer).expect(status);
    await authorize(request(app.getHttpServer()).post(`/staff/booking-reviews/${id}/reject`)).send({ reason: 'Synthetic refusal' }).expect(status);
    for (const action of ['claim', 'release', 'takeover']) await authorize(request(app.getHttpServer()).post(`/staff/booking-reviews/${id}/${action}`)).send({ expectedVersion: 0, reason: 'Synthetic handover' }).expect(status);
    for (const action of Object.values(reviews)) expect(action).not.toHaveBeenCalled();
  });

  it.each([UserRole.STAFF, UserRole.ADMIN])('forwards the verified %s identity on reads and writes', async role => {
    getUser.mockResolvedValue({ id, profile: { role } });
    reviews.listPending.mockResolvedValue([]); reviews.findPending.mockResolvedValue({ id });
    reviews.recordOutsourcedDetails.mockResolvedValue({ id }); reviews.rejectByStaff.mockResolvedValue({ bookingId: id });
    await request(app.getHttpServer()).get('/staff/booking-reviews').set('Authorization', 'Bearer synthetic').expect(200);
    await request(app.getHttpServer()).get(`/staff/booking-reviews/${id}`).set('Authorization', 'Bearer synthetic').expect(200);
    await request(app.getHttpServer()).put(`/staff/booking-reviews/${id}/outsourced-details`).set('Authorization', 'Bearer synthetic').send(offer).expect(200);
    await request(app.getHttpServer()).post(`/staff/booking-reviews/${id}/reject`).set('Authorization', 'Bearer synthetic').send({ reason: ' Synthetic refusal ' }).expect(201);
    expect(reviews.listPending).toHaveBeenCalledWith(id); expect(reviews.findPending).toHaveBeenCalledWith(id, id);
    expect(reviews.recordOutsourcedDetails).toHaveBeenCalledWith(id, id, offer);
    expect(reviews.rejectByStaff).toHaveBeenCalledWith(id, id, 'Synthetic refusal');
  });

  it('rejects malformed identifiers and whitespace-only resource details or close reasons', async () => {
    getUser.mockResolvedValue({ id, profile: { role: UserRole.STAFF } });
    await request(app.getHttpServer()).get('/staff/booking-reviews/not-a-uuid').set('Authorization', 'Bearer synthetic').expect(400);
    await request(app.getHttpServer()).post(`/staff/booking-reviews/${id}/reject`).set('Authorization', 'Bearer synthetic').send({ reason: '   ' }).expect(400);
    await request(app.getHttpServer()).put(`/staff/booking-reviews/${id}/outsourced-details`).set('Authorization', 'Bearer synthetic').send({ ...offer, vehicleProvider: '   ' }).expect(400);
    expect(reviews.recordOutsourcedDetails).not.toHaveBeenCalled(); expect(reviews.rejectByStaff).not.toHaveBeenCalled();
  });

  it('uses the Customer identity for decisions and denies Driver-linked operators', async () => {
    getUser.mockResolvedValue({ id, profile: { role: UserRole.CUSTOMER } }); reviews.decide.mockResolvedValue({ bookingId: id });
    await request(app.getHttpServer()).post(`/bookings/${id}/review-decision`).set('Authorization', 'Bearer synthetic').send({ decision: 'APPROVE', offerVersion: 1 }).expect(201);
    expect(reviews.decide).toHaveBeenCalledWith(id, id, { decision: 'APPROVE', offerVersion: 1 });
    getUser.mockResolvedValue({ id, profile: { role: UserRole.STAFF }, isDriver: true });
    await request(app.getHttpServer()).get('/staff/booking-reviews').set('Authorization', 'Bearer synthetic').expect(403);
    await request(app.getHttpServer()).post(`/bookings/${id}/review-decision`).set('Authorization', 'Bearer synthetic').send({ decision: 'REJECT', offerVersion: 1 }).expect(403);
    expect(reviews.decide).toHaveBeenCalledOnce();
  });

  it('requires versioned Staff terms and rejects injected or malformed consent fields', async () => {
    getUser.mockResolvedValue({ id, profile: { role: UserRole.STAFF } });
    for (const change of [{ expectedVersion: undefined }, { expectedVersion: -1 }, { customerTerms: '   ' }, { actorUserId: id }]) {
      await request(app.getHttpServer()).put(`/staff/booking-reviews/${id}/outsourced-details`).set('Authorization', 'Bearer synthetic').send({ ...offer, ...change }).expect(400);
    }
    expect(reviews.recordOutsourcedDetails).not.toHaveBeenCalled();
    getUser.mockResolvedValue({ id, profile: { role: UserRole.CUSTOMER } });
    for (const body of [{ decision: 'APPROVE', offerVersion: 0 }, { decision: 'REJECT', offerVersion: 1.5 }, { decision: 'APPROVE', offerVersion: 1, actorUserId: id }]) {
      await request(app.getHttpServer()).post(`/bookings/${id}/review-decision`).set('Authorization', 'Bearer synthetic').send(body).expect(400);
    }
    expect(reviews.decide).not.toHaveBeenCalled();
  });

  it('forwards verified claim actors and restricts takeover to Admin with a reason', async () => {
    getUser.mockResolvedValue({ id, profile: { role: UserRole.STAFF } }); reviews.manageClaim.mockResolvedValue({ version: 1 });
    await request(app.getHttpServer()).post(`/staff/booking-reviews/${id}/claim`).set('Authorization', 'Bearer synthetic').send({ expectedVersion: 0 }).expect(201);
    expect(reviews.manageClaim).toHaveBeenCalledWith(id, id, 'claim', 0);
    await request(app.getHttpServer()).post(`/staff/booking-reviews/${id}/takeover`).set('Authorization', 'Bearer synthetic').send({ expectedVersion: 1, reason: 'Unavailable handler' }).expect(403);
    await request(app.getHttpServer()).post(`/staff/booking-reviews/${id}/release`).set('Authorization', 'Bearer synthetic').send({ expectedVersion: 1, reason: ' Shift change ' }).expect(201);
    expect(reviews.manageClaim).toHaveBeenCalledWith(id, id, 'release', 1, 'Shift change');
    getUser.mockResolvedValue({ id, profile: { role: UserRole.ADMIN } });
    await request(app.getHttpServer()).post(`/staff/booking-reviews/${id}/takeover`).set('Authorization', 'Bearer synthetic').send({ expectedVersion: 1, reason: 'Unavailable handler' }).expect(201);
    expect(reviews.manageClaim).toHaveBeenCalledWith(id, id, 'takeover', 1, 'Unavailable handler');
  });

  it('rejects claim actor injection, missing versions and blank handover reasons', async () => {
    getUser.mockResolvedValue({ id, profile: { role: UserRole.ADMIN } });
    for (const [action, body] of [['claim', {}], ['claim', { expectedVersion: 0, claimedByUserId: id }], ['release', { expectedVersion: 1, reason: ' ' }], ['takeover', { expectedVersion: -1, reason: 'Synthetic handover' }]] as const) {
      await request(app.getHttpServer()).post(`/staff/booking-reviews/${id}/${action}`).set('Authorization', 'Bearer synthetic').send(body).expect(400);
    }
    expect(reviews.manageClaim).not.toHaveBeenCalled();
  });
});
