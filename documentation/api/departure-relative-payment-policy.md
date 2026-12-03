# Departure-relative payment deadlines

This change extends the payment policy under #16. It is separate from minimum
advance booking days (#115), automatic cancellation (#98), and reminder delivery.

## Policy contract

`POST /admin/payment-policies/activate` retains its existing Admin authorization,
reviewed active version, confirmation, advisory lock and immutable history.

Set `cutoffMinute: null` to preserve each departure's Asia/Manila clock time on
the configured earlier calendar date. For example, departure December 10 at
09:00 with `daysBefore: 3` gives December 7 at 09:00. Relative timing requires
1 to 30 days. An integer cutoff retains the existing fixed-time behavior.

`lateBookingMode: REVIEW` requires `graceMinutes: 0`. Submission at or after the
cutoff persists `BOOKING_REVIEW`, the original passed deadline, and an immutable
`requiresPaymentReview: true` snapshot. It records the review reason and notifies
operators. This applies whether internal resources are available or not.

Payment deadline review is not outsourced transport approval. No payment,
assignment or deadline extension is authorized by entering review. Staff may
claim and decline the request, or discuss a new eligible schedule with the
Customer. The Customer may withdraw it. Outsourced-offer recording and Customer
approval are rejected for these reviews. A late-payment approval/extension
workflow is not implemented and requires an approved business policy first.

Existing `REJECT` and `GRACE` behavior is retained. Existing booking deadlines
and policy snapshots are not recalculated. New policy activation affects only
future submissions, including Staff-created submissions under the existing
shared payment-policy boundary. Successful idempotent retries retain the
original booking. Automatic cancellation remains disabled.

## Rollout and verification

Apply `202612030002_departure_relative_payment_policy` before the new backend,
then deploy the matching frontend. The migration permits nullable cutoffs and
the REVIEW mode without changing existing policies or bookings. Do not activate
the new policy until both applications have been verified together.

Regression cases were authored for departure clock-time preservation, Manila
midnight, year and leap-year boundaries, cutoff equality, no implicit grace,
Admin activation, late booking submission with both availability outcomes, and
denial of outsourced-offer approval for payment review. Frontend cases cover the
relative policy command and invalid zero-day or grace combinations.

Verification passed: 36 focused backend unit tests, 15 HTTP tests, 18 frontend tests, lint and production builds in both repositories. All 21 migrations applied to a fresh disposable PostgreSQL database and all 32 PostgreSQL tests passed. No browser rehearsal, hosted migration or hosted policy activation has been performed.
