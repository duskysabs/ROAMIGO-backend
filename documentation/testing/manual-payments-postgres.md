# Manual payment and assignment verification

## Current evidence

December 1 turnaround release rehearsal: all 19 migrations applied to a fresh
disposable PostgreSQL 17 database and all 30 integration cases passed. The
normal trip completion path retained its hold until Driver cleaning, inspection
and refueling checks were complete and an authorized operator released it.
Direct availability overrides and duplicate release evidence remained blocked.
Build, lint, 510 unit tests and 132 database-free HTTP tests also passed.

The same day, after PR #105 merged, the reviewed turnaround migration was
applied to the configured non-production Supabase project with explicit
approval. Migration status then reported all 19 migrations current, and the
merged backend returned successful liveness and database-readiness responses.
This was a schema/readiness verification, not a synthetic-data write rehearsal.

November 30 versioned-consent rehearsal: all 12 migrations applied to a new
disposable local database and all 25 PostgreSQL cases passed after correcting a
history-delegate test fixture. A separate legacy-database copy verified current
offer capture without fabricated consent. This also executes the previously
pending rejected-command audit and controlled review-lock cases described below.
See [the complete record](./review-consent-rehearsal.md). Hosted migrations remain
unapplied by this rehearsal.

November 30 Booking Review follow-up: two authored cases hold a booking row lock
while an offer update or Customer decision waits, then commit resolution and
verify the waiting command cannot change the resolved review or offer. These
cases and the full updated suite are not run. This follow-up adds no migration.

November 30 rejected-command audit follow-up: the eleventh migration adds an
append-only failure ledger. The authored database case verifies that it survives
a separate command rollback, rejects modification/deletion/truncation, and denies
anon/authenticated access. This migration and the updated database suite are not
run. Use only the fresh disposable target described below, not the hosted project.

November 24 pricing-switch follow-up: all nine migrations applied to the fresh
local `roamigo_pricing_switch_test` database and all 20 integration cases passed,
including rollback when switch audit insertion fails and one winner under
concurrent replacement. The user also supplied passing 12-test unit, nine-case
HTTP, lint and build results. Through the local frontend/backend connected to
the approved non-production database, confirmation switched synthetic VAN
pricing from PHP 1200 to PHP 1300 and then restored PHP 1200. Active/history
tables refreshed, both switch audit pairs persisted, and hashes of stored
booking/quote amounts were unchanged. The PHP 1300 fixture remains inactive.

November 24 local database rehearsal: all nine committed migrations applied to
a fresh PostgreSQL 17 container, and all 19 PostgreSQL integration cases passed
after the payment-approval profile lock and fixture corrections on
`codex/payment-approval-deadlock`. This covers immutable master-data evidence,
audit rollback, historical booking snapshots, competing pricing activation,
payment approval, allocation and trip completion. A pg client concurrent-query
deprecation warning remains. This is local evidence, not hosted deployment proof.

Earlier November 24 update: the user supplied successful 46-test unit and 23-case HTTP
results for booking-channel/unpaid cancellation, plus clean lint/build. Geoapify
hardening subsequently passed 33 unit and 14 HTTP cases, lint and build. These
are user-run focused results, separate from the local database rehearsal above.

The #22 master-data branch adds 202611240001_master_data_audit after
202611200001_booking_sales_channel. Its new package-audit rollback/immutability,
catalog visibility, historical route and pricing activation race cases passed
in the local rehearsal. Generate its client before a fresh-database rehearsal.
The existing bootstrap/migrate/test commands below apply the complete committed
chain to the explicitly selected disposable target. They must not target the
hosted application database. No database environment values are bundled.

Historical November 8 evidence: source and diffs were reviewed. Tests, formatter, lint, type checks, build,
database setup and migrations were not run for the November 8 changes.
The commands here are for the user to run. No live PayMongo call is needed.

## Focused local checks

Regenerate the ignored client after schema changes, then exercise the affected
domain behavior and HTTP authorization/validation boundaries:

```bash
npx prisma generate --config prisma7.config.ts
npx vitest run test/unit/booking-quote-lifecycle.spec.ts test/unit/bookings.service.spec.ts test/unit/payments.service.spec.ts test/unit/assignments.service.spec.ts test/unit/fleet.service.spec.ts
npm run test:e2e -- test/e2e/payments.e2e-spec.ts
npm run lint
npm run build
```

Generation updates local generated files; it does not apply a database migration.
The focused suites use mocked persistence and do not establish database safety.
Lint checks source rules; the build regenerates the client and compiles the app.

## Disposable local database suite

Use a dedicated, newly created local PostgreSQL cluster/database for these
checks. Set ROAMIGO_TEST_DATABASE_URL to a local database whose name ends in
_test, and ROAMIGO_ALLOW_DATABASE_TESTS=yes. Do not use production, a shared
development database or a hosted database. The suite rejects non-local hosts,
other database names, missing opt-in and existing application profile records.

The local bootstrap creates only the auth.users identity stub and the anon and
authenticated NOLOGIN roles needed by the reviewed baseline. It must run only
on the disposable local cluster. The migration role needs extension and DDL
privileges. A production Supabase auth schema must never be recreated this way.

After configuring those environment variables and checking the target, run:

```bash
psql "$ROAMIGO_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f test/integration/bootstrap-local-postgres.sql
DIRECT_URL="$ROAMIGO_TEST_DATABASE_URL" npx prisma migrate deploy --config prisma7.config.ts
npm run test:postgres
```

The suite appends synthetic records and closes its connections. It does not
delete audit evidence or automatically drop databases. Recreate the disposable
database before the next complete run; rerunning against populated records is
rejected. These tests are excluded from npm test and npm run test:e2e.

Cases cover concurrent approval of one receipt, one durable request/decision,
immutable audit, deterministic ordering of overlapping paid requests, overlap
constraints outside the allocator, adjacent intervals and active resource guards.
The Driver extension also covers automatic dispatch, cross-Driver ownership,
decline/replacement history, once-only timeout events, trip completion and
turnaround holds. The shared-role access case requires the disposable cluster
owner to be able to SET ROLE authenticated; do not grant that ability to a
production application identity for testing.
HTTP tests are separate; this database suite does not prove hosted Supabase
authorization, real provider delivery or deployment behavior.

The `postgres-integration` CI job follows the same sequence against a fresh
ephemeral PostgreSQL 17 service. It is separate from database-free HTTP tests;
the safety checks remain enabled and no shared or hosted database is used.

## Non-production migration preflight

Follow the existing squashed-baseline reconciliation runbook first. Do not
reset or rewrite hosted migration history. The new migrations are:

1. 202611080001_customer_booking_idempotency: customer/key uniqueness.
2. 202611080002_paid_awaiting_assignment: append the new booking enum value.
3. 202611080003_manual_payments_and_allocations: audit/request tables,
   reservation interval backfill, constraints, triggers and table permissions.

The enum addition is intentionally separate so PostgreSQL commits it before
later transactions use the new value. Reserved intervals are backfilled from
the authoritative booking. Check existing data before applying constraints:

```sql
SELECT booking_id, count(*)
FROM public.payment
WHERE payment_status IN ('PAID', 'CONFIRMED')
GROUP BY booking_id HAVING count(*) > 1;

SELECT a.booking_assignment_id, b.booking_assignment_id
FROM public.booking_assignment a
JOIN public.booking aa ON aa.booking_id = a.booking_id
JOIN public.booking_assignment b
  ON a.booking_assignment_id < b.booking_assignment_id
 AND (a.vehicle_id = b.vehicle_id OR a.driver_id = b.driver_id)
JOIN public.booking bb ON bb.booking_id = b.booking_id
WHERE a.assignment_status IN ('RESERVED', 'ASSIGNED', 'ACKNOWLEDGED')
  AND b.assignment_status IN ('RESERVED', 'ASSIGNED', 'ACKNOWLEDGED')
  AND aa.start_datetime < bb.end_datetime
  AND bb.start_datetime < aa.end_datetime;

SELECT booking_id FROM public.booking WHERE start_datetime >= end_datetime;
```

Do not delete or silently adjust conflicting financial/schedule records. Resolve
them through an approved data review. The migration fails if existing data
violates the new invariants. The btree_gist extension must be available; hosted
extension placement/privileges should be checked by the database owner.

Payment/audit/request/assignment tables deny anon and authenticated direct access.
The backend uses its approved database identity. Verify those grants and role
behavior in the approved non-production environment. PostgreSQL exclusion,
partial-index, immutability and resource-guard rules are SQL-owned invariants
that Prisma schema syntax does not fully represent. Future migrations must
preserve them; do not use schema push as a substitute.

After migration and application rollout, rehearse receipt record, rejection,
verification, successful allocation, unavailable capacity, duplicate retry,
driver-linked operator denial and customer ownership. Record the exact revision
and actual results. Application merge alone does not deploy or verify migrations.
