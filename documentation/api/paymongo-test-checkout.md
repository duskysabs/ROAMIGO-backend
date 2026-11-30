# PayMongo test checkout

This integration accepts **test payments only**. It requires a PayMongo `sk_test_` secret; a live secret is rejected. The browser never receives the secret key. PayMongo's hosted checkout does not need the public key. Live wallet activation and business verification are separate account steps.

## Setup

1. Apply the Prisma migration and set `PAYMONGO_TEST_SECRET_KEY` in the backend environment. Do not commit the key.
2. Set `PAYMONGO_TEST_SUCCESS_URL` and `PAYMONGO_TEST_CANCEL_URL` to the frontend `/payments/paymongo/return` page. The backend appends the owned booking ID. These URLs only control where PayMongo sends the customer. A success redirect is **not** payment proof. `PAYMONGO_TEST_PAYMENT_METHODS` defaults to `card`; enable `gcash` or `paymaya` only when the test account supports them.
3. Register a **test mode** PayMongo webhook at `https://<backend-host>/webhooks/paymongo/test` for `checkout_session.payment.paid`. Save that endpoint's separate signing secret as `PAYMONGO_TEST_WEBHOOK_SECRET`. The backend must be reachable over public HTTPS for PayMongo to deliver events.
4. Start checkout for a customer-owned **online** booking awaiting payment with `POST /bookings/:bookingId/payments/paymongo/checkout` using the customer's normal bearer token. Send no request body. Open the returned `checkoutUrl` in the browser.
5. Read `GET /bookings/:bookingId/payments` to show the current status. Expect `PENDING` until a signed webhook is processed.

The checkout is limited to a customer-owned `ONLINE` booking in `AWAITING_PAYMENT` with no active payment, and the amount comes from its server-side quote in PHP. It creates one hosted session per booking. A repeated checkout request returns the existing URL while the booking awaits payment. Manual receipt recording and approval are refused after a PayMongo checkout has started, preventing the two paths from confirming the same booking.

The webhook verifies PayMongo's test signature over the exact request bytes and rejects stale signatures. It fetches the checkout session from PayMongo, checks test mode, one paid PHP payment, and the full quoted amount, then records the event and payment in one database transaction. A duplicate event does not create another transition or assignment. A paid booking creates a durable assignment request; allocation then follows the existing assignment workflow. A payment received after the booking changed state is recorded for staff review without assigning the booking.

The checkout request uses a booking-specific PayMongo idempotency key. PayMongo retains keys for 24 hours. If PayMongo definitively rejects a checkout request, the reservation is cleared so it can be retried after correcting the problem. If session creation times out or the process stops after contacting PayMongo, the booking stays reserved and returns a conflict on retry. Check the PayMongo test dashboard before clearing or retrying it manually so two payable sessions are not opened, especially after PayMongo's 24-hour idempotency window. This first test slice does not implement automatic checkout expiry, cancellation, refund, or recovery of ambiguous creation results.

## Current integration follow-up

The draft branch is reconciled with the current booking transition/audit and
versioned-consent baseline. Checkout creation rechecks active, non-driver Customer
eligibility inside its transaction, requires the webhook signing secret before
provider creation, rejects live-mode responses and limits hosted redirect URLs to
HTTPS `checkout.paymongo.com`. Client prices, currency and return URLs are ignored.

An existing PayMongo checkout, including an ambiguous preparation reservation,
blocks the ordinary zero-fee unpaid cancellation command. Returning from or leaving
checkout does not cancel its payable provider session. Provider expiry/cancellation
and refunds need a separate reviewed recovery path. A late independently verified
payment is preserved for review without falsely assigning a cancelled booking.

`202611300005_paymongo_payment_safety` adds explicit SYSTEM payment-audit actors
and immutable, session-linked webhook evidence. Existing manual audit rows retain
USER attribution. Provider confirmation is not attributed to a fabricated Customer
action. Apply it after the original `202611170001_paymongo_test_checkout` migration.

The paired frontend is disabled by default. Enable its server-only
`PAYMONGO_TEST_UI_ENABLED=true` only alongside the configured sandbox backend.
It offers checkout only for known ONLINE bookings awaiting payment and shows the
server's actual booking state on return. It never treats a query parameter as paid.

From a worktree using the ignored root configuration, check only setting presence:

```bash
DOTENV_CONFIG_PATH=../../.env npm run paymongo:check-config
```

This diagnostic prints no key values and does not prove provider credentials or
webhook delivery. The ignored local test secret was accepted by PayMongo during
the November 30, 2026 rehearsal. A temporary test webhook signing secret and
localhost return URLs were supplied only to the rehearsal process. The temporary
webhook was disabled and its restricted HTTPS tunnel stopped after verification.
No hosted migration, key storage in source or deployment was performed.

New focused and PostgreSQL cases cover Customer/Driver restrictions, checkout
reuse, system attribution, signed concurrent webhook handling, one durable handoff,
immutable webhook evidence and active-checkout cancellation denial. These new
checks passed: 44 focused unit tests, 18 HTTP tests, lint and build. A fresh local
PostgreSQL database applied all 14 migrations and passed 26 database tests.

The actual provider sandbox rehearsal also passed. The Customer opened hosted
card checkout from the booking page and paid a synthetic PHP 1,200.00 quote using
a provider test card. PayMongo delivered a signed webhook through an ingress that
exposed only POST `/webhooks/paymongo/test`. The return page read the stored
DISPATCHED state, and booking details showed Paid and Assigned. Database evidence
contained one payment, one webhook event, one durable assignment request, one
assignment and one SYSTEM paid audit. Replaying the received signed event returned
duplicate acknowledgement without changing those counts. Unsigned requests were
rejected and other ingress routes returned 404. All records were in a disposable
local database. This verifies sandbox card checkout, not live payments, wallets,
refunds, cancellation recovery or deployment readiness.

After integrating the merged review claims baseline, combined verification passed
466 unit tests, 112 HTTP tests, lint and build. A new disposable local database
applied all 15 migrations and passed 27 PostgreSQL tests covering both features.
The user-command audit coverage explicitly excludes the separately signed
provider webhook, whose successful payment evidence uses a SYSTEM actor.

Provider references: [Hosted Checkout](https://docs.paymongo.com/docs/payment-channels-hosted-checkout),
[signature setup](https://docs.paymongo.com/docs/developer-tools-webhook-setup-management),
[idempotent requests](https://docs.paymongo.com/reference/idempotent-requests).
The existing v1 adapter remains in use; the provider currently supports v1 and v2.

## User-run checks for the reconciled draft

From `work/issue65-unpaid-cancellation` on `codex/paymongo-test-checkout`, generate
the revised client and verify provider parsing/signatures, payment/cancellation
regressions and HTTP access, then lint/build:

```bash
npx prisma generate --config prisma7.config.ts
npm test -- test/unit/paymongo*.spec.ts test/unit/payments.service.spec.ts test/unit/unpaid-cancellations.service.spec.ts
npm run test:e2e -- test/e2e/payments.e2e-spec.ts test/e2e/unpaid-cancellations.e2e-spec.ts
npm run lint
npm run build
```

Provider unit/HTTP tests use synthetic stubs and require no real PayMongo key.
The new database case also stubs provider HTTP; use a fresh disposable local
database following `documentation/testing/manual-payments-postgres.md` to verify
the migration chain, transactional payment and event replay. Do not interpret it
as an actual PayMongo sandbox checkout or webhook delivery result.

For real provider testing, privately configure the ignored root backend `.env`:

```dotenv
PAYMONGO_TEST_SECRET_KEY=<your test secret starting with sk_test_>
PAYMONGO_TEST_WEBHOOK_SECRET=<the registered test endpoint signing secret>
PAYMONGO_TEST_SUCCESS_URL=http://localhost:3000/payments/paymongo/return
PAYMONGO_TEST_CANCEL_URL=http://localhost:3000/payments/paymongo/return
PAYMONGO_TEST_PAYMENT_METHODS=card
```

Use the frontend's actual port in both return URLs. They are browser destinations,
not the webhook endpoint. Register the signed test event at the approved public
HTTPS backend `/webhooks/paymongo/test` endpoint only after this draft's backend
is available there. No live key is accepted. Keep the frontend flag disabled
until that setup is complete, then enable `PAYMONGO_TEST_UI_ENABLED=true` in its
ignored server environment for the rehearsal.
