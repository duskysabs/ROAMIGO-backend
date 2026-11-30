import { HttpStatus, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { HealthModule } from '../../src/health/health.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

describe('Health HTTP endpoints', () => {
  let app: INestApplication<App>;
  const assertReady = vi.fn();

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [HealthModule] })
      .overrideProvider(PrismaService).useValue({ assertReady }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => app.close());

  it('reports liveness without touching the database', async () => {
    const response = await request(app.getHttpServer()).get('/health/live').expect(HttpStatus.OK);
    expect(response.body.status).toBe('ok');
    expect(assertReady).not.toHaveBeenCalled();
  });

  it('reports readiness and safely masks failures', async () => {
    assertReady.mockResolvedValueOnce(undefined);
    await request(app.getHttpServer()).get('/health/ready').expect(HttpStatus.OK);
    assertReady.mockRejectedValueOnce(new Error('postgresql://secret-host/private'));
    const response = await request(app.getHttpServer()).get('/health/ready').expect(HttpStatus.SERVICE_UNAVAILABLE);
    expect(response.text).not.toContain('secret-host');
    expect(response.body.status).toBe('not_ready');
  });
});
