# Booking MVP API contract

## Customer catalog

- `GET /booking-options/vehicle-types` returns customer-selectable vehicle type
  IDs, names, and maximum available capacity. It never exposes vehicle plates,
  Driver records, or operational fleet status.
- `GET /tour-packages` returns active packages only.
- `GET /tour-packages/:tourPackageId` returns one active package or `404`.
  Stops are ordered and server-authoritative.

## Quote preview

`POST /bookings/quote` accepts the schedule and booking inputs. Custom Trips
submit ordered Geoapify place IDs, which the server resolves and routes before
pricing. The server validates the route shape, active package, and vehicle type
before using the pricing boundary. The response contains PHP amount, duration,
distance, pricing mode, and `resourceAvailability`, which is either `AVAILABLE`
or `REVIEW_REQUIRED`. A preview does not reserve capacity or permit a client to
choose the accepted price.

For Custom Trips, Geoapify supplies the authoritative route distance and
duration used in the quote response and retained as quote evidence. A
successful response includes a server-issued quote ID and a ten-minute expiry.
It does not reserve capacity.

## Custom Trip quotation baseline

Custom Trips use `custom-trip-tariff-v1`, selected by the active pricing
configuration for the requested `vehicleTypeId` at quote time. Each category has
its own base rate, minimum fare, included kilometres, included reserved minutes,
rate per excess kilometre and rate per excess hour. The formula is:

```text
max(minimum fare,
    base price
    + max(0, road kilometres - included kilometres) * kilometre rate
    + max(0, reserved minutes - included minutes) * hourly rate / 60)
```

Distance comes from server routing. Reserved time covers the requested departure
through return, rounded up to a whole minute; driving time remains a separate
estimate. Each excess charge is rounded half up to centavos using decimal
arithmetic. Planned stops do not add a second time charge.

Customers may submit `routeStopMinutes`, an array of whole minutes from 0 to
1,440 matching the ordered `routePlaceIds`. Missing durations default to zero.
The backend rejects schedules shorter than driving plus declared stop time and
requires Staff quotation for schedules longer than 24 hours. This response does
not create a Staff review booking or invent a price for an unsupported schedule.

Quotes return a `pricingBreakdown` with category, version, rates, included
allowances, route distance, reserved time, excess units, charge lines,
minimum-fare adjustment and total. The quote snapshot and resulting pricing
calculation retain this evidence. Customer booking reads expose only their own
stored breakdown. Quote consumption preserves its calculation and model version
without recalculating against current rates or the eventual vehicle assignment.

Tour Packages continue to add the separately configured
`packageVehicleSurcharge` to the package base price. Legacy configurations use
their previous base rate as the package surcharge until replaced. Legacy Custom
Trip configurations without a complete tariff reject new quotation requests;
existing quotes and bookings keep their accepted amounts. No real rate values
are seeded by the migration. Administrators must enter approved category rates.

Tolls, parking and separately agreed extras are excluded from this baseline.
Demand-adjustment bounds remain stored but are not applied by this model.

Apply migration `202612100001_custom_trip_rate_cards` and regenerate the Prisma
client before running this source. Database readiness checks require its columns.
Migration execution, tests, lint, type checks, build and live verification of
this change are not run.

## Customer bookings

For later manual payment and initial assignment states, see
[manual payments and initial assignment](./manual-payments-and-assignment.md).
Booking submission itself remains payment-independent.

- `POST /bookings` accepts `quoteId`, `idempotencyKey`, and the optional
  `requestReviewIfUnavailable` flag. It rechecks availability and consumes the
  unexpired quote once. An available internal vehicle creates the booking at
  `AWAITING_PAYMENT`. When none is available, the customer must send
  `requestReviewIfUnavailable: true`; the booking is then created at
  `BOOKING_REVIEW`. Retrying the same customer-scoped idempotency key and quote
  returns the original booking rather than creating another record. Keys must
  contain non-whitespace text. Different customers may use the same key.
  Reusing a customer key for a different quote returns `409`, including when
  the original quote has expired. The review opt-in is evaluated only for the
  first accepted submission; changing it on a matching retry cannot change the
  accepted booking. Legacy keys without a linked quote fail closed with `409`.
- `GET /bookings/me?status=&cursor=&limit=` returns a customer-owned page.
  `limit` defaults to 20 and is capped at 50.
- `GET /bookings/:bookingId` returns only a booking owned by the caller. A
  cross-customer ID returns `404`.
- `POST /bookings/:bookingId/review-decision` accepts `APPROVE` or `REJECT`
  with the displayed `offerVersion` when an offer exists. A stale version returns
  `409`; matching retries return the recorded decision without another mutation.
  Approval requires recorded outsourced details and moves the booking to
  `AWAITING_PAYMENT`; rejection moves it to `CANCELLED`.

## Staff booking review

- `GET /staff/booking-reviews` lists bookings currently in `BOOKING_REVIEW`.
- `GET /staff/booking-reviews/:bookingId` returns the review details.
- `PUT /staff/booking-reviews/:bookingId/outsourced-details` records or replaces
  the external provider, vehicle, Driver, contact, and agreed cost. It does not
  create company `Vehicle`, `Driver`, `Staff`, or `BookingAssignment` records.
  It requires `expectedVersion` (zero initially) and nonblank `customerTerms`.
  See [offer versions and consent](./booking-review-consent.md) for request,
  history, retry and coordinated deployment requirements.
- `POST /staff/booking-reviews/:bookingId/reject` marks a review `REJECTED` when
  Staff cannot secure a suitable external resource.

The customer response exposes the outsourced Driver and vehicle details but
does not expose the business's agreed outsourcing cost. Review decisions and
Staff rejection are recorded in `BookingTransition`; relevant users receive
in-application booking notifications.

Booking, payment, assignment, cancellation, and refund states are separate
response fields. A quote is not a payment, reservation, assignment, or trip
confirmation.
