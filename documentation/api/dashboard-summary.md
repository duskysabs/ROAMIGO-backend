# Staff dashboard summary

`GET /staff/dashboard/summary?limit=10` is a read-only operational snapshot for
active Administrator and non-Driver Staff accounts. Authentication role checks
run at the HTTP boundary and are repeated transactionally against current
database records. Driver-linked Staff, inactive Staff and inactive accounts are
denied.

The response contains one `asOf` timestamp used for every time-sensitive query:

- `bookings.statusCounts` contains every booking status, including zero counts.
- `bookings.futureDispatchedTrips` contains `DISPATCHED` bookings whose start is
  at or after `asOf`, ordered by start time.
- `accounting.verifiedGrossCollectionsPhp` is an exact two-decimal string. It
  sums only PHP payments in `PAID` state with `paidAt` set. Pending, confirmed,
  failed, expired and refunded payments are excluded.
- `accounting.pendingReceipts` contains manual payments awaiting review.
- `overdueUnpaid` contains `AWAITING_PAYMENT` bookings whose payment deadline is
  at or before `asOf`.
- `assignments.requests` contains assignment requests without `completedAt`.

The `limit` applies separately to each returned list, defaults to 10, and must
be between 1 and 50. Counts and the verified collection total are not limited.
This endpoint is a bounded dashboard summary, not a replacement for the full
operational queues.
