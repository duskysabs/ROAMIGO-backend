# Operational dashboard summaries

`GET /staff/dashboard/booking` and `GET /staff/dashboard/accounting` are read-only. Both require an active non-Driver Staff operator with active employment, or an active non-Driver Admin. The service verifies current database eligibility in the same repeatable-read transaction as the summary. No mutation locks, payment actions or allocation attempts run during reads.

Each response includes `asOf` in UTC. The frontend displays Asia/Manila time and fetches without caching on navigation and explicit refresh. These are snapshots, not push updates. Recent rows are limited to six with deterministic ordering. No Customer contact details, credentials, raw provider payloads or receipt references are returned.

## Booking

- Total bookings: all persisted booking states and channels, all time.
- Under review: BOOKING_REVIEW only.
- Upcoming confirmed trips: CONFIRMED or DISPATCHED, with departure at or after asOf. IN_PROGRESS trips are not upcoming.
- Awaiting payment and cancelled: counts in those exact booking states.
- Pending assignments: incomplete assignment requests whose bookings are PAID_AWAITING_ASSIGNMENT or RECOVERY_REQUIRED.
- Operational vehicles: non-deleted vehicles with AVAILABLE status, grouped by vehicle category. This does not establish schedule-specific eligibility, Driver readiness or maintenance clearance. All categories are included, including empty/inactive ones, so existing fleet records remain visible.
- Recent bookings: latest creation time, then UUID descending. Requested category is not an assigned vehicle. Review actions are linked only for BOOKING_REVIEW rows because the current Staff detail route is review-specific.
- To Do uses current review, unpaid and assignment counts. Sample registration-expiry alerts are removed because no authoritative registration-expiry field exists.

## Accounting

- Gross verified collections: sum of PHP payments in PAID, CONFIRMED or REFUNDED state with non-null paidAt. Refunded receipts remain part of historical gross collections. Fees and refunds are not subtracted. This is not net revenue.
- Outstanding unpaid quotes: full quoted prices of AWAITING_PAYMENT bookings with no paid, confirmed, refunded or paidAt payment evidence. This matches the current full-payment workflow, not a partial-payment or accounts-receivable ledger. Pending receipt evidence remains unpaid until verified.
- Overdue unpaid bookings: the same unpaid population with paymentDueAt less than or equal to asOf. Missing deadlines are excluded from overdue totals.
- Refund requests: persisted refunds in REQUESTED state. Counting records does not implement refund processing.
- Pending receipts: manual payments in PENDING state, matching the review queue.
- Recent payments: latest six PHP payment records, including unsuccessful attempts, by creation time then UUID descending.
- Follow-up: earliest unpaid deadlines first, null deadlines last, UUID tie-breaker, maximum six rows.

Money is serialized as exact two-decimal strings. Empty aggregates return real zeros. Query failures return an error response, never a fabricated empty summary. No migration is required. Other ledger, report, fleet and notification preview pages remain separate integration work.

## Verification

Authored unit and HTTP tests are in `test/unit/dashboard-pages.service.spec.ts`. Run them before delivery. Runtime evidence and executed check results should be recorded separately.
