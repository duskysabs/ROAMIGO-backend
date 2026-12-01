import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../src/auth/auth.service.js';
import { DashboardController } from '../../src/dashboard/dashboard.controller.js';
import { DashboardService } from '../../src/dashboard/dashboard.service.js';

describe('Dashboard HTTP access', () => {
  let app: INestApplication;
  const actor = '00000000-0000-4000-8000-000000000001';
  const getUser = vi.fn();
  const dashboards = { booking: vi.fn(), accounting: vi.fn() };
  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [DashboardController], providers: [
      { provide: DashboardService, useValue: dashboards }, { provide: AuthService, useValue: { getUser } },
    ] }).compile();
    app = module.createNestApplication(); await app.init();
  });
  beforeEach(() => vi.resetAllMocks());
  afterAll(async () => { await app?.close(); });
  it('rejects anonymous reads and does not expose mutation routes', async () => {
    for (const section of ['booking','accounting']) {
      await request(app.getHttpServer()).get('/staff/dashboard/' + section).expect(401);
      await request(app.getHttpServer()).post('/staff/dashboard/' + section).expect(404);
    }
    expect(dashboards.booking).not.toHaveBeenCalled(); expect(dashboards.accounting).not.toHaveBeenCalled();
  });
  it.each([{ role: 'CUSTOMER' }, { role: 'DRIVER' }, { role: 'STAFF', isDriver: true }, { role: 'ADMIN', isDriver: true }])('denies non-operator HTTP access: %j', async ({role, ...flags}) => {
    getUser.mockResolvedValue({ id: actor, profile: { role }, ...flags });
    for (const section of ['booking','accounting']) await request(app.getHttpServer()).get('/staff/dashboard/' + section).set('Authorization','Bearer synthetic').expect(403);
    expect(dashboards.booking).not.toHaveBeenCalled(); expect(dashboards.accounting).not.toHaveBeenCalled();
  });
  it.each(['STAFF','ADMIN'])('passes only authenticated %s identity', async role => {
    getUser.mockResolvedValue({ id: actor, profile: { role } });
    dashboards.booking.mockResolvedValue({ totalBookings: 0 }); dashboards.accounting.mockResolvedValue({ grossCollections: '0.00' });
    await request(app.getHttpServer()).get('/staff/dashboard/booking?actorUserId=forged').set('Authorization','Bearer synthetic').expect(200);
    await request(app.getHttpServer()).get('/staff/dashboard/accounting').set('Authorization','Bearer synthetic').expect(200);
    expect(dashboards.booking).toHaveBeenCalledWith(actor); expect(dashboards.accounting).toHaveBeenCalledWith(actor);
  });
});
