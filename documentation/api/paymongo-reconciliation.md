# PayMongo test payment reconciliation

Issue #90 under #16. This support command recovers a known paid checkout when
its webhook was missed. It does not expire sessions, cancel bookings, refund
funds, create replacement checkout sessions or resolve unknown provider sessions.

`POST /staff/bookings/:bookingId/payments/paymongo/reconcile`

Body: `{ "reason": "Investigating a missed paid callback" }`. The reason is
trimmed and must contain 3 to 500 characters. The path requires a booking UUID.
Only active non-driver Staff/Admin are eligible; authorization is checked before
provider work and again in the settlement transaction. Role, amount, session ID,
currency, event ID and payment-state overrides are rejected.

The service retrieves the session ID from stored checkout evidence and verifies
PayMongo test mode, one paid payment, exact PHP amount and the server quote.
Absent session IDs, invalid or unpaid provider results and amount mismatches
do not post a payment or create a new provider session. An ambiguous preparation
still requires manual provider investigation; this command does not clear it.

Reconciliation and signed webhooks share a booking-locked settlement path. A
successful pending payment receives SYSTEM `DECIDED` proof and the first
successful operator reconciliation receives a separate immutable USER
`RECONCILED` record with verified actor, role and reason. Repeated commands retain
that first receipt without adding another audit or handoff. A delayed genuine
webhook still records its actual event ID; reconciliation invents no event.
Paid evidence is preserved for a resolved booking without assigning it.

Verified method enrichment is documented in
[PayMongo payment methods](paymongo-payment-methods.md). Reconciliation may add
method evidence to an already paid record without settling or allocating it again.

Response: `{ "reconciled": true }` means provider verification and local
settlement completed; it does not promise assignment succeeded. Read the current
booking/payment state and use the existing allocation recovery workflow when
needed. If allocation fails after settlement, retrying reconciliation does not
create another payment or assignment request. Operator reasons are internal and
must not contain credentials or raw card data.

Apply `202611300006_paymongo_reconciliation_audit` before this backend revision.
It extends the existing immutable audit action allowlist without rewriting rows.
No frontend control is added in this first backend support slice.

## Verification

Verified November 30, 2026: the user ran 22 focused unit tests, 13 payment HTTP
tests, lint and build successfully on the reconciliation branch. The HTTP test
setup was corrected so an anonymous request does not leave an unused one-time
authentication rejection queued for the next authenticated request.

A fresh disposable local PostgreSQL database applied all 16 migrations and
passed all 27 integration tests. The reconciliation case verified audit-failure
rollback, recovery before a webhook arrives, a delayed signed webhook racing a
reconciliation retry, one payment/handoff, separate USER/SYSTEM evidence and
immutable audit records. Provider HTTP was stubbed in this database suite.
The existing pg concurrent-query deprecation warning remains nonfatal.

No real provider calls, hosted migration or live support-command verification
was performed for this change. Earlier sandbox results cover the merged
checkout baseline, not this new support command.

```bash
npm test -- test/unit/paymongo.service.spec.ts test/unit/booking-command-audit.spec.ts
npm run test:e2e -- test/e2e/payments.e2e-spec.ts
npm run lint
npm run build
```

These verify settlement/authorization regressions, HTTP input and role boundaries,
lint and compilation. For the new migration and concurrent replay case, use a
fresh disposable local database following
[PostgreSQL verification](../testing/manual-payments-postgres.md), then run
`npm run test:postgres` with its explicit test-database variables. Do not use the
hosted environment or a populated rehearsal database for this suite.

Provider reference: [Hosted Checkout key concepts](https://docs.paymongo.com/docs/payment-channels-key-concepts).
The provider's session-expiry lifecycle remains a separate reviewed slice. The
capstone's configurable pre-trip payment deadline is not PayMongo's idempotency
retention period or the Driver response window.
