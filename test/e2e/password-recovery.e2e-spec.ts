import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PasswordRecoveryController } from '../../src/auth/password-recovery.controller.js';
import { PasswordRecoveryService } from '../../src/auth/password-recovery.service.js';
import { PasswordRecoveryRateLimitGuard } from '../../src/auth/guards/password-recovery-rate-limit.guard.js';

describe('Password recovery HTTP boundaries', () => {
  let app: INestApplication;
  const recovery = { request: vi.fn(), verify: vi.fn(), verifySession: vi.fn(), reset: vi.fn() };
  beforeEach(async () => {
    vi.resetAllMocks();
    recovery.request.mockResolvedValue({ message: 'Generic confirmation' });
    recovery.verify.mockResolvedValue({ ticket: 't'.repeat(43), expiresIn: 600 });
    recovery.verifySession.mockResolvedValue({ ticket: 't'.repeat(43), expiresIn: 600 });
    recovery.reset.mockResolvedValue({ message: 'Password updated' });
    const module = await Test.createTestingModule({ controllers: [PasswordRecoveryController], providers: [PasswordRecoveryRateLimitGuard, { provide: PasswordRecoveryService, useValue: recovery }] }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  afterEach(async () => { await app.close(); });
  it('normalizes email and exposes no cacheable reset credentials', async () => {
    const response = await request(app.getHttpServer()).post('/auth/password-recovery/request').send({ email: ' Synthetic@Example.com ' }).expect(202);
    expect(recovery.request).toHaveBeenCalledWith('synthetic@example.com');
    expect(response.headers['cache-control']).toBe('no-store');
  });
  it('only accepts the dedicated recovery inputs, not redirects or target user IDs', async () => {
    await request(app.getHttpServer()).post('/auth/password-recovery/request').send({ email: 'synthetic@example.com', redirectTo: 'https://other.example' }).expect(400);
    await request(app.getHttpServer()).post('/auth/password-recovery/verify').send({ tokenHash: 'a'.repeat(64), type: 'signup' }).expect(400);
    await request(app.getHttpServer()).post('/auth/password-recovery/reset').send({ ticket: 't'.repeat(43), password: 'Synthetic-password', userId: 'another-user' }).expect(400);
    expect(recovery.request).not.toHaveBeenCalled(); expect(recovery.verify).not.toHaveBeenCalled(); expect(recovery.reset).not.toHaveBeenCalled();
  });
  it('requires a bounded password and ticket before calling the reset service', async () => {
    await request(app.getHttpServer()).post('/auth/password-recovery/reset').send({ ticket: 't'.repeat(43), password: 'short' }).expect(400);
    await request(app.getHttpServer()).post('/auth/password-recovery/reset').send({ ticket: 'ordinary-login-token', password: 'Synthetic-password' }).expect(400);
    await request(app.getHttpServer()).post('/auth/password-recovery/reset').send({ ticket: 't'.repeat(43), password: 'Synthetic-password' }).expect(200);
    expect(recovery.reset).toHaveBeenCalledTimes(1);
    expect(recovery.reset).toHaveBeenCalledWith('t'.repeat(43), 'Synthetic-password');
  });
  it('does not consume an email link on GET and shares a bounded recovery-only rate budget', async () => {
    await request(app.getHttpServer()).get('/auth/password-recovery/verify').expect(404);
    for (let i = 0; i < 5; i++) await request(app.getHttpServer()).post('/auth/password-recovery/request').send({ email: 'synthetic@example.com' }).expect(202);
    const limited = await request(app.getHttpServer()).post('/auth/password-recovery/verify').send({ tokenHash: 'a'.repeat(64) }).expect(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(recovery.verify).not.toHaveBeenCalled();
  });
  it('accepts one bounded credential shape and rejects mixed or incomplete session inputs', async () => {
    const pair = { accessToken: 'synthetic.payload.signature', refreshToken: 'synthetic-refresh' };
    await request(app.getHttpServer()).post('/auth/password-recovery/verify').send(pair).expect(200);
    expect(recovery.verifySession).toHaveBeenCalledWith(pair.accessToken, pair.refreshToken);
    await request(app.getHttpServer()).post('/auth/password-recovery/verify').send({ ...pair, tokenHash: 'a'.repeat(64) }).expect(400);
    await request(app.getHttpServer()).post('/auth/password-recovery/verify').send({ accessToken: pair.accessToken }).expect(400);
    await request(app.getHttpServer()).post('/auth/password-recovery/verify').send({}).expect(400);
    await request(app.getHttpServer()).post('/auth/password-recovery/verify').send({ ...pair, accessToken: 'a'.repeat(8193) }).expect(400);
    expect(recovery.verifySession).toHaveBeenCalledTimes(1);
    expect(recovery.verify).not.toHaveBeenCalled();
  });
});
