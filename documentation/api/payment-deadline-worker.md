# Payment deadline processing

Issue #98 under #16, paired with frontend #37. This worker is disabled by default.

## Policy and scope

Only ONLINE bookings still AWAITING_PAYMENT, with an overdue immutable paymentDueAt and a snapshot containing automaticCancellationEnabled: true, are eligible. Admin activation accepts this optional boolean, default false. Existing policy rows default false; existing booking snapshots are unchanged. Face-to-face bookings, absent deadlines and opted-out snapshots are excluded.

The worker rechecks the booking under its row lock. Paid funds, unknown payment records, allocations, assignment requests and prior cancellations prevent cancellation. A known PayMongo test checkout must be independently retrieved, closed and retrieved again with no paid, ongoing or unknown payment. Uncertain expiry attempts run the existing verified settlement path to retain a paid race, then stay in review. No guessed payment outcome or refund is recorded. Test-mode PayMongo is the only supported provider.

Cancellation, zero penalty, SYSTEM transition, expiry audit and Customer/operator notifications commit together. System cancellation has no customer requester. A failed database commit can retry after provider closure; overlapping workers produce one cancellation and one notification per recipient. This worker does not rewrite past deadlines, issue refunds, schedule reminders or resolve overdue Booking Review offers.

## Runbook

Apply migration 202611300009_payment_deadline_worker after the prior policy/expiry migrations. Keep PAYMENT_DEADLINE_WORKER_ENABLED=false during rollout. Use the normal protected backend environment and server-only test provider credentials. The command creates its database and service dependencies explicitly and exits without starting an HTTP server.

Dry run, no provider requests or writes:

```bash
npm run payments:process-deadlines -- --limit=20
```

A dry run reports rows scanned, not the number proven safe to cancel. Execution requires both the server environment flag set to true and each booking's stored Admin opt-in:

```bash
npm run payments:process-deadlines -- --execute --limit=20
```

The command outputs counts and nextCursor only. Limit is 1 to 100. If nextCursor is present, pass it as --cursor=UUID on the next batch, including when the batch contains review or opted-out records. Persist continuation across scheduled runs so early review records cannot starve later bookings. Reset the cursor after completing the scan. A batch containing errors exits nonzero; retry or inspect before advancing past those records. Do not treat a successful exit as proof all overdue rows were cancelled.

No hosted schedule is deployed by this change. Before enabling a scheduler, configure durable continuation/error handling, review the dry run and activate an opted-in policy explicitly. Disabling the server flag stops further execution without changing booking evidence. Database rollback of recorded payment/cancellation evidence is not an operational rollback strategy.

## Verification

On November 30, 2026, an isolated PostgreSQL database applied all 19 migrations and passed 31 integration cases, including provider closure followed by local transaction failure, concurrent recovery, immutable opt-out and one durable cancellation/notification. Provider HTTP was stubbed; this is not a new live PayMongo rehearsal. Focused unit tests cover execution gating, input bounds, legacy opt-out, unsafe payments, provider uncertainty, locked-state recheck and pagination. No hosted data or scheduler was changed.
