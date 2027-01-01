import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { setupApiDocumentation } from '../../src/openapi/api-documentation.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

describe('Scalar and OpenAPI documentation', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue({})
      .compile();
    app = module.createNestApplication();
    setupApiDocumentation(app);
    await app.init();
  });

  afterAll(async () => app.close());

  it('publishes every declared controller operation in OpenAPI', async () => {
    const response = await request(app.getHttpServer()).get('/openapi.json').expect(200);
    const operations = Object.values(response.body.paths as Record<string, Record<string, unknown>>)
      .flatMap(path => Object.keys(path).filter(method => ['get', 'post', 'put', 'patch', 'delete'].includes(method)));
    expect(operations).toHaveLength(122);
    expect(response.body.components.securitySchemes.partnerKey).toMatchObject({
      type: 'apiKey',
      in: 'header',
      name: 'X-API-Key',
    });
    for (const path of [
      '/partner/v1/tour-packages',
      '/partner/v1/tour-packages/{id}',
      '/partner/v1/vehicle-types',
      '/partner/v1/booking-policy',
    ]) {
      expect(response.body.paths[path]?.get?.security).toEqual([{ partnerKey: [] }]);
    }
    for (const [path, method] of [
      ['/admin/integrations', 'get'],
      ['/admin/integrations', 'post'],
      ['/admin/integrations/{id}/revoke', 'post'],
    ]) {
      expect(response.body.paths[path]?.[method]?.security).toEqual([{ bearer: [] }]);
    }
    for (const action of ['request', 'verify', 'reset']) {
      expect(response.body.paths[`/auth/password-recovery/${action}`]?.post).toMatchObject({
        security: [],
        tags: ['Authentication'],
      });
    }
    for (const [path, method] of [
      ['/staff/records/{resource}', 'get'],
      ['/staff/records/bookings/{id}', 'get'],
      ['/user-profiles/me', 'get'],
      ['/driver/turnarounds/{turnaroundId}/release', 'post'],
      ['/driver/turnarounds/{turnaroundId}/resolve-issue', 'post'],
    ]) {
      expect(response.body.paths[path][method].security).toEqual([{ bearer: [] }]);
    }
    expect(response.body.paths['/staff/workspace/{resource}'].get.security).toEqual([{ bearer: [] }]);
    for (const section of ['booking', 'accounting']) {
      expect(response.body.paths['/staff/dashboard/' + section].get.security).toEqual([{ bearer: [] }]);
    }
    expect(response.body.paths['/health/live'].get.security).toEqual([]);
    expect(response.body.paths['/booking-options/advance-policy'].get.security).toEqual([]);
    expect(response.body.paths['/admin/booking-advance-policy'].patch.security).toEqual([{ bearer: [] }]);
    expect(response.body.paths['/staff/dashboard/summary'].get.security).toEqual([{ bearer: [] }]);
    expect(response.body.paths['/driver/turnarounds/{turnaroundId}/items/{item}/complete'].post.summary).toBe('Complete a turnaround checklist item');
  });

  it('serves the interactive Scalar reference', async () => {
    const response = await request(app.getHttpServer()).get('/docs').expect(200);
    expect(response.text).toContain('ROAMIGO API Reference');
  });
});
