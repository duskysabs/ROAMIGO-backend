import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../src/auth/auth.service.js';
import { UserRole } from '../../src/generated/prisma/enums.js';
import { DriverController, DriverResponseController, TripCompletionController } from '../../src/driver/driver.controller.js';
import { DriverService } from '../../src/driver/driver.service.js';
import { DriverTurnaroundController, StaffTurnaroundController } from '../../src/driver/turnaround.controller.js';
import { TurnaroundService } from '../../src/driver/turnaround.service.js';
import { PaymentsController } from '../../src/payments/payments.controller.js';
import { PaymentsService } from '../../src/payments/payments.service.js';
import { PaymongoService } from '../../src/payments/paymongo.service.js';

describe('Driver HTTP access and command validation', () => {
  let app: INestApplication;
  const id = '00000000-0000-4000-8000-000000000001';
  const getUser = vi.fn();
  const drivers = { me: vi.fn(), list: vi.fn(), detail: vi.fn(), navigation: vi.fn(), act: vi.fn(), processExpired: vi.fn(), completion: vi.fn() };
  const turnarounds = { current: vi.fn(), completeItem: vi.fn(), reportIssue: vi.fn(), list: vi.fn(), resolveIssue: vi.fn(), release: vi.fn() };
  const payments = { pending: vi.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [DriverController, DriverResponseController, TripCompletionController, DriverTurnaroundController, StaffTurnaroundController, PaymentsController],
      providers: [ { provide: AuthService, useValue: { getUser } }, { provide: DriverService, useValue: drivers }, { provide: TurnaroundService, useValue: turnarounds }, { provide: PaymentsService, useValue: payments }, { provide: PaymongoService, useValue: {} } ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  beforeEach(() => { vi.resetAllMocks(); });
  afterAll(async () => { await app.close(); });

  it('routes Driver turnaround ownership through the server identity and rejects privilege fields', async () => {
    getUser.mockResolvedValue({ id: 'driver-user', isDriver: true, profile: { role: UserRole.STAFF } });
    for (const action of ['release', 'resolve-issue'] as const) {
      turnarounds[action === 'release' ? 'release' : 'resolveIssue'].mockResolvedValue({ id, status: 'READY' });
      await request(app.getHttpServer()).post(`/driver/turnarounds/${id}/${action}`).set('Authorization', 'Bearer token').send({ reason: 'Checks completed' }).expect(201);
      expect(turnarounds[action === 'release' ? 'release' : 'resolveIssue']).toHaveBeenCalledWith('driver-user', id, 'Checks completed', true);
      await request(app.getHttpServer()).post(`/driver/turnarounds/${id}/${action}`).set('Authorization', 'Bearer token').send({ reason: 'Checks completed', driverId: 'other' }).expect(400);
    }
    getUser.mockResolvedValue({ id: 'operator', isDriver: false, profile: { role: UserRole.ADMIN } });
    await request(app.getHttpServer()).post(`/driver/turnarounds/${id}/release`).set('Authorization', 'Bearer token').send({ reason: 'Checks completed' }).expect(403);
  });

  it('allows a driver-linked Staff identity through Driver routes', async () => {
    getUser.mockResolvedValue({ id: 'driver-user', isDriver: true, profile: { role: UserRole.STAFF } });
    drivers.list.mockResolvedValue({ items: [], nextCursor: null });
    await request(app.getHttpServer()).get('/driver/assignments').set('Authorization', 'Bearer token').expect(200);
    expect(drivers.list).toHaveBeenCalledWith('driver-user', expect.objectContaining({ limit: 20 }));
  });

  it.each([UserRole.CUSTOMER, UserRole.STAFF, UserRole.ADMIN])('rejects a non-driver %s identity', async (role) => {
    getUser.mockResolvedValue({ id: 'other-user', isDriver: false, profile: { role } });
    await request(app.getHttpServer()).get(`/driver/assignments/${id}`).set('Authorization', 'Bearer token').expect(403);
    expect(drivers.detail).not.toHaveBeenCalled();
  });

  it('does not let the driver-linked identity inherit payment queue access', async () => {
    getUser.mockResolvedValue({ id: 'driver-user', isDriver: true, profile: { role: UserRole.STAFF } });
    await request(app.getHttpServer()).get('/staff/payment-reviews').set('Authorization', 'Bearer token').set('X-Is-Driver', 'false').expect(403);
    expect(payments.pending).not.toHaveBeenCalled();
  });

  it('restricts full completion snapshots to non-driver operators', async () => {
    getUser.mockResolvedValue({ id: 'driver-user', isDriver: true, profile: { role: UserRole.STAFF } });
    await request(app.getHttpServer()).get(`/staff/trip-completions/${id}`).set('Authorization', 'Bearer token').expect(403);
    expect(drivers.completion).not.toHaveBeenCalled();
    getUser.mockResolvedValue({ id: 'operator', isDriver: false, profile: { role: UserRole.ADMIN } });
    drivers.completion.mockResolvedValue({ completionSnapshot: { version: 1 } });
    await request(app.getHttpServer()).get(`/staff/trip-completions/${id}`).set('Authorization', 'Bearer token').expect(200);
    expect(drivers.completion).toHaveBeenCalledWith('operator', id);
  });

  it('rejects invented client state and price fields', async () => {
    getUser.mockResolvedValue({ id: 'driver-user', isDriver: true, profile: { role: UserRole.STAFF } });
    await request(app.getHttpServer()).post(`/driver/trips/${id}/start`).set('Authorization', 'Bearer token').send({ tripState: 'ENDED', finalQuotedPrice: 1 }).expect(400);
    expect(drivers.act).not.toHaveBeenCalled();
  });

  it('passes only the server-selected command and authenticated actor', async () => {
    getUser.mockResolvedValue({ id: 'driver-user', isDriver: true, profile: { role: UserRole.STAFF } });
    drivers.act.mockResolvedValue({ tripState: 'ACKNOWLEDGED' });
    await request(app.getHttpServer()).post(`/driver/assignments/${id}/acknowledge`).set('Authorization', 'Bearer token').send({}).expect(201);
    expect(drivers.act).toHaveBeenCalledWith('driver-user', id, 'ACKNOWLEDGED', undefined);
  });

  it('denies timeout processing to a Driver but allows a non-driver operator', async () => {
    getUser.mockResolvedValue({ id: 'driver-user', isDriver: true, profile: { role: UserRole.STAFF } });
    await request(app.getHttpServer()).post('/staff/driver-responses/process-expired').set('Authorization', 'Bearer token').send({ limit: 20 }).expect(403);
    getUser.mockResolvedValue({ id: 'operator', isDriver: false, profile: { role: UserRole.STAFF } });
    drivers.processExpired.mockResolvedValue({ processed: 0, outcomes: [] });
    await request(app.getHttpServer()).post('/staff/driver-responses/process-expired').set('Authorization', 'Bearer token').send({ limit: 20 }).expect(201);
    expect(drivers.processExpired).toHaveBeenCalledWith('operator', 20);
  });

  it('allows only the Driver to complete validated turnaround checklist items', async () => {
    getUser.mockResolvedValue({ id: 'driver-user', isDriver: true, profile: { role: UserRole.STAFF } });
    turnarounds.completeItem.mockResolvedValue({ id, status: 'OPEN' });
    await request(app.getHttpServer()).post(`/driver/turnarounds/${id}/items/CLEANING/complete`)
      .set('Authorization', 'Bearer token').send({}).expect(201);
    expect(turnarounds.completeItem).toHaveBeenCalledWith('driver-user', id, 'CLEANING');
    await request(app.getHttpServer()).post(`/driver/turnarounds/${id}/items/INVENTED/complete`)
      .set('Authorization', 'Bearer token').send({}).expect(400);
  });

  it('keeps turnaround release restricted to non-driver Staff with a reason', async () => {
    getUser.mockResolvedValue({ id: 'driver-user', isDriver: true, profile: { role: UserRole.STAFF } });
    await request(app.getHttpServer()).post(`/staff/turnarounds/${id}/release`)
      .set('Authorization', 'Bearer token').send({ reason: 'All checks passed' }).expect(403);
    getUser.mockResolvedValue({ id: 'operator', isDriver: false, profile: { role: UserRole.STAFF } });
    await request(app.getHttpServer()).post(`/staff/turnarounds/${id}/release`)
      .set('Authorization', 'Bearer token').send({ reason: 'x' }).expect(400);
    turnarounds.release.mockResolvedValue({ id, status: 'RELEASED' });
    await request(app.getHttpServer()).post(`/staff/turnarounds/${id}/release`)
      .set('Authorization', 'Bearer token').send({ reason: 'All checks passed' }).expect(201);
    expect(turnarounds.release).toHaveBeenCalledWith('operator', id, 'All checks passed');
  });
});
