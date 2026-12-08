# Online booking advance notice

Implements backend #115 with frontend duskysabs/ROAMIGO-frontend#59.

Apply `npm run db:migrate` to the intended database before starting this branch. The additive migration creates one policy with a default of 3 calendar days. It does not edit existing bookings or authentication tables. No migration is applied automatically during startup.

## Contract

`GET /booking-options/advance-policy` is public and returns:

```json
{
  "minimumAdvanceDays": 3,
  "timezone": "Asia/Manila",
  "serverDate": "2026-12-03",
  "earliestDepartureDate": "2026-12-06",
  "version": 1,
  "updatedAt": "2026-12-01T00:00:00.000Z"
}
```

`GET /admin/booking-advance-policy` returns the same contract after active non-driver Administrator authorization. `PATCH /admin/booking-advance-policy` takes `minimumAdvanceDays` (integer from 1 to 3650) and `expectedVersion` (current version). The upper bound keeps booking horizons within the supported calendar range. Missing, zero, negative, fractional and string values are rejected. A stale version returns 409 without a write. A successful transaction increments the version and records before/after values, actor and timestamp in `master_data_audit`.

Both online Custom Trip and Tour Package quotes and submissions enforce the current policy. Earliest departure is the server's Manila calendar day plus the configured days, not a rolling hour duration. At 13:00 on December 3, a 3-day policy permits departure from 00:00 on December 6. Quotes and submissions hold a shared advisory transaction lock while checking policy and writing. Admin changes hold the corresponding exclusive lock.

Rejected requests return 400 with `code: BOOKING_ADVANCE_NOTICE_REQUIRED`, a human-readable `message`, and the current `policy` contract. The quote is not consumed and no booking is created. Policy storage errors return 503 with `code: BOOKING_ADVANCE_POLICY_UNAVAILABLE`. Completed idempotent retries return the original booking before checking notice settings. Staff face-to-face quotes and submissions are exempt. Payment deadlines remain separate.

## Verification status

Tests, lint, type checks and builds have not been run for this change. Unit cases cover calendar boundaries, quote rejection, stale submissions, idempotent recovery and administrator audit/authorization. HTTP cases cover authentication and DTO validation. Existing lifecycle tests isolate this policy with a mock; the new policy tests exercise the real check. Run the focused tests and the full suite before merge, followed by PostgreSQL integration against an isolated database.
