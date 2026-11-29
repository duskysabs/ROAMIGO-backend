# Rejected booking command audit

Issue #14. Migration `202611300002_booking_command_attempt_audit` adds an
append-only ledger separate from successful `BookingTransition` history.
Apply the migration before deploying the application change. Generating Prisma
Client does not apply this migration. This task has not applied it.

## Boundary

Marked authenticated HTTP commands cover customer/operator quote and submission,
Booking Review decisions/details, unpaid cancellation, manual receipt commands,
allocation retry, Driver actions and the Staff response-expiry command. A global
interceptor captures failures after guards and outside the command transaction.
It waits for the independent ledger insert before returning the original error.
Existing success and idempotent-success paths do not create rejection records.

Authentication/role-guard failures happen before this interceptor and are outside
the business-command ledger. Reads, unmarked endpoints, direct service calls and
background scripts are not intercepted. Recoverable allocation outcomes already
returned as pending results are not converted into exceptions or audit failures.
This is not an HTTP access log or a transactional outbox.

## Recorded evidence and privacy

Each row has a server-generated attempt UUID, verified actor UUID, server-owned
command/subject category, safe reason code, HTTP status and database timestamp.
Only a valid UUID from the command's configured parameter or quote field can be
saved as `requestedReference`. It is an attempted reference, not proof that a
record exists or belongs to the actor. It has no foreign key and no lookup is
performed to enrich a denial. Actor references also have no deletion dependency.

Previous/requested booking states are saved only when trusted domain code
attaches observed state after the owning command's authorization checks. Other
failures leave both null. State context lives in a WeakMap and is not appended
to existing client error bodies. Concurrent commands can change state after the
observed snapshot; this is not a claim about state at audit insertion time.

The ledger contains no raw request, bearer token, cookie, payment details,
location, free-text reason, provider payload or exception message. Reasons are
safe categories: INVALID_BOOKING_TRANSITION, INVALID_REQUEST,
AUTHENTICATION_REQUIRED, FORBIDDEN, NOT_FOUND, STATE_CONFLICT, RATE_LIMITED and
COMMAND_ERROR. A separate attempt is recorded for each failed HTTP invocation.

HTTP 4xx outcomes are REJECTED. Unexpected/5xx errors are ERROR and do not prove
whether an earlier write committed. Existing command transactions still own
their rollback guarantees. Successful transition evidence remains atomic with
its owning mutation.

## Storage failure and access

If the ledger write fails, the command response becomes HTTP 503 with
COMMAND_AUDIT_UNAVAILABLE. The client is told to check current state before
retrying. No successful audit is claimed. The safe error log contains only the
command, attempt UUID and audit-unavailable event; original storage details and
request data are omitted. This is an availability failure requiring recovery.

SQL triggers reject UPDATE, DELETE and TRUNCATE. RLS is enabled, and PUBLIC,
anon and authenticated have no table privileges. The approved backend database
identity owns writes; no public audit-query endpoint is introduced. Retention
or export policies require a separate approved operational design.

## Verification

Authored unit/HTTP coverage checks safe classifications and state context,
storage failure, original error preservation, validation rejection, identity
spoofing, success/replay and pre-interceptor guard denial. The disposable
PostgreSQL suite adds independent persistence after rollback, immutability and
client-role privilege checks. On November 30, 2026 the user reported 240 focused
unit tests, seven HTTP cases, clean lint and successful client generation/Nest
build. These checks use mocked persistence. Migration execution, the PostgreSQL
suite and live runtime verification are not run for this slice. No checks were
rerun by this task. The branch subsequently incorporated the notification inbox
merge on dev, preserving both module imports and its notification index. The audit
migration was sequenced after that index. Post-update checks are not run.

Planet J is confirmed to be based in Cebu. This does not establish an exact
destination boundary, ferry policy or approved service polygon. No geographic
restriction is introduced, and #14 remains open for that acceptance decision.
