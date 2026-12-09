# Password recovery

## Setup required before use

1. Set backend `AUTH_RECOVERY_REDIRECT_URL` to the frontend reset page. For local development: `http://localhost:3000/auth/reset-password`. Production must use the actual HTTPS frontend origin and the same `/auth/reset-password` path. The backend never accepts a callback URL from the caller.
2. Add that exact URL to Supabase Authentication's redirect URL allow list. Add local and deployed URLs individually rather than a broad wildcard.
3. Both the default Supabase **Reset password** template (`ConfirmationURL`) and `documentation/password-recovery-email.html` are supported. The custom template is recommended: its link uses `{{ .RedirectTo }}#token_hash={{ .TokenHash }}&amp;type=recovery`, so this application does not consume the hash until Continue is selected. The default URL is verified by Supabase first and can be consumed by email scanners before reaching the application.
4. Configure email delivery for the Supabase project. For production, use an appropriately configured SMTP provider. Disable email link tracking, which can modify recovery links. Consider enabling Supabase's password-changed security notification.
5. On the frontend, configure `APP_ORIGIN` to the canonical HTTPS frontend origin when behind a reverse proxy. Keep the existing server-only `BACKEND_API_URL`. Never put provider keys or recovery tickets in public configuration.
6. Restart the backend and frontend after configuration changes. Test with a controlled account only when explicitly authorized to send the email and change that account's password.

The recovery endpoints use the existing publishable-key Supabase client. No admin/service-role key, database migration or new dependency is required. Existing signup, login, user roles and account-status checks remain unchanged.

## Endpoints and credentials

- `POST /auth/password-recovery/request`: bounded email input, fixed configured redirect, HTTP 202 and the same confirmation for known and unknown accounts or account-specific delivery errors. Provider delivery errors are logged only as constant operational messages. A generic confirmation does not guarantee an email was delivered.
- `POST /auth/password-recovery/verify`: accepts exactly one credential shape: a bounded `tokenHash`, or bounded `accessToken` and `refreshToken`. Hashes use `verifyOtp` with fixed type `recovery`. Default-email sessions require provider-verified JWT claims, a current matching provider user, a signed `recovery` or `otp` AMR timestamp within ten minutes, and a refresh exchange whose verified user and session ID match the original. Supabase's implicit email verification emits `otp`, including recovery. That branch additionally requires a provider-confirmed email. Ordinary password-login tokens and URL type flags cannot grant reset authority. Successful verification returns only an opaque 256-bit ticket, never provider credentials. Default-email credentials are initially received by browser JavaScript from the provider fragment and POSTed once; they are not put in browser storage or normal login cookies.

The default implicit redirect does not cryptographically distinguish recovery from other recent OTP authentication for the same account. The compatibility boundary trusts fresh provider-verified OTP identity plus the confirmed email, not the unsigned URL type. Use the custom hash template when a strictly recovery-only exchange is required. Signature, identity, email-confirmation, authentication-method, replay and refreshed-session failures have fixed diagnostic codes; no tokens, user identifiers or raw provider errors are included. The frontend allow-lists those codes for development troubleshooting. See [Supabase's implicit verification method](https://github.com/supabase/auth/blob/master/internal/api/verify.go).
- `POST /auth/password-recovery/reset`: accepts the opaque ticket and a signup-policy-compatible password. The backend claims it before awaiting provider requests, checks the restored provider user, updates only that user's password and attempts global provider sign-out. Concurrent updates and other pending tickets for that user are rejected. An uncertain update consumes the ticket; the user should try signing in with the new password or request a fresh link.

The FE proxy stores tickets in a separate HTTP-only, production-Secure, SameSite=Strict cookie scoped to `/api/auth/password-recovery`, for at most ten minutes. Normal login tokens are never accepted as reset tickets. Same-origin POST checks, strict fields, a 4 KiB streamed body limit (16 KiB for verification), no-store responses and no-referrer headers protect the browser boundary. `/status` reveals only cookie presence; it does not prove the backend ticket is still valid. `/cancel` clears only the browser recovery cookie. Successful reset clears it and the normal login cookie and asks the user to sign in again, rather than granting application access from recovery.

The application exchanges credentials only after a user presses Continue. Default Supabase emails are already verified by Supabase before redirecting, while custom hash links are not. A new email link first clears an older browser recovery cookie so the form cannot accidentally reuse a previous account's recovery session. No recovery tokens or passwords are saved in browser storage, reflected in application JSON responses to the browser, or logged by this implementation. Do not enable request-body capture for recovery routes in proxies or monitoring tools. Frontend startup relays `type=recovery` fragments from Site URL to the reset page if Supabase falls back to that URL. Keep the exact redirect allow list configured nonetheless.

The dedicated recovery rate-limit guard reuses the existing bounded five-attempt/minute IP policy with a separate in-process budget from login. Keep trusted-proxy/IP configuration explicit. The FE proxy can make backend requests appear to originate from one IP, so this limit may be shared across customers in that deployment topology. Supabase's own mail and authentication rate limits also apply.

## Deployment constraints

Recovery tickets are intentionally short-lived and held in bounded backend memory (maximum 1000). They expire after at most ten minutes or at provider access-token expiry, whichever comes first. Restarting the backend invalidates existing tickets. Run this flow on a single backend instance. Before horizontal scaling, replace the in-process store and per-user update locks with a shared, expiring store supporting atomic one-use claims; also distribute the rate-limit budget. Do not rely on load-balancer retries across independent instances. Missing tickets fail closed and require a new email link, never an authentication bypass.

Default-email provider session IDs are hashed and claimed once in a separate bounded in-process map before refreshing their tokens. This blocks duplicate or concurrent verification in the running instance, including uncertain refresh outcomes. Ticket expiry is also bounded by the signed recovery timestamp. Restart clears the replay map as well as tickets; provider refresh-token rotation still applies, but durable replay protection across restarts or instances requires the shared atomic store described above. Do not describe in-memory replay protection as a durable guarantee.

Global sign-out is attempted after a confirmed password update. Existing access JWTs may remain valid until their provider-configured expiry, even when refresh sessions are revoked. A revocation delivery failure is logged without private data and does not falsely report that the confirmed password update failed. Password recovery does not reactivate inactive profiles, bypass MFA, change roles, or alter bookings.

## Verification

Authored checks, not run:

```bash
npm test -- test/unit/password-recovery.service.spec.ts
npm run test:e2e -- test/e2e/password-recovery.e2e-spec.ts
npm run lint
npm run build
npm run postman:coverage
```

Frontend checks are documented in `docs/PASSWORD_RECOVERY.md` in the FE repository. Unit and HTTP tests use stub providers and never send emails or update real accounts. The dedicated Postman collection contains deliberately invalid requests only, with assertions that validation rejects them before account/provider operations. Browser, live email, real password update, production SMTP, provider rate-limit and multi-instance checks are not run.

Provider references: [password recovery](https://supabase.com/docs/guides/auth/passwords#resetting-a-password), [email template variables and scanner limitations](https://supabase.com/docs/guides/auth/auth-email-templates), [verified JWT claims](https://supabase.com/docs/reference/javascript/auth-getclaims), [signed authentication methods](https://supabase.com/docs/guides/auth/jwt-fields), and [sign-out behavior](https://supabase.com/docs/reference/javascript/auth-signout).
