# Booking lifecycle policy

Issue #14, initial transition-policy slice. The policy is shared by Booking,
Booking Review, unpaid cancellation, Payments, Assignments and Driver services.
It validates booking-state edges only. Actor permissions, payment amounts,
resource readiness, assignment/trip states, ownership, locks and conditional
writes remain the responsibility of the command that owns the operation.

| Previous state | Permitted next states |
| --- | --- |
| DRAFT | AWAITING_PAYMENT, BOOKING_REVIEW |
| BOOKING_REVIEW | AWAITING_PAYMENT, CANCELLED, REJECTED |
| AWAITING_PAYMENT | PAID_AWAITING_ASSIGNMENT, CANCELLED |
| PAID_AWAITING_ASSIGNMENT | CONFIRMED |
| RECOVERY_REQUIRED | CONFIRMED |
| CONFIRMED | DISPATCHED |
| DISPATCHED | IN_PROGRESS, RECOVERY_REQUIRED |
| IN_PROGRESS | COMPLETED |
| SUBMITTED, VALIDATED, COMPLETED, CANCELLED, REJECTED, EXPIRED | None |

DRAFT is the conceptual predecessor recorded when a validated quote creates a
booking. This does not add a persisted draft/submitted/validated workflow.
Schema-only states cannot authorize unimplemented commands. In particular, this
does not enable paid cancellation, automatic expiry or skipping payment before
assignment. Same-state requests must use the owning command's existing replay
logic; they are not new state transitions.

An unsupported edge raises HTTP 409 with `code: INVALID_BOOKING_TRANSITION` and
a safe message. Existing command-specific errors may reject a request before it
reaches this policy. Successful transition evidence remains in the same owning
transaction as its writes. A stale dispatch cannot move an in-progress booking
back into recovery through Driver decline or timeout.

## Remaining issue scope

The user identified Cebu as the tentative operating area on November 30, 2026.
An approved exact boundary, including treatment of island/ferry routes, is not
yet established. This slice does not introduce geographic enforcement.

Rejected or rolled-back attempts still do not have a separate durable audit
record. Adding that boundary requires preserving the rejection independently
of the failed transaction, without exposing unauthorized booking details or
recording success for rolled-back financial/resource writes. The existing
successful-transition audit is not evidence that this requirement is complete.
Keep #14 open for these remaining requirements and full acceptance verification.

## Verification

Authored coverage enumerates all 196 pairs of the 14 booking states, unknown
states and the stable conflict response. Driver regressions cover stale
dispatch decline and skipping an elapsed response timer after the booking
entered IN_PROGRESS. Existing domain suites cover retries, state guards and
transaction failures. On November 30, 2026 the user reported all 286 focused unit
tests and 33 HTTP cases passing, clean lint and a successful Prisma generation
and Nest build. Tests were not rerun by this task. The PostgreSQL integration
suite and live runtime checks were not run for this slice.
