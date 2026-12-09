import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, Injectable, Logger, type OnModuleDestroy, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service.js';
import type { Session } from '@supabase/supabase-js';

const TTL_MS = 10 * 60 * 1000;
const CAPACITY = 1000;
const REQUEST_MESSAGE = 'If an account matches that email address, you will receive a password reset email.';
type RecoverySession = { userId: string; accessToken: string; refreshToken: string; expiresAt: number };
const keyFor = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class PasswordRecoveryService implements OnModuleDestroy {
  private readonly logger = new Logger(PasswordRecoveryService.name);
  private readonly sessions = new Map<string, RecoverySession>();
  private readonly updating = new Set<string>();
  private readonly claimedProviderSessions = new Map<string, number>();

  constructor(private readonly supabase: SupabaseService) {}

  async request(email: string) {
    const redirectTo = this.redirectUrl();
    const client = this.supabase.createClient();
    try {
      const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) this.logger.warn('Password recovery email request was not accepted by the provider.');
    } catch {
      this.logger.warn('Password recovery email request could not be confirmed.');
    }
    // The same response covers unknown accounts and provider delivery failures.
    return { message: REQUEST_MESSAGE };
  }

  async verify(tokenHash: string) {
    if (!/^[A-Za-z0-9_-]{20,1024}$/.test(tokenHash)) this.invalid();
    this.prune();
    if (this.sessions.size >= CAPACITY) throw new ServiceUnavailableException('Password recovery is busy. Request a new link shortly.');
    const client = this.supabase.createClient();
    let result: Awaited<ReturnType<typeof client.auth.verifyOtp>>;
    try { result = await client.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' }); }
    catch { this.invalid(); }
    const session = result.data.session;
    if (result.error || !session) this.invalid();
    return this.issueTicket(session);
  }

  async verifySession(accessToken: string, refreshToken: string) {
    if (typeof accessToken !== 'string' || accessToken.length > 8192 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(accessToken) ||
        typeof refreshToken !== 'string' || !/^[A-Za-z0-9_-]{8,1024}$/.test(refreshToken)) this.invalid();
    this.prune();
    if (this.claimedProviderSessions.size >= CAPACITY || this.sessions.size >= CAPACITY) throw new ServiceUnavailableException('Password recovery is busy. Request a new link shortly.');
    const client = this.supabase.createClient();
    try {
      // Verify the signature with this project's provider. The URL's type flag is not authority.
      const verified = await client.auth.getClaims(accessToken);
      if (verified.error || !verified.data) this.invalid('RECOVERY_SIGNATURE_REJECTED');
      const claims = this.recoveryClaims(verified.data.claims);
      const identity = await client.auth.getUser(accessToken);
      const user = identity.data.user;
      if (identity.error || user?.id !== claims.userId || this.updating.has(claims.userId)) this.invalid('RECOVERY_IDENTITY_REJECTED');
      // Supabase's implicit email verification uses signed AMR `otp`, including recovery.
      // It does not sign the URL's recovery type, so require a provider-confirmed email too.
      if (claims.method === 'otp' && (typeof user.email !== 'string' || !user.email || typeof user.email_confirmed_at !== 'string' ||
          !Number.isFinite(Date.parse(user.email_confirmed_at)) || Date.parse(user.email_confirmed_at) > Date.now())) this.invalid('RECOVERY_EMAIL_UNCONFIRMED');
      const key = keyFor(claims.sessionId);
      this.prune();
      if (this.claimedProviderSessions.has(key)) this.invalid('RECOVERY_SESSION_ALREADY_CLAIMED');
      if (this.claimedProviderSessions.size >= CAPACITY) throw new ServiceUnavailableException('Password recovery is busy. Request a new link shortly.');
      // Claim before refreshing so concurrent submissions cannot exchange the same session twice.
      this.claimedProviderSessions.set(key, claims.expiresAt);
      const refreshed = await client.auth.refreshSession({ refresh_token: refreshToken });
      const session = refreshed.data.session;
      if (refreshed.error || !session || session.user.id !== claims.userId) this.invalid('RECOVERY_REFRESH_REJECTED');
      const refreshedClaims = await client.auth.getClaims(session.access_token);
      if (refreshedClaims.error || !refreshedClaims.data) this.invalid('RECOVERY_SIGNATURE_REJECTED');
      const next = this.recoveryClaims(refreshedClaims.data.claims);
      if (next.userId !== claims.userId || next.sessionId !== claims.sessionId) this.invalid('RECOVERY_SESSION_MISMATCH');
      return this.issueTicket(session, claims.expiresAt);
    } catch (error) {
      if (error instanceof ServiceUnavailableException || error instanceof UnauthorizedException) throw error;
      this.invalid('RECOVERY_PROVIDER_UNAVAILABLE');
    }
  }

  private recoveryClaims(value: unknown) {
    if (!value || typeof value !== 'object') this.invalid();
    const claims = value as Record<string, unknown>;
    const now = Date.now() / 1000;
    if (typeof claims.sub !== 'string' || !claims.sub || typeof claims.session_id !== 'string' || !claims.session_id ||
        typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp <= now || !Array.isArray(claims.amr)) this.invalid();
    const methods = claims.amr as unknown[];
    const recovery = methods.filter((item): item is { method: string; timestamp: number } => item !== null && typeof item === 'object' &&
      'method' in item && (item.method === 'recovery' || item.method === 'otp') && 'timestamp' in item && typeof item.timestamp === 'number' && Number.isFinite(item.timestamp))
      .sort((a, b) => b.timestamp - a.timestamp)[0];
    if (!recovery || recovery.timestamp > now + 60 || recovery.timestamp + TTL_MS / 1000 <= now) this.invalid('RECOVERY_AUTH_METHOD_REJECTED');
    return { userId: claims.sub, sessionId: claims.session_id, method: recovery.method, expiresAt: Math.min(claims.exp * 1000, recovery.timestamp * 1000 + TTL_MS) };
  }

  private issueTicket(session: Session, recoveryExpiresAt = Date.now() + TTL_MS) {
    if (typeof session.user?.id !== 'string' || !session.user.id ||
        typeof session.access_token !== 'string' || !session.access_token || typeof session.refresh_token !== 'string' || !session.refresh_token ||
        typeof session.expires_at !== 'number' || !Number.isFinite(session.expires_at) || this.updating.has(session.user.id)) this.invalid();
    const expiresAt = Math.min(Date.now() + TTL_MS, recoveryExpiresAt, session.expires_at * 1000);
    if (expiresAt <= Date.now()) this.invalid();
    // Recheck after the provider call so concurrent verifications cannot exceed the bound.
    this.prune();
    if (this.sessions.size >= CAPACITY) throw new ServiceUnavailableException('Password recovery is busy. Request a new link shortly.');
    const ticket = randomBytes(32).toString('base64url');
    this.sessions.set(keyFor(ticket), { userId: session.user.id, accessToken: session.access_token, refreshToken: session.refresh_token, expiresAt });
    return { ticket, expiresIn: Math.max(1, Math.floor((expiresAt - Date.now()) / 1000)) };
  }

  async reset(ticket: string, password: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) this.invalid();
    // Apply the same Unicode-aware password length rules as signup, including variation selectors.
    if (typeof password !== 'string') throw new BadRequestException('Use 8 to 128 characters.');
    const length = Array.from(password.replace(/([^\uFE0E\uFE0F])[\uFE0E\uFE0F]/gu, '$1')).length;
    if (length < 8 || length > 128) throw new BadRequestException('Use 8 to 128 characters.');
    this.prune();
    const session = this.sessions.get(keyFor(ticket));
    if (!session || this.updating.has(session.userId)) this.invalid();
    // Claim synchronously before any provider await, and invalidate other tickets for this user.
    this.updating.add(session.userId);
    this.removeUserSessions(session.userId);
    try {
      const client = this.supabase.createClient();
      const restored = await client.auth.setSession({ access_token: session.accessToken, refresh_token: session.refreshToken });
      if (restored.error || restored.data.user?.id !== session.userId) this.invalid();
      const updated = await client.auth.updateUser({ password });
      if (updated.error || updated.data.user?.id !== session.userId) {
        throw new BadRequestException({ code: 'PASSWORD_RECOVERY_RESTART_REQUIRED', message: 'The password could not be updated. Request a new link and choose a different password that meets the password requirements.' });
      }
      try {
        const signedOut = await client.auth.signOut({ scope: 'global' });
        if (signedOut.error) this.logger.warn('Password updated, but provider session revocation could not be confirmed.');
      } catch { this.logger.warn('Password updated, but provider session revocation could not be confirmed.'); }
      return { success: true, message: 'Password updated. Log in with your new password.' };
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof UnauthorizedException) throw error;
      throw new UnauthorizedException('The update could not be confirmed. Try logging in with your new password, or request a new reset link.');
    } finally {
      this.removeUserSessions(session.userId);
      this.updating.delete(session.userId);
    }
  }

  onModuleDestroy() { this.sessions.clear(); this.updating.clear(); this.claimedProviderSessions.clear(); }

  private prune() {
    for (const [key, session] of this.sessions) if (session.expiresAt <= Date.now()) this.sessions.delete(key);
    for (const [key, expiresAt] of this.claimedProviderSessions) if (expiresAt <= Date.now()) this.claimedProviderSessions.delete(key);
  }

  private removeUserSessions(userId: string) {
    for (const [key, session] of this.sessions) if (session.userId === userId) this.sessions.delete(key);
  }

  private invalid(code = 'RECOVERY_INVALID'): never { throw new UnauthorizedException({ code, message: 'This reset link is invalid, expired or already used. Request a new link.' }); }

  private redirectUrl(): string {
    try {
      const url = new URL(process.env.AUTH_RECOVERY_REDIRECT_URL ?? '');
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local && process.env.NODE_ENV !== 'production')) ||
          url.username || url.password || url.search || url.hash || url.pathname !== '/auth/reset-password') throw new Error();
      return url.href;
    } catch { throw new ServiceUnavailableException('Password recovery is not configured. Please contact support.'); }
  }
}
