import { BadRequestException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PasswordRecoveryService } from '../../src/auth/password-recovery.service.js';

describe('Password recovery credentials and provider boundary', () => {
  const hash = 'a'.repeat(64);
  let service: PasswordRecoveryService;
  const auth = { resetPasswordForEmail: vi.fn(), verifyOtp: vi.fn(), getClaims: vi.fn(), getUser: vi.fn(), refreshSession: vi.fn(), setSession: vi.fn(), updateUser: vi.fn(), signOut: vi.fn() };
  const accessToken = 'synthetic.payload.signature';
  const refreshToken = 'synthetic-refresh';
  const claims = () => ({ sub: 'synthetic-user', session_id: 'synthetic-session', exp: Math.floor(Date.now() / 1000) + 3600, amr: [{ method: 'recovery', timestamp: Math.floor(Date.now() / 1000) }] });
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('AUTH_RECOVERY_REDIRECT_URL', 'http://localhost:3000/auth/reset-password');
    vi.stubEnv('NODE_ENV', 'test');
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
    auth.verifyOtp.mockResolvedValue({ error: null, data: { session: { user: { id: 'synthetic-user' }, access_token: 'private-access', refresh_token: 'private-refresh', expires_at: Math.floor(Date.now() / 1000) + 3600 } } });
    auth.setSession.mockResolvedValue({ error: null, data: { user: { id: 'synthetic-user' } } });
    auth.updateUser.mockResolvedValue({ error: null, data: { user: { id: 'synthetic-user' } } });
    auth.signOut.mockResolvedValue({ error: null });
    auth.getClaims.mockImplementation(async () => ({ error: null, data: { claims: claims() } }));
    auth.getUser.mockResolvedValue({ error: null, data: { user: { id: 'synthetic-user' } } });
    auth.refreshSession.mockResolvedValue({ error: null, data: { session: { user: { id: 'synthetic-user' }, access_token: 'refreshed.payload.signature', refresh_token: 'rotated-refresh', expires_at: Math.floor(Date.now() / 1000) + 3600 } } });
    service = new PasswordRecoveryService({ createClient: () => ({ auth }) } as never);
  });
  afterEach(() => { service.onModuleDestroy(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

  it('returns the same request response for missing accounts and all delivery outcomes', async () => {
    const expected = await service.request('synthetic@example.com');
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: { message: 'private account-specific failure' } }).mockRejectedValueOnce(new Error('private provider failure'));
    expect(await service.request('missing@example.com')).toEqual(expected);
    expect(await service.request('synthetic@example.com')).toEqual(expected);
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('synthetic@example.com', { redirectTo: 'http://localhost:3000/auth/reset-password' });
    expect(JSON.stringify(vi.mocked(Logger.prototype.warn).mock.calls)).not.toMatch(/private|example.com|access|refresh/);
  });
  it.each(['', 'https://other.example/elsewhere', 'https://user:secret@example.com/auth/reset-password', 'https://example.com/auth/reset-password?next=https://other.example'])('rejects an unsafe or missing configured callback: %s', async redirect => {
    vi.stubEnv('AUTH_RECOVERY_REDIRECT_URL', redirect);
    await expect(service.request('synthetic@example.com')).rejects.toMatchObject({ status: 503 });
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });
  it('does not allow HTTP callbacks in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await expect(service.request('synthetic@example.com')).rejects.toMatchObject({ status: 503 });
  });
  it('exchanges only recovery hashes and never exposes provider sessions', async () => {
    const result = await service.verify(hash);
    expect(auth.verifyOtp).toHaveBeenCalledWith({ token_hash: hash, type: 'recovery' });
    expect(result.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.expiresIn).toBeGreaterThan(0);
    expect(result.expiresIn).toBeLessThanOrEqual(600);
    expect(JSON.stringify(result)).not.toMatch(/private-access|private-refresh|synthetic-user/);
  });
  it('rejects expired, malformed and already-used email hashes', async () => {
    await expect(service.verify('invalid')).rejects.toMatchObject({ status: 401 });
    expect(auth.verifyOtp).not.toHaveBeenCalled();
    auth.verifyOtp.mockResolvedValue({ error: { message: 'private error' }, data: { session: null } });
    await expect(service.verify(hash)).rejects.toMatchObject({ status: 401 });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
  it('requires a verified ticket rather than an ordinary login access token', async () => {
    await expect(service.reset('private-access', 'Synthetic-password')).rejects.toMatchObject({ status: 401 });
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
  it('rejects malformed provider expiry instead of creating an unbounded ticket', async () => {
    auth.verifyOtp.mockResolvedValue({ error: null, data: { session: { user: { id: 'synthetic-user' }, access_token: 'private-access', refresh_token: 'private-refresh', expires_at: NaN } } });
    await expect(service.verify(hash)).rejects.toMatchObject({ status: 401 });
  });
  it('consumes a ticket once and requests global sign-out after updating its verified user', async () => {
    const { ticket } = await service.verify(hash);
    await expect(service.reset(ticket, 'Synthetic-password')).resolves.toMatchObject({ message: expect.stringContaining('Password updated') });
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: 'private-access', refresh_token: 'private-refresh' });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'Synthetic-password' });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'global' });
    await expect(service.reset(ticket, 'Another-password')).rejects.toMatchObject({ status: 401 });
    expect(auth.updateUser).toHaveBeenCalledTimes(1);
  });
  it('prevents concurrent submissions and invalidates other tickets for the same user', async () => {
    const first = await service.verify(hash);
    const second = await service.verify(hash);
    const updating = service.reset(first.ticket, 'Synthetic-password');
    await expect(service.reset(first.ticket, 'Other-password')).rejects.toMatchObject({ status: 401 });
    await expect(service.reset(second.ticket, 'Other-password')).rejects.toMatchObject({ status: 401 });
    await updating;
    expect(auth.updateUser).toHaveBeenCalledTimes(1);
  });
  it('rejects invalid password lengths before consuming a valid ticket', async () => {
    const { ticket } = await service.verify(hash);
    await expect(service.reset(ticket, 'short')).rejects.toBeInstanceOf(BadRequestException);
    await service.reset(ticket, 'Synthetic-password');
    expect(auth.updateUser).toHaveBeenCalledTimes(1);
  });
  it('rejects ticket expiry, server restart and a mismatched provider identity', async () => {
    vi.useFakeTimers();
    const expired = await service.verify(hash);
    vi.advanceTimersByTime(600_001);
    await expect(service.reset(expired.ticket, 'Synthetic-password')).rejects.toMatchObject({ status: 401 });
    const restarted = await service.verify(hash);
    service.onModuleDestroy();
    await expect(service.reset(restarted.ticket, 'Synthetic-password')).rejects.toMatchObject({ status: 401 });
    const mismatched = await service.verify(hash);
    auth.setSession.mockResolvedValue({ error: null, data: { user: { id: 'another-user' } } });
    await expect(service.reset(mismatched.ticket, 'Synthetic-password')).rejects.toMatchObject({ status: 401 });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
  it('does not restore a ticket after an uncertain provider update', async () => {
    const { ticket } = await service.verify(hash);
    auth.updateUser.mockRejectedValue(new Error('private network failure'));
    await expect(service.reset(ticket, 'Synthetic-password')).rejects.toMatchObject({ status: 401 });
    await expect(service.reset(ticket, 'Synthetic-password')).rejects.toMatchObject({ status: 401 });
    expect(auth.updateUser).toHaveBeenCalledTimes(1);
  });
  it('requires a fresh link when the provider rejects the proposed password', async () => {
    const { ticket } = await service.verify(hash);
    auth.updateUser.mockResolvedValue({ error: { code: 'weak_password', message: 'private policy detail' }, data: { user: null } });
    await expect(service.reset(ticket, 'Synthetic-password')).rejects.toMatchObject({ response: { code: 'PASSWORD_RECOVERY_RESTART_REQUIRED' } });
    await expect(service.reset(ticket, 'Other-password')).rejects.toMatchObject({ status: 401 });
    expect(auth.signOut).not.toHaveBeenCalled();
  });
  it('does not report a successful password update as failed when revocation is unavailable', async () => {
    const { ticket } = await service.verify(hash);
    auth.signOut.mockRejectedValue(new Error('private revocation error'));
    await expect(service.reset(ticket, 'Synthetic-password')).resolves.toMatchObject({ message: expect.stringContaining('Password updated') });
    expect(JSON.stringify(vi.mocked(Logger.prototype.warn).mock.calls)).not.toContain('private revocation error');
  });
  it('exchanges a provider-verified default email session for an opaque ticket', async () => {
    const result = await service.verifySession(accessToken, refreshToken);
    expect(auth.getClaims).toHaveBeenNthCalledWith(1, accessToken);
    expect(auth.getUser).toHaveBeenCalledWith(accessToken);
    expect(auth.refreshSession).toHaveBeenCalledWith({ refresh_token: refreshToken });
    expect(result.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(result)).not.toMatch(/synthetic|refreshed|rotated/);
    await service.reset(result.ticket, 'Synthetic-password');
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: 'refreshed.payload.signature', refresh_token: 'rotated-refresh' });
  });
  it('accepts the signed otp method used by Supabase implicit recovery for a confirmed email', async () => {
    const payload = { ...claims(), amr: [{ method: 'otp', timestamp: Math.floor(Date.now() / 1000) }] };
    auth.getClaims.mockResolvedValue({ error: null, data: { claims: payload } });
    auth.getUser.mockResolvedValue({ error: null, data: { user: { id: 'synthetic-user', email: 'synthetic@example.com', email_confirmed_at: '2020-01-01T00:00:00Z' } } });
    const result = await service.verifySession(accessToken, refreshToken);
    expect(result.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.expiresIn).toBeLessThanOrEqual(600);
    await service.reset(result.ticket, 'Synthetic-password');
    expect(auth.updateUser).toHaveBeenCalledTimes(1);
  });
  it.each([
    {},
    { email: 'synthetic@example.com' },
    { email: 'synthetic@example.com', email_confirmed_at: 'invalid' },
    { email: 'synthetic@example.com', email_confirmed_at: '2999-01-01T00:00:00Z' },
  ])('rejects otp sessions without a currently confirmed provider email: %j', async fields => {
    auth.getClaims.mockResolvedValue({ error: null, data: { claims: { ...claims(), amr: [{ method: 'otp', timestamp: Math.floor(Date.now() / 1000) }] } } });
    auth.getUser.mockResolvedValue({ error: null, data: { user: { id: 'synthetic-user', ...fields } } });
    await expect(service.verifySession(accessToken, refreshToken)).rejects.toMatchObject({ response: { code: 'RECOVERY_EMAIL_UNCONFIRMED' } });
    expect(auth.refreshSession).not.toHaveBeenCalled();
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
  it.each([
    { amr: [{ method: 'password', timestamp: 0 }] },
    { amr: [{ method: 'recovery', timestamp: 0 }] },
    { amr: [{ method: 'recovery', timestamp: Infinity }] },
    { amr: [null, 'recovery'] },
    { session_id: '' },
    { exp: 0 },
  ])('rejects ordinary, old or malformed signed session claims: %j', async override => {
    auth.getClaims.mockResolvedValue({ error: null, data: { claims: { ...claims(), ...override } } });
    await expect(service.verifySession(accessToken, refreshToken)).rejects.toMatchObject({ status: 401 });
    expect(auth.refreshSession).not.toHaveBeenCalled();
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
  it('rejects an unverified signature or mismatched provider identity', async () => {
    auth.getClaims.mockResolvedValueOnce({ error: { message: 'bad signature' }, data: null });
    await expect(service.verifySession(accessToken, refreshToken)).rejects.toMatchObject({ status: 401 });
    auth.getUser.mockResolvedValueOnce({ error: null, data: { user: { id: 'another-user' } } });
    await expect(service.verifySession(accessToken, refreshToken)).rejects.toMatchObject({ status: 401 });
    expect(auth.refreshSession).not.toHaveBeenCalled();
  });
  it('rejects a refresh token from a different session, even for the same user', async () => {
    auth.getClaims.mockResolvedValueOnce({ error: null, data: { claims: claims() } })
      .mockResolvedValueOnce({ error: null, data: { claims: { ...claims(), session_id: 'different-session' } } });
    await expect(service.verifySession(accessToken, refreshToken)).rejects.toMatchObject({ status: 401 });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
  it('claims a default recovery session only once, including concurrent verification', async () => {
    const results = await Promise.allSettled([service.verifySession(accessToken, refreshToken), service.verifySession(accessToken, refreshToken)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
    await expect(service.verifySession(accessToken, refreshToken)).rejects.toMatchObject({ status: 401 });
  });
  it('does not restore a claimed session after an uncertain refresh', async () => {
    auth.refreshSession.mockRejectedValueOnce(new Error('private network failure'));
    await expect(service.verifySession(accessToken, refreshToken)).rejects.toMatchObject({ status: 401 });
    await expect(service.verifySession(accessToken, refreshToken)).rejects.toMatchObject({ status: 401 });
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
  });
  it('bounds a default-flow ticket by the signed recovery timestamp', async () => {
    const payload = { ...claims(), amr: [{ method: 'recovery', timestamp: Math.floor(Date.now() / 1000) - 540 }] };
    auth.getClaims.mockResolvedValue({ error: null, data: { claims: payload } });
    const result = await service.verifySession(accessToken, refreshToken);
    expect(result.expiresIn).toBeLessThanOrEqual(60);
    expect(result.expiresIn).toBeGreaterThan(0);
  });
});
