import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../src/auth/auth.service.js';
import { PaymentPoliciesController } from '../../src/payment-policies/payment-policies.controller.js';
import { PaymentPoliciesService } from '../../src/payment-policies/payment-policies.service.js';

describe('Admin payment policy HTTP boundary', () => {
  let app: INestApplication;
  const actor = '00000000-0000-4000-8000-000000000001';
  const getUser = vi.fn();
  const policies = { list: vi.fn(), activate: vi.fn() };
  const body = { daysBefore: 3, cutoffMinute: 1020, lateBookingMode: 'REJECT', graceMinutes: 0, expectedActiveId: null, confirmed: true };
  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [PaymentPoliciesController], providers: [{ provide: PaymentPoliciesService, useValue: policies }, { provide: AuthService, useValue: { getUser } }] }).compile();
    app = module.createNestApplication(); app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })); await app.init();
  });
  beforeEach(() => vi.resetAllMocks());
  afterAll(async () => { await app?.close(); });
  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/admin/payment-policies').expect(401);
    await request(app.getHttpServer()).post('/admin/payment-policies/activate').send(body).expect(401);
  });
  it.each(['CUSTOMER','STAFF','DRIVER'])('denies %s management', async role => {
    getUser.mockResolvedValue({ id: actor, profile: { role } });
    await request(app.getHttpServer()).get('/admin/payment-policies').set('Authorization','Bearer synthetic').expect(403);
    await request(app.getHttpServer()).post('/admin/payment-policies/activate').set('Authorization','Bearer synthetic').send(body).expect(403);
    expect(policies.activate).not.toHaveBeenCalled();
  });
  it('forwards only verified Admin identity and validates policy commands', async () => {
    getUser.mockResolvedValue({ id: actor, profile: { role: 'ADMIN' } });
    policies.activate.mockResolvedValue({ id: actor });
    await request(app.getHttpServer()).post('/admin/payment-policies/activate').set('Authorization','Bearer synthetic').send(body).expect(201);
    expect(policies.activate).toHaveBeenCalledWith(actor, body);
    policies.activate.mockClear();
    await request(app.getHttpServer()).post('/admin/payment-policies/activate').set('Authorization','Bearer synthetic').send({ ...body, automaticCancellationEnabled: true }).expect(201);
    expect(policies.activate).toHaveBeenCalledWith(actor, { ...body, automaticCancellationEnabled: true });
    policies.activate.mockClear();
    for (const invalid of [{ ...body, confirmed: false }, { ...body, daysBefore: 31 }, { ...body, cutoffMinute: 1440 }, { ...body, expectedActiveId: 'unknown' }, { ...body, role: 'ADMIN' }, { ...body, automaticCancellationEnabled: 'true' }, { ...body, automaticCancellationEnabled: null }]) {
      await request(app.getHttpServer()).post('/admin/payment-policies/activate').set('Authorization','Bearer synthetic').send(invalid).expect(400);
    }
    expect(policies.activate).not.toHaveBeenCalled();
  });
});
