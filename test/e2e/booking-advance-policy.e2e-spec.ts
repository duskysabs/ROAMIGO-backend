import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../src/auth/auth.service.js';
import { AdvancePolicyController } from '../../src/booking-options/advance-policy.controller.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

describe('Booking notice policy HTTP access and input validation', () => {
  let app: INestApplication;
  const getUser = vi.fn();
  const transaction = vi.fn();
  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [AdvancePolicyController], providers: [
      { provide: AuthService, useValue: { getUser } },
      { provide: PrismaService, useValue: { $transaction: transaction } },
    ] }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  beforeEach(() => vi.resetAllMocks());
  afterAll(async () => { await app?.close(); });
  it('requires authentication for both management endpoints', async () => {
    await request(app.getHttpServer()).get('/admin/booking-advance-policy').expect(401);
    await request(app.getHttpServer()).patch('/admin/booking-advance-policy').send({ minimumAdvanceDays: 3, expectedVersion: 1 }).expect(401);
    expect(transaction).not.toHaveBeenCalled();
  });
  it.each(['CUSTOMER', 'STAFF', 'DRIVER'])('denies %s management', async role => {
    getUser.mockResolvedValue({ id: 'actor', profile: { role } });
    await request(app.getHttpServer()).get('/admin/booking-advance-policy').set('Authorization', 'Bearer synthetic').expect(403);
    await request(app.getHttpServer()).patch('/admin/booking-advance-policy').set('Authorization', 'Bearer synthetic').send({ minimumAdvanceDays: 3, expectedVersion: 1 }).expect(403);
    expect(transaction).not.toHaveBeenCalled();
  });
  it.each([undefined, null, 0, -1, 1.5, '3', 3651])('rejects invalid minimum days %s', async minimumAdvanceDays => {
    getUser.mockResolvedValue({ id: 'actor', profile: { role: 'ADMIN' } });
    await request(app.getHttpServer()).patch('/admin/booking-advance-policy').set('Authorization', 'Bearer synthetic').send({ minimumAdvanceDays, expectedVersion: 1 }).expect(400);
    expect(transaction).not.toHaveBeenCalled();
  });
  it('requires a version and rejects unrecognized fields', async () => {
    getUser.mockResolvedValue({ id: 'actor', profile: { role: 'ADMIN' } });
    for (const body of [{ minimumAdvanceDays: 3 }, { minimumAdvanceDays: 3, expectedVersion: 0 }, { minimumAdvanceDays: 3, expectedVersion: 1, role: 'ADMIN' }]) {
      await request(app.getHttpServer()).patch('/admin/booking-advance-policy').set('Authorization', 'Bearer synthetic').send(body).expect(400);
    }
    expect(transaction).not.toHaveBeenCalled();
  });
});
