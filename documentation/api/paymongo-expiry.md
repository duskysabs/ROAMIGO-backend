# PayMongo test checkout expiry

Issue #92 under #16. Apply migration
`202611300007_paymongo_expiry_audit` before this backend revision.

`POST /staff/bookings/:bookingId/payments/paymongo/expire`

Body: `{ "reason": "Customer requested closure of unpaid checkout" }`.
Only active non-driver Staff/Admin may invoke it. UUID and trimmed reason
(3 to 500 characters) are required. Session ID, amount, state, actor and
credentials are server owned; unknown input fields are rejected.

The command requires an ONLINE booking awaiting payment, a recorded provider
session and its pending/expired unpaid payment, with no paid funds, allocation
request or active assignment. Actor and local eligibility are checked under
locks before provider work and again before commit. Provider calls occur outside
the database transaction. Revocation or state changes during the provider call
can prevent a local commit even if the remote session was closed; retry/review
is required and cancellation stays blocked until evidence is durable.

The client retrieves the test session first. Only known active/expired status
and an empty or entirely failed payment list are accepted. Paid, pending,
processing, unknown or malformed payment data blocks expiry. Active sessions
are submitted to the provider expire endpoint, then retrieved again to prove
expiry. A definitive client refusal triggers retrieval, not assumed success.
Network/ambiguous errors fail closed; a retry first retrieves the actual state.
Live-mode responses and foreign session IDs are rejected.

Verified expiry marks the local payment EXPIRED with a separate immutable USER
CHECKOUT_EXPIRED audit containing operator/role/reason. The first receipt is
preserved on retries. Checkout and payment references are retained. No payment,
refund, allocation or automatic booking cancellation is created. The Customer
may then use the existing owned unpaid-cancellation command and zero-fee policy;
that command checks expiry evidence for the exact stored provider session and
still rejects paid funds or allocation. Expired checkout URLs are not returned
by checkout creation, and replacement sessions are not created by this slice.

Response: `{ "expired": true, "bookingCancelled": false }`. A paid provider
result requires reconciliation/review, and an ongoing payment requires waiting
for its authoritative outcome. Unknown preparation reservations remain support
investigations. No automatic deadline or numeric payment window is introduced.

Provider references: [expiry endpoint](https://docs.paymongo.com/reference/expire-a-checkout-session),
[session lifecycle](https://docs.paymongo.com/docs/payment-channels-key-concepts).
The provider does not automatically expire sessions or send expiry webhooks.
The browser cancel URL is not a provider cancellation command.

## Verification

Verified November 30, 2026: user-run 55 unit tests, 26 HTTP tests, lint and build
passed. A fresh disposable local PostgreSQL database applied all 17 migrations
and passed 28 tests, including provider-success/local-failure recovery,
concurrent expiry retries and one owned Customer cancellation. Provider HTTP is
stubbed in the database suite. The existing pg concurrent-query deprecation
warning remains nonfatal.

Actual PayMongo sandbox API verification also passed through the local backend.
A synthetic unpaid checkout blocked Customer cancellation and denied Customer
access to the operator expiry command. Admin expiry and its retry succeeded;
independent provider retrieval confirmed test mode and expired status. Checkout
reuse was rejected. Customer cancellation and replay produced one zero-fee
cancellation, one immutable expiry audit, one retained checkout record, no paid
timestamp and no assignment/handoff. The payment remained EXPIRED and the
booking became CANCELLED. No funds moved, public tunnel was needed or hosted
database changed. This was API verification, not a new browser UI rehearsal.

From `work/issue65-unpaid-cancellation` on `codex/92-paymongo-expiry`:

```bash
npm test -- test/unit/paymongo-client.spec.ts test/unit/paymongo.service.spec.ts test/unit/unpaid-cancellations.service.spec.ts test/unit/booking-command-audit.spec.ts
npm run test:e2e -- test/e2e/payments.e2e-spec.ts test/e2e/unpaid-cancellations.e2e-spec.ts
npm run lint
npm run build
```

These check provider parsing, state/authorization boundaries, HTTP validation and
compilation. Use a fresh disposable local PostgreSQL database per
[database instructions](../testing/manual-payments-postgres.md), then run
`npm run test:postgres` with the explicit test variables to verify the migration,
concurrent retries, local-failure recovery and one Customer cancellation.
Do not apply this migration to hosted data as part of the test procedure.
