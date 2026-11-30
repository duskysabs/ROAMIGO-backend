import { HttpStatus, ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { AuthService } from '../../src/auth/auth.service.js';
import { DashboardService } from '../../src/dashboard/dashboard.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

describe('Staff dashboard HTTP access', () => {
  let app: INestApplication<App>;
  const getUser = vi.fn();
  const summary = vi.fn();

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue({})
      .overrideProvider(AuthService).useValue({ getUser })
      .overrideProvider(DashboardService).useValue({ summary })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({ id: 'staff-user', profile: { role: 'STAFF' }, isDriver: false });
    summary.mockResolvedValue({ asOf: new Date(), bookings: {}, accounting: {}, overdueUnpaid: {}, assignments: {} });
  });
  afterAll(async () => app.close());

  it('requires authentication and an allowed role', async () => {
    await request(app.getHttpServer()).get('/staff/dashboard/summary').expect(HttpStatus.UNAUTHORIZED);
    getUser.mockResolvedValueOnce({ id: 'customer', profile: { role: 'CUSTOMER' }, isDriver: false });
    await request(app.getHttpServer()).get('/staff/dashboard/summary').set('Authorization', 'Bearer token').expect(HttpStatus.FORBIDDEN);
    getUser.mockResolvedValueOnce({ id: 'driver', profile: { role: 'STAFF' }, isDriver: true });
    await request(app.getHttpServer()).get('/staff/dashboard/summary').set('Authorization', 'Bearer token').expect(HttpStatus.FORBIDDEN);
    expect(summary).not.toHaveBeenCalled();
  });

  it('passes the authenticated actor and validated bound', async () => {
    await request(app.getHttpServer()).get('/staff/dashboard/summary?limit=12')
      .set('Authorization', 'Bearer token').expect(HttpStatus.OK);
    expect(summary).toHaveBeenCalledWith('staff-user', 12);
    await request(app.getHttpServer()).get('/staff/dashboard/summary?limit=51')
      .set('Authorization', 'Bearer token').expect(HttpStatus.BAD_REQUEST);
    expect(summary).toHaveBeenCalledOnce();
  });
});
