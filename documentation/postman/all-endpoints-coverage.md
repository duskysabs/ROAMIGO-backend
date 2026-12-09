# Complete API endpoint coverage

The password recovery feature adds three public, rate-limited POST endpoints: `/auth/password-recovery/request`, `/auth/password-recovery/verify` and `/auth/password-recovery/reset`. Authored negative requests and assertions are in `ROAMIGO-password-recovery.postman_collection.json`. These deliberately invalid inputs cover route validation without sending mail or changing real accounts. Live and automated verification have not been run for this addition.

The booking advance notice change adds three authored requests and assertions in
`ROAMIGO-booking-advance-policy.postman_collection.json`: public policy read,
Administrator policy read, and version-checked Administrator update. This collection
and the coverage checker have not been executed for this change.

The local Operations records change adds authored requests in
`ROAMIGO-operations-records.postman_collection.json` for `GET /staff/records/:resource`,
`GET /staff/records/bookings/:id`, `GET /user-profiles/me`, and the Driver-owned
turnaround resolve/release endpoints. These additions and the coverage check have
not been executed; older inventory totals below describe their recorded baseline.

Original inventory source: 98fee6570219a9788286a318baadd32895453fbe (dev), with later booking-channel, cancellation, master-data, and notification extensions listed below. Inventory is derived from controller classes, method decorators, guards and HTTP status overrides. All controllers are mounted by AppModule or its imported modules.

101 unique method/path combinations, 212 requests, 81 per-endpoint missing-auth checks across the original table and extensions. This is authored coverage, not executed evidence. Missing fixture/scenario/provider settings produce explicit skips. Unexpected HTTP errors fail; they are not accepted as positive results.

| Method | Endpoint | Primary request folder | Access | Source |
| --- | --- | --- | --- | --- |
| POST | /admin/fleet/drivers/:driverId/deactivate | 13 Scratch cleanup only | ADMIN | [src/fleet/fleet-admin.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet-admin.controller.ts#L46) |
| PATCH | /admin/fleet/drivers/:driverId | 04 Scratch fleet and readiness | ADMIN | [src/fleet/fleet-admin.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet-admin.controller.ts#L38) |
| POST | /admin/fleet/drivers | 04 Scratch fleet and readiness | ADMIN | [src/fleet/fleet-admin.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet-admin.controller.ts#L33) |
| DELETE | /admin/fleet/vehicles/:vehicleId | 13 Scratch cleanup only | ADMIN | [src/fleet/fleet-admin.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet-admin.controller.ts#L28) |
| PATCH | /admin/fleet/vehicles/:vehicleId | 04 Scratch fleet and readiness | ADMIN | [src/fleet/fleet-admin.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet-admin.controller.ts#L20) |
| POST | /admin/fleet/vehicles | 04 Scratch fleet and readiness | ADMIN | [src/fleet/fleet-admin.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet-admin.controller.ts#L15) |
| POST | /admin/pricing-configurations/:configurationId/activate | 06 Package and pricing administration | ADMIN | [src/pricing/pricing-configurations.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/pricing/pricing-configurations.controller.ts#L14) |
| POST | /admin/pricing-configurations/:configurationId/deactivate | 06 Package and pricing administration | ADMIN | [src/pricing/pricing-configurations.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/pricing/pricing-configurations.controller.ts#L15) |
| GET | /admin/pricing-configurations | 06 Package and pricing administration | ADMIN | [src/pricing/pricing-configurations.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/pricing/pricing-configurations.controller.ts#L12) |
| POST | /admin/pricing-configurations | 06 Package and pricing administration | ADMIN | [src/pricing/pricing-configurations.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/pricing/pricing-configurations.controller.ts#L13) |
| PATCH | /admin/staff/:staffId/employment-status | 03 Scratch Staff administration | ADMIN | [src/staff/staff-admin.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/staff/staff-admin.controller.ts#L47) |
| PATCH | /admin/staff/:staffId/profile | 03 Scratch Staff administration | ADMIN | [src/staff/staff-admin.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/staff/staff-admin.controller.ts#L39) |
| GET | /admin/staff/:staffId | 03 Scratch Staff administration | ADMIN | [src/staff/staff-admin.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/staff/staff-admin.controller.ts#L34) |
| GET | /admin/staff | 03 Scratch Staff administration | ADMIN | [src/staff/staff-admin.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/staff/staff-admin.controller.ts#L29) |
| POST | /admin/staff | 03 Scratch Staff administration | ADMIN | [src/staff/staff-admin.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/staff/staff-admin.controller.ts#L24) |
| POST | /admin/tour-packages/:tourPackageId/activate | 06 Package and pricing administration | ADMIN | [src/tour-packages/tour-packages.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/tour-packages/tour-packages.controller.ts#L42) |
| POST | /admin/tour-packages/:tourPackageId/deactivate | 13 Scratch cleanup only | ADMIN | [src/tour-packages/tour-packages.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/tour-packages/tour-packages.controller.ts#L46) |
| PUT | /admin/tour-packages/:tourPackageId/stops | 06 Package and pricing administration | ADMIN | [src/tour-packages/tour-packages.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/tour-packages/tour-packages.controller.ts#L36) |
| PATCH | /admin/tour-packages/:tourPackageId | 06 Package and pricing administration | ADMIN | [src/tour-packages/tour-packages.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/tour-packages/tour-packages.controller.ts#L30) |
| POST | /admin/tour-packages | 06 Package and pricing administration | ADMIN | [src/tour-packages/tour-packages.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/tour-packages/tour-packages.controller.ts#L24) |
| POST | /auth/login | 00 Start and role sessions | Public | [src/auth/auth.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/auth/auth.controller.ts#L35) |
| GET | /auth/me | 00 Start and role sessions | Authenticated | [src/auth/auth.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/auth/auth.controller.ts#L42) |
| POST | /auth/signup | 01 Optional customer onboarding | Public | [src/auth/auth.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/auth/auth.controller.ts#L28) |
| GET | /booking-options/vehicle-types | 02 Profiles and catalogs | Public | [src/booking-options/booking-options.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/booking-options/booking-options.controller.ts#L7) |
| GET | /bookings/:bookingId/payments | 09 Manual payment and allocation | CUSTOMER | [src/payments/payments.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/payments/payments.controller.ts#L19) |
| POST | /bookings/:bookingId/review-decision | 11 Pre-confirmation review alternatives | CUSTOMER | [src/bookings/bookings.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/bookings/bookings.controller.ts#L55) |
| GET | /bookings/:bookingId | 08 Customer booking workflow | CUSTOMER | [src/bookings/bookings.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/bookings/bookings.controller.ts#L46) |
| GET | /bookings/me | 08 Customer booking workflow | CUSTOMER | [src/bookings/bookings.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/bookings/bookings.controller.ts#L19) |
| POST | /bookings/quote | 08 Customer booking workflow | CUSTOMER | [src/bookings/bookings.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/bookings/bookings.controller.ts#L37) |
| POST | /bookings | 08 Customer booking workflow | CUSTOMER | [src/bookings/bookings.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/bookings/bookings.controller.ts#L28) |
| POST | /driver/assignments/:id/acknowledge | 10 Driver owned reads and execution | DRIVER | [src/driver/driver.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/driver/driver.controller.ts#L18) |
| POST | /driver/assignments/:id/decline | 12 Independent terminal alternatives | DRIVER | [src/driver/driver.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/driver/driver.controller.ts#L19) |
| GET | /driver/assignments/:id | 10 Driver owned reads and execution | DRIVER | [src/driver/driver.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/driver/driver.controller.ts#L16) |
| GET | /driver/assignments | 10 Driver owned reads and execution | DRIVER | [src/driver/driver.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/driver/driver.controller.ts#L15) |
| GET | /driver/me | 00 Start and role sessions | DRIVER | [src/driver/driver.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/driver/driver.controller.ts#L14) |
| POST | /driver/trips/:id/arrive | 10 Driver owned reads and execution | DRIVER | [src/driver/driver.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/driver/driver.controller.ts#L21) |
| POST | /driver/trips/:id/complete | 10 Driver owned reads and execution | DRIVER | [src/driver/driver.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/driver/driver.controller.ts#L23) |
| POST | /driver/trips/:id/en-route | 10 Driver owned reads and execution | DRIVER | [src/driver/driver.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/driver/driver.controller.ts#L20) |
| GET | /driver/trips/:id/navigation-link | 10 Driver owned reads and execution | DRIVER | [src/driver/driver.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/driver/driver.controller.ts#L17) |
| POST | /driver/trips/:id/start | 10 Driver owned reads and execution | DRIVER | [src/driver/driver.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/driver/driver.controller.ts#L22) |
| GET | / | 00 Start and role sessions | Public | [src/app.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/app.controller.ts#L8) |
| GET | /locations/:placeId | 07 Locations and routing | Public | [src/locations/locations.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/locations/locations.controller.ts#L27) |
| GET | /locations/autocomplete | 07 Locations and routing | Public | [src/locations/locations.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/locations/locations.controller.ts#L14) |
| POST | /routes/preview | 07 Locations and routing | Public | [src/routing/routing.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/routing/routing.controller.ts#L8) |
| POST | /staff/assignment-requests/:bookingId/retry | 09 Manual payment and allocation | ADMIN/STAFF | [src/assignments/assignments.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/assignments/assignments.controller.ts#L18) |
| GET | /staff/assignment-requests | 09 Manual payment and allocation | ADMIN/STAFF | [src/assignments/assignments.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/assignments/assignments.controller.ts#L13) |
| PUT | /staff/booking-reviews/:bookingId/outsourced-details | 11 Pre-confirmation review alternatives | ADMIN/STAFF | [src/bookings/booking-reviews.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/bookings/booking-reviews.controller.ts#L24) |
| POST | /staff/booking-reviews/:bookingId/reject | 11 Pre-confirmation review alternatives | ADMIN/STAFF | [src/bookings/booking-reviews.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/bookings/booking-reviews.controller.ts#L37) |
| GET | /staff/booking-reviews/:bookingId | 11 Pre-confirmation review alternatives | ADMIN/STAFF | [src/bookings/booking-reviews.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/bookings/booking-reviews.controller.ts#L19) |
| GET | /staff/booking-reviews | 11 Pre-confirmation review alternatives | ADMIN/STAFF | [src/bookings/booking-reviews.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/bookings/booking-reviews.controller.ts#L14) |
| POST | /staff/bookings/:bookingId/payments/manual | 09 Manual payment and allocation | ADMIN/STAFF | [src/payments/payments.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/payments/payments.controller.ts#L13) |
| POST | /staff/driver-responses/process-expired | 12 Independent terminal alternatives | ADMIN/STAFF | [src/driver/driver.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/driver/driver.controller.ts#L30) |
| PATCH | /staff/drivers/:driverId/status | 04 Scratch fleet and readiness | ADMIN/STAFF | [src/fleet/fleet.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet.controller.ts#L52) |
| GET | /staff/drivers/:driverId | 05 Operational fleet reads | ADMIN/STAFF | [src/fleet/fleet.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet.controller.ts#L39) |
| GET | /staff/drivers | 05 Operational fleet reads | ADMIN/STAFF | [src/fleet/fleet.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet.controller.ts#L34) |
| GET | /staff/fleet/availability | 04 Scratch fleet and readiness | ADMIN/STAFF | [src/fleet/fleet.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet.controller.ts#L68) |
| POST | /staff/payment-reviews/:paymentId/approve | 09 Manual payment and allocation | ADMIN/STAFF | [src/payments/payments.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/payments/payments.controller.ts#L31) |
| POST | /staff/payment-reviews/:paymentId/reject | 12 Independent terminal alternatives | ADMIN/STAFF | [src/payments/payments.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/payments/payments.controller.ts#L37) |
| GET | /staff/payment-reviews | 09 Manual payment and allocation | ADMIN/STAFF | [src/payments/payments.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/payments/payments.controller.ts#L25) |
| GET | /staff/tour-packages | 02 Profiles and catalogs | ADMIN/STAFF | [src/tour-packages/tour-packages.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/tour-packages/tour-packages.controller.ts#L20) |
| GET | /staff/trip-completions/:id | 10 Driver owned reads and execution | ADMIN/STAFF | [src/driver/driver.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/driver/driver.controller.ts#L37) |
| PUT | /staff/vehicles/:vehicleId/designated-driver | 04 Scratch fleet and readiness | ADMIN/STAFF | [src/fleet/fleet.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet.controller.ts#L60) |
| PATCH | /staff/vehicles/:vehicleId/status | 04 Scratch fleet and readiness | ADMIN/STAFF | [src/fleet/fleet.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet.controller.ts#L44) |
| GET | /staff/vehicles/:vehicleId | 05 Operational fleet reads | ADMIN/STAFF | [src/fleet/fleet.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet.controller.ts#L26) |
| GET | /staff/vehicles | 05 Operational fleet reads | ADMIN/STAFF | [src/fleet/fleet.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/fleet/fleet.controller.ts#L18) |
| GET | /tour-packages/:tourPackageId | 02 Profiles and catalogs | Public | [src/tour-packages/tour-packages.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/tour-packages/tour-packages.controller.ts#L17) |
| GET | /tour-packages | 02 Profiles and catalogs | Public | [src/tour-packages/tour-packages.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/tour-packages/tour-packages.controller.ts#L14) |
| POST | /user-profiles/me/complete | 01 Optional customer onboarding | Authenticated | [src/user-profiles/user-profiles.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/user-profiles/user-profiles.controller.ts#L29) |
| PATCH | /user-profiles/me | 02 Profiles and catalogs | Authenticated | [src/user-profiles/user-profiles.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/user-profiles/user-profiles.controller.ts#L45) |
| GET | /user-profiles | 02 Profiles and catalogs | ADMIN | [src/user-profiles/user-profiles.controller.ts](https://github.com/duskysabs/ROAMIGO-backend/blob/98fee6570219a9788286a318baadd32895453fbe/src/user-profiles/user-profiles.controller.ts#L58) |

## Cases beyond one request per endpoint

### Fleet turnaround and release extension (#28)

The complete collection includes the Driver current/checklist/issue routes and
the Staff queue/issue-resolution/release routes. Mutating requests require a
synthetic `turnaroundId`; they are authored presentation templates and do not
run against shared data automatically. See `../api/fleet-turnaround.md`.

### Health and dashboard extension (#102)

`GET /health/live` and `GET /health/ready` are public probes with response
assertions. `GET /staff/dashboard/summary` has an authorized Staff request and
a missing-auth assertion. Dashboard definitions are documented in
`../api/dashboard-summary.md`.

Role logins, customer onboarding, signup for a scratch employee, reversible readiness changes, submission replay, review alternatives, missing authentication for every protected endpoint, ownership denials and invalid DTO/state inputs are separate requests. Terminal alternatives deliberately require distinct records/scenarios.

Not implemented endpoints (refunds, general turnaround release, partner APIs and general notification reads) are not invented. The timeout endpoint is exercised, but proving expiration requires a genuinely overdue unanswered assignment. No artificial sleep or deadline rewrite is included.


### Booking-channel extension (#63)

| Endpoint | Collection coverage |
| --- | --- |
| POST /staff/bookings/face-to-face/quote | 08b operator quote and folder 14 missing-auth case |
| POST /staff/bookings/face-to-face | 08b operator submit/replay and folder 14 missing-auth case |

Folder 08b includes ONLINE manual-receipt denial. Folder 09 uses FACE_TO_FACE
fixture variables. The authored totals are now 72 endpoints, 164 templates and
63 missing-auth checks. These counts do not claim live execution.


### Unpaid cancellation extension (#65)

POST /bookings/:bookingId/cancel is covered by folder 16 owner/replay requests,
folder 15 Staff denial and folder 14 missing-auth. Authored collection totals:
73 endpoints, 168 templates and 64 missing-auth cases. No new collection requests
were executed during implementation. See ../api/unpaid-cancellation.md.


### Master-data extension (#22)

GET/POST /admin/vehicle-types and PATCH /admin/vehicle-types/:vehicleTypeId are
covered by folder 17 and missing-auth folder 14. Authored totals are 76 endpoints,
175 templates and 67 missing-auth cases. Package/pricing mutation bodies are
unchanged; actor identity and immutable audit evidence are now service-owned.
These are authored templates, not runtime passes.


### Notification inbox extension (#29)

| Endpoint | Collection coverage |
| --- | --- |
| GET /notifications | 18 Notification inbox and folder 14 missing-auth case |
| GET /notifications/unread-count | 18 Notification inbox and folder 14 missing-auth case |
| PATCH /notifications/:notificationId/read | 18 Notification inbox and folder 14 missing-auth case |
| PATCH /notifications/read-all | 18 Notification inbox and folder 14 missing-auth case |

The inbox reads and marks only the authenticated recipient's notifications.
The authored collection totals above include these four routes and eight requests.

### PayMongo test checkout extension (#67)

| Endpoint | Collection coverage |
| --- | --- |
| POST /bookings/:bookingId/payments/paymongo/checkout | 19 PayMongo test checkout and folder 14 missing-auth case |
| POST /webhooks/paymongo/test | 19 PayMongo unsigned denial check; real signed delivery requires PayMongo test mode |

The authored collection totals above include these two routes and three requests.

## Review handler extension (#86)

Three POST commands under /staff/booking-reviews/:bookingId: claim, release and
takeover. The new handler folder adds three deliberate write scenarios and three
missing-auth cases. Claim uses the current version; release/takeover require a
reason and takeover is Admin-only. Read the detail first to capture claim version.
Set scenario=reviewClaims and runWrites=true only on disposable fixtures. These
new Postman cases are authored and not executed. The collection includes the PayMongo checkout routes.


## PayMongo reconciliation extension (#90)

POST /staff/bookings/:bookingId/payments/paymongo/reconcile adds one support
scenario and one missing-auth case. The support scenario requires
scenario=paymongoReconcile, runWrites=true, runProviderCalls=true and staffToken.
Use a stored paid test checkout on a disposable fixture. These requests are
authored and not executed. See ../api/paymongo-reconciliation.md.


## Admin payment policy extension (#94)

GET /admin/payment-policies and POST /admin/payment-policies/activate add two
known endpoints and four authored templates including missing-auth checks. List
first to capture paymentPolicyExpected. Activation requires scenario=paymentPolicy,
runWrites=true and adminToken. The example cutoff is synthetic and must be reviewed
before any write. These requests were not executed. See ../api/payment-policies.md.


## Overdue payment support (#96)

GET /staff/payment-deadlines/overdue adds one read and one missing-auth template.
It is a review queue, not a cancellation eligibility decision. No request executed.
See ../api/payment-deadline-queue.md.


## PayMongo expiry extension (#92)

POST /staff/bookings/:bookingId/payments/paymongo/expire adds one support
scenario and one missing-auth case. The support scenario requires
scenario=paymongoExpire, runWrites=true, runProviderCalls=true and staffToken.
Use a stored unpaid test checkout on a disposable fixture. These requests are
authored and not executed. See ../api/paymongo-expiry.md.
