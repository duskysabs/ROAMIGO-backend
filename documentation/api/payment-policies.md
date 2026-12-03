# Admin payment deadline policies

Issue #94 under #16. User decision: calendar days before departure in
Asia/Manila, initially suggesting three days, with settings owned by Admin.
No active policy or cutoff time is seeded. No hosted migration is performed.

## Management

`GET /admin/payment-policies` returns up to 100 recent versions, newest first.
`POST /admin/payment-policies/activate` accepts exactly:

```json
{
  "daysBefore": 3,
  "cutoffMinute": 1020,
  "lateBookingMode": "REJECT",
  "graceMinutes": 0,
  "automaticCancellationEnabled": false,
  "expectedActiveId": null,
  "confirmed": true
}
```

The cutoff above is an example, not an approved default: 1020 means 17:00 local.
Days range from 0 to 30, cutoff minutes from 0 to 1439. REJECT requires zero
grace; GRACE requires 1 to 10080 minutes. A same-day cutoff or grace period must
still precede the requested departure. Expected active ID is null only when no
policy is active; otherwise use the displayed version UUID. No caller-owned
actor, timezone or status fields are accepted. The optional boolean
automaticCancellationEnabled defaults false; enabling it affects only new
bookings and still requires the separately enabled [deadline worker](payment-deadline-worker.md).

Active non-driver Admin authorization is rechecked in the data transaction.
Activation serializes with other activations and new booking policy reads. It
retires the displayed active version, creates an immutable new version and
records before/after Admin audit evidence atomically. A stale confirmation
returns conflict. After a lost response, reload and review rather than retrying
activation blindly. At most one version is active. There is no edit/delete or
reactivation endpoint; create a new confirmed version instead.

## Booking obligations

Trusted online and face-to-face quote submission snapshot the selected policy
and calculated paymentDueAt on booking creation. The Customer read exposes the
deadline and applied policy, while policy management remains Admin-only. An
idempotent booking replay returns its original receipt before policy selection.
No policy means a null deadline; existing bookings are not backfilled. The
legacy direct-create service helper is not a public booking route and is outside
this quote-submission integration.

For a Friday departure with a three-calendar-day rule and Tuesday 17:00 cutoff,
the deadline is Tuesday 17:00 Asia/Manila, regardless of Friday departure time.
This is not departure minus 72 hours. A submission at/after that cutoff is
rejected unless the active policy explicitly permits a grace period. Grace is
measured from submission and must finish strictly before departure. Dates use
the trip's Manila calendar date, including month/year rollover.

Deadline and policy snapshot fields are immutable in the database. Activating a
new policy never changes an existing booking's obligations. Retroactive changes
are not implemented. Review bookings retain their original deadline; overdue
review resolution needs a separate explicit policy, not silent recalculation.

## Current release limits

The verified [deadline worker](payment-deadline-worker.md) is available but server
execution defaults off. Existing policies and booking snapshots retain opt-out.
No reminder schedule is implemented. The follow-up
[overdue support slice](payment-deadline-queue.md) blocks new/resumed PayMongo
checkout requests after stored deadlines and holds late confirmations for review.
A deadline is not proof that an expiry worker exists. Do not
claim operational deadline enforcement until the worker, provider races and
notifications are delivered and verified. Partial payment and refunds remain
separate. The UI explicitly states these limits.

Apply migration `202611300008_payment_policies`. It adds policy versions,
single-active constraint, immutable history/snapshots and Admin audit coverage.
It denies direct public/anon/authenticated access to policy records and does not
invent a default cutoff or change historical bookings.

## Verification

Verified November 30, 2026: user-run 24 focused unit tests, five HTTP tests,
client generation, lint and build passed. Frontend user-run 12 tests, lint and
build passed. The synchronous grace-validation assertion was corrected before
its passing rerun.

The first PostgreSQL run found advisory-lock result deserialization failures.
The lock queries now cast PostgreSQL void results to text without changing their
locking behavior. The corrected backend passed all 24 focused unit tests, lint
and build. A new disposable local database applied all 17 migrations on this
branch and passed all 28 integration tests, including activation concurrency,
audit rollback and immutable snapshots. The existing pg concurrent-query
deprecation warning remains nonfatal. This branch does not include the separate
expiry migration from PR #93; its eventual combined baseline needs reconciliation.

Live local browser verification passed: Admin confirmation/back action,
activation, active/history tables and subsequent policy replacement. An explicitly
seeded Customer booking used the production deadline calculator and retained its
three-day June 29, 2099 16:30 Asia/Manila deadline after a four-day policy was
activated. The Customer page displayed that original deadline. Stored records
confirmed one active policy, unchanged booking policy ID/deadline and one
activation/retirement audit pair for the original version. The browser fixture
does not itself prove public booking submission; that integration is covered by
the unit submission snapshot case and PostgreSQL submission regression.
No hosted database or deployment changed; automatic cancellation remains disabled.

```bash
npx prisma generate --config prisma7.config.ts
npm test -- test/unit/payment-deadline.spec.ts test/unit/payment-policies.service.spec.ts test/unit/booking-quote-lifecycle.spec.ts test/unit/booking-sales-channel.spec.ts
npm run test:e2e -- test/e2e/payment-policies.e2e-spec.ts
npm run lint
npm run build
```

These verify calendar calculation, Admin/stale-input boundaries, submission
snapshots and compilation. Run the PostgreSQL suite on a fresh disposable local
database using [database instructions](../testing/manual-payments-postgres.md)
for activation concurrency, audit rollback, snapshot immutability and direct-role
denial. Deploy with the paired frontend only after verification. No reminder or
automatic cancellation claims are included in this policy slice.
