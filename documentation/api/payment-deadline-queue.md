# Overdue payment support

Issue #96 under #16. This slice adds a checkout guard and read-only support queue,
not automatic cancellation. It requires the merged payment-policy migration.
No additional migration is needed.

Opening or resuming PayMongo checkout at/after a booking's stored paymentDueAt
returns conflict before contacting the provider or returning its stored URL.
Null deadlines retain legacy behavior. The current active policy cannot change
an existing booking's cutoff. This does not expire an already payable provider
session, cancel a booking, erase pending evidence or prevent an externally saved
checkout URL from being used. Resolve that session separately through verified
expiry/reconciliation, not a local status assumption.

Independent provider confirmation still records exact verified funds. If the
deadline has passed at verification time, automatic allocation is held and a
SYSTEM audit records the review requirement. A delayed webhook might represent
payment made before cutoff; the adapter does not yet retain trusted provider
paid-at timing, so it conservatively requires review rather than claiming timely
payment. There is no automatic release or allocation override in this slice.
Manual receipt review retains its existing behavior and needs separate deadline
reconciliation policy. Parent #16 remains open for these requirements.

`GET /staff/payment-deadlines/overdue?limit=20&cursor=<booking UUID>`

Only active non-driver Staff/Admin may read. Limit is bounded from 1 to 100;
unknown filters and caller-owned time are rejected. The queue uses server time
and stored deadlines, ordered by deadline then booking ID. Only overdue
AWAITING_PAYMENT rows are included; resolved/assigned states and null deadlines
are excluded. Paid/pending evidence on a still-awaiting booking remains visible
with financial-review flags rather than disappearing or becoming cancellation
eligible. No Customer personal details or provider session IDs are returned.

Each item returns bookingId, paymentDueAt, startDatetime, salesChannel,
paymentStates, requiresFinancialReview, allocationReviewRequired and providerReview
(KNOWN_SESSION, AMBIGUOUS_SESSION or NO_CHECKOUT). None means safe to cancel.
The paired frontend shows this under Accounting / Payment Deadlines, in Manila
time, with read-only navigation and refresh. No unsupported mutation is offered.

PR #93 remains a separate expiry dependency. Automatic worker/scheduling,
notifications, trusted paid-time reconciliation, manual-deadline handling,
ambiguous session recovery and refunds remain outside this slice. No hosted
configuration, provider call or database change was made during implementation.

## Verification

Verified November 30, 2026: user-run 18 backend unit tests, 14 HTTP tests,
nine frontend proxy/parser tests and lint/build in both repositories passed.
A fresh disposable local PostgreSQL database applied all 17 migrations on this
branch and passed all 29 integration tests. This includes blocked overdue
checkout reuse and independently verified late funds preserved without allocation
and visible in the support queue. Provider HTTP was stubbed in that suite.
The existing pg concurrent-query deprecation warning remains nonfatal.

Browser verification subsequently passed against the local backend and disposable
database: Admin sign-in, actual overdue rows in Accounting, Manila dates, PAID
financial-review evidence, unknown-session investigation, loading, refresh and
next/first-page pagination. Twenty-one extra synthetic records exercised the
20-item page boundary. The queue offered no cancellation or expiry action.
The browser discovered a misleading inherited preview banner; the frontend
route classification was corrected and the rebuilt page verified without it.
Nine frontend tests, lint and build passed after that correction.

The browser used a synthetic Admin application profile seeded into the fresh
local database after sign-in initially required profile completion. No real
customer data, hosted database, provider session or deployment was changed.
Browser empty/error and separate Staff/Customer role flows were not rehearsed;
the focused proxy/HTTP/data tests provide those authorization boundaries.

```bash
npm test -- test/unit/paymongo.service.spec.ts test/unit/payment-deadline-queue.spec.ts
npm run test:e2e -- test/e2e/payments.e2e-spec.ts
npm run lint
npm run build
```

These check checkout blocking, late funds, queue authorization and compilation.
Use a fresh disposable local database per
[database instructions](../testing/manual-payments-postgres.md) and run
`npm run test:postgres` for preserved late funds and no automatic handoff. Provider
HTTP is stubbed there. A real paid-before-cutoff/delayed-callback acceptance case
still needs explicit provider timing/reconciliation support.
