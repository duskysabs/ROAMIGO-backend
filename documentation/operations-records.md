# Operations records and Driver readiness

The Staff/Accounting frontend now consumes `/staff/records/bookings`, `calendar`, `payments`, `balances`, `refunds`, `reports` and `finance-reports`. Reads require active non-driver Staff or Admin eligibility inside a repeatable-read transaction. Lists validate page, limit (maximum 100), search, month and view. The frontend requests 30 records per page.

`GET /staff/records/bookings/:id` returns a booking summary plus payment evidence, refund records, Driver dispatch details, Driver event notes, trip completion and turnaround checks. It selects application-owned display fields and does not return checkout URLs, signing secrets or credentials.

Payment history reads all persisted statuses, unlike the existing pending-manual-review endpoint. The original review and recording commands remain unchanged. Balances derive from bookings awaiting payment, subtracting PAID/CONFIRMED amounts using Decimal arithmetic. Pending receipt evidence is not cash received. The AccountsReceivable model does not currently have an application write lifecycle and is not treated as an authoritative ledger by these views.

Monthly Booking reports use Manila departure months. Collection reports use paid dates where recorded, with a created-date fallback otherwise. Completed refunds use processed dates. Report amounts are not a claim of recognized accounting revenue. Refund reads show recorded method and reference, separately from the original payment channel. This change does not add a PayMongo refund execution endpoint.

## Driver turnaround policy

Drivers now use `POST /driver/turnarounds/:turnaroundId/resolve-issue` and `POST /driver/turnarounds/:turnaroundId/release`, both with a bounded reason. The active Driver identity and ownership are rechecked in the transaction. Client identity or status overrides are not accepted. The release command retains the allocation advisory lock, row lock, all checklist checks, unresolved-issue block, active-maintenance block, designated-pair validation, resource-hold release and immutable audit event. It does not provide a general availability toggle.

Legacy Staff resolve/release endpoints remain available for compatibility. The normal frontend no longer depends on Staff release or a separate post-trip queue. Driver reports and turnaround results are inspectable through booking details. Existing database release safeguards remain in place and no migration is needed.

`GET /user-profiles/me` returns only the authenticated user's editable name and contact fields. Updates continue through the existing PATCH endpoint. The frontend allows no role, account-status or employment changes.

## Verification

New focused tests cover exact balances, read authorization, pagination filters, Driver ownership, maintenance rejection and Driver command HTTP permissions. On December 3, 2026 the user reported 14 unit tests, 15 current-checkout HTTP tests, lint, build and 109/109 Postman inventory/assertion coverage passing. The HTTP command also discovered 9 older work-folder tests, which are not counted as current-checkout coverage. A fresh loopback-only PostgreSQL 17 container then applied all 19 migrations and passed all 31 integration cases, including both Staff and owned-Driver release. Actual reads of all seven record resources and booking payment/Driver/turnaround details succeeded against the disposable database, including a synthetic refund record. The pg concurrent-query deprecation warning remains. Browser verification is still pending because the local applications were not listening when checked. No hosted database or payment provider was changed. Deploy backend before frontend and Driver changes. The frontend's `docs/OPERATIONS_RECORDS.md` contains the verification commands and browser rehearsal checklist.


## December 3 connected browser verification

Chrome incognito exercised the local frontend on 3000, Driver PWA on 3002 and backend on 3014. Staff login, all-bookings reads, the month calendar and schedule-to-booking dialog, payment detail-to-booking navigation, exact Customer-to-booking history and monthly reports loaded live records. Escape closed the booking dialog. The downloaded Booking report CSV matched the four visible status counts (8 bookings in that snapshot). Collections showed PHP 14800.00 and zero processed refunds for the selected month. Refunds correctly displayed an empty state for the shared test project. Historical online records retain the stored OTHER method and are not relabelled as card evidence.

A separate readiness-only synthetic Driver/vehicle/booking fixture avoided changing the existing upcoming booking. It did not create a payment or simulate an actual trip. At 390px mobile emulation, the Driver completed cleaning, inspection and refueling, reached READY, reported an issue and reached BLOCKED, resolved the issue, returned to READY and confirmed readiness. Staff Fleet then displayed the test vehicle AVAILABLE. Read-only database inspection confirmed RELEASED turnaround, available Driver and vehicle, a released hold and exactly one RELEASED event by the owning Driver. The event sequence was CREATED, CLEANING_COMPLETED, INSPECTION_COMPLETED, REFUELING_COMPLETED, ISSUE_REPORTED, ISSUE_RESOLVED, RELEASED.

The synthetic Staff profile address persisted after reload and was restored to blank. The browser review identified crowded desktop table columns, pagination spacing, an unnecessary required phone field, misleading payable labels on closed bookings and duplicated confirmation wording. The local fixes passed 16 backend tests, 14 frontend tests and 5 Driver tests, with clean lint and successful builds in all three repositories. The API/auth HTTP checks supplied earlier remain separate evidence; the PostgreSQL lifecycle suite passed 31 cases on the disposable database.

After the user restarted the backend and Driver production processes, both final browser checks passed: cancelled bookings show the cancellation/closure settlement notice and the released Driver sees Current status: AVAILABLE. The main frontend runs in development mode. No repository commit, push, PR, merge or deployment was performed in this verification step.
