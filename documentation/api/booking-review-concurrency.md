# Booking Review command isolation

Issue #18, initial concurrency and access-hardening slice. Booking Review remains
a pre-confirmation exception path, separate from paid assignment recovery.

Staff list/detail, offer recording and rejection recheck active, non-driver
Staff/Admin eligibility inside their transaction. Recording resources continues
to require a Staff profile because the offer stores its Staff recorder. Customer
decisions recheck active Customer role and Driver linkage before reading the
owned booking. Controller guards still enforce the endpoint's role boundary.

Offer recording, Staff rejection and Customer decision lock the same booking
row before reading review status. The Customer lock is ownership-filtered.
Consequently a waiting writer re-reads the committed status when its competitor
releases the row; it cannot replace an offer after the review has resolved.
Existing conditional state updates remain in place. Notification and transition
writes stay inside the owning transaction, with a bounded 15-second deadline.

The HTTP paths and successful response shapes are unchanged:

| Command | Boundary |
| --- | --- |
| GET /staff/booking-reviews | Verified operator identity forwarded to the service |
| GET /staff/booking-reviews/:bookingId | Operator access, UUID required |
| PUT /staff/booking-reviews/:bookingId/outsourced-details | Operator with Staff profile, UUID and nonblank resource fields |
| POST /staff/booking-reviews/:bookingId/reject | Operator access, UUID and nonblank trimmed reason |
| POST /bookings/:bookingId/review-decision | Active owning Customer, UUID and existing APPROVE/REJECT enum |

Staff notifications exclude Driver-linked and inactive Staff recipients. No
internal assignment, reservation, payment, resource hold or submission timestamp
change is introduced by this slice. Frontend request bodies need no change.

## Remaining scope

A row lock is not a persistent queue claim or offer revision token. Two Staff
offer edits can still execute sequentially while the booking remains in review.
This slice does not prove that Customer consent refers to the version displayed
before a competing edit. Versioned offer/terms/consent history, close outcomes,
explicit withdrawal, expiry and durable queue ownership remain to be designed
and verified under #18. No expiry duration or commercial policy is invented.

## Verification

Updated unit fixtures and new access/HTTP cases cover actor forwarding, role and
Driver linkage denial, owned decisions, stale state rejection, UUID checks and
blank fields. The disposable PostgreSQL suite adds controlled row-lock cases for
an offer update and Customer decision queued behind a resolving transaction;
they must leave resolved status, offer details, notification counts and internal
assignments unchanged. These are authored tests, not executed evidence.

On November 30, 2026 the user reported all 23 focused unit tests and 21 HTTP
cases passing, clean lint and a successful Prisma generation/Nest build. These
checks use mocked persistence. The PostgreSQL rehearsal and live runtime
verification are not run for this slice. No checks were rerun by this task.
There is no additional migration. The previously merged
rejected-command audit migration/rehearsal gate remains recorded under #14.
