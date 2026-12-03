import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../src/auth/auth.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { RecordsService } from '../../src/staff/records.service.js';
import { RecordsController } from '../../src/staff/records.controller.js';

describe('Operational record HTTP boundary', () => {
  let app: INestApplication;
  const getUser = vi.fn();
  const tx = {
    userProfile: { findUnique: vi.fn() },
    payment: { findMany: vi.fn(), count: vi.fn() },
  };
  const transaction = vi.fn((callback: (client: typeof tx) => unknown) => callback(tx));
  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [RecordsController], providers: [RecordsService,
      { provide: AuthService, useValue: { getUser } },
      { provide: PrismaService, useValue: { $transaction: transaction } },
    ] }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({ id: 'operator', isDriver: false, profile: { role: 'ADMIN' } });
    tx.userProfile.findUnique.mockResolvedValue({ role: 'ADMIN', accountStatus: 'ACTIVE' });
    tx.payment.findMany.mockResolvedValue([]);
    tx.payment.count.mockResolvedValue(0);
  });
  afterAll(async () => app?.close());

  it('denies anonymous, Customer and Driver access before financial reads', async () => {
    await request(app.getHttpServer()).get('/staff/records/payments').expect(401);
    for (const identity of [{ profile: { role: 'CUSTOMER' } }, { isDriver: true, profile: { role: 'STAFF' } }]) {
      getUser.mockResolvedValue({ id: 'other', ...identity });
      await request(app.getHttpServer()).get('/staff/records/payments').set('Authorization', 'Bearer test').expect(403);
    }
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects broad pagination, foreign fields and invalid months', async () => {
    for (const query of ['limit=101', 'page=0', 'actorUserId=forged', 'month=2026-13', 'view=APPROVED']) {
      await request(app.getHttpServer()).get('/staff/records/payments?' + query).set('Authorization', 'Bearer test').expect(400);
    }
    expect(transaction).not.toHaveBeenCalled();
  });

  it('returns the live payment list to an active operator', async () => {
    const response = await request(app.getHttpServer()).get('/staff/records/payments?view=history').set('Authorization', 'Bearer test').expect(200);
    expect(response.body).toEqual({ page: 1, total: 0, rows: [], metrics: [] });
    expect(tx.userProfile.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'operator' } }));
    expect(tx.payment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { paymentStatus: { not: 'PENDING' } } }));
  });
});
