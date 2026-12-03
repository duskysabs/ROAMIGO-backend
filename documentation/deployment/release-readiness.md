# Release readiness

Reviewed December 1, 2026 against the current backend turnaround candidate and
frontend `development` 1840568. Working requirements baseline: Capstone Documentation
(3).pdf and [requirement matrix](../testing/capstone-release-matrix.md).

The goal is a deployed, capstone-aligned system. A restricted hosted sandbox is
an intermediate milestone, not operational acceptance or full capstone completion.
Historical assessments describe their original baseline; this file owns the
current delivery order and release gates.

## Payment deadline worker update, November 30

Backend #97 and #93 and frontend #36 are merged. Issue #98 adds bounded, default-off online deadline processing and a new Admin policy opt-in, with frontend #37. Existing bookings remain opted out. The isolated worker database rehearsal passed 19 migrations and 31 integration tests using stubbed provider HTTP. A durable scheduler with continuation/error recovery and a paired browser rehearsal remain release gates. See [worker runbook](../api/payment-deadline-worker.md). No hosted execution is enabled.

## Verified delivery

| Area | Delivered evidence | Remaining boundary |
| --- | --- | --- |
| Customer and operator bookings | Trusted online and face-to-face API paths, quote ownership and server pricing | Hosted complete journeys and service-area policy validation |
| Review coordination | Backend #84/#85/#87 and frontend #28/#31: serialized commands, versioned consent, claims and Admin recovery; browser and database verification | Original request/failure history and explicit close/expiry outcomes under #18 |
| Payments | Backend #67 and frontend #32: actual test-card checkout, signed webhook, truthful return and duplicate-safe allocation; #91 adds operator reconciliation of known paid sessions; manual full-payment path also exists | Unknown-session recovery, provider expiry/cancellation, deadlines, balance policy and paid aftercare |
| Admin pricing | Backend #78 and frontend #23: confirmed atomic switch, active/history tables, browser switch/restoration and immutable audit | Deterministic fallback is not RFR acceptance |
| Driver execution | Owned backend trip APIs, dispatch/recovery, completion holds and authorized checklist-based release | Dedicated Driver interface and end-to-end operational acceptance |
| Fleet and Accounting | Core live APIs, selected connected operational queues and normal turnaround release | Some frontend sections still use fixtures; maintenance and exceptional recovery remain |

Combined verification before payment merge: 466 backend unit tests, 112 HTTP
tests, lint/build; a fresh local PostgreSQL database applied 15 migrations and
passed 27 tests. Frontend: 42 tests, lint/build and quality CI passed. Actual
sandbox checkout recorded one PHP 1,200.00 payment, event, SYSTEM paid audit,
assignment request and assignment. Signed replay produced no duplicate effects.
The temporary webhook was disabled and its restricted tunnel stopped.

Subsequent reconciliation delivery (#91): user-run 22 focused unit tests, 13
payment HTTP tests, lint/build passed. A new local database applied all 16
migrations and passed 27 PostgreSQL tests, including audit rollback and delayed
webhook/reconciliation concurrency. Provider HTTP was stubbed for these database
checks. The support command has not been verified against the actual provider.

These are local and sandbox results. No hosted application migration, live
payment activation, backup restore or production load acceptance is established.

December 1 turnaround candidate verification: build and lint passed, along with
510 unit tests and 132 database-free HTTP tests. A fresh PostgreSQL 17 database
applied all 19 migrations and passed all 30 integration cases, including the
trip-completion-to-readiness release and direct-override denial. All 101 API
routes have asserted Postman inventory coverage.

After PR #105 merged as `91f4be1`, the configured non-production Supabase
PostgreSQL migration ledger was checked before deployment. Only
`202611300009_turnaround_release` was pending. With explicit approval, that one
migration was applied through `prisma migrate deploy`; the follow-up status
reported all 19 migrations current. The merged production build then started
against that Supabase project and returned `ok` from `/health/live` and `ready`
from `/health/ready`. No reset, seed, fixture cleanup or application-record
mutation was performed. A full four-role hosted browser rehearsal is still
required because this check verified deployment and database readiness only.

## Ordered work and gates

1. Reconcile issues and requirement evidence. Close only scoped completed issues;
   keep parents #16/#18/#20/#21 open until their remaining criteria are satisfied.
2. Complete payment recovery under #16. Known paid-session reconciliation is
   merged in #91; verify it against the provider and safely handle unknown sessions,
   cancellation/expiry races, late payment and duplicate processing. Preserve
   evidence and require authorized operators for support commands.
3. Implement the Driver interface on existing owned APIs. Verify assignment
   viewing, acknowledge/decline, navigation and trip progression with role and
   record isolation. Do not add GPS or self-drive scope.
4. Rehearse assignment recovery and the implemented normal turnaround release
   path (#17/#25/#28); configurable checklists, maintenance escalation and
   exceptional recovery remain separate acceptance decisions.
5. Resolve required preview screens. Connect them to actual data or explicitly
   exclude and label them in the restricted sandbox release. Fabricated reports
   and fixture totals must not be presented as operational records.
6. Complete [deployment preparation](overview.md), including migration rehearsal,
   protected configuration, permanent sandbox webhook, health/readiness checks,
   logs, scheduled workers, backups/restore and rollback procedure.
7. Verify the hosted candidate across roles, normal and failure journeys,
   responsive/accessibility behavior, persistence and notification ownership.
   Record versions, results, limitations and acceptance decisions under #20.

For full capstone acceptance, also deliver approved RFR training/evaluation and
integration (#15), required paid aftercare (#19), maintenance (#64), notifications
(#29), reports/support (#30), mid-trip changes (#27) and remaining High criteria.
Medium criteria need implementation or explicitly accepted controlled workarounds.
Partner API #32 is not a reason to invent a public integration or widen release.
Resolve outsourced-account issue #66 against the capstone exclusion before work.

## Policy and external dependencies

- The capstone specifies a configurable pre-trip full-payment deadline, not a
  numeric duration. Keep configuration explicit; do not reuse the Driver response
  window or PayMongo idempotency retention as a booking payment deadline.
- Cancellation penalties, partial/balance handling, turnaround release rules,
  model dataset/bounds/evaluation and maintenance timing need source-backed policy.
- Planet J is based in Cebu. This does not by itself define an enforceable
  geographic polygon or all permitted destinations.
- PayMongo sandbox success does not authorize live merchant activation. Keep the
  frontend flag disabled until the target environment is configured and verified.
