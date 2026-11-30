# Versioned outsourced offers and Customer consent

Issue #18 follow-up, November 30, 2026. This changes request contracts and adds
`202611300003_review_offer_consent`. See the
[local verification record](../testing/review-consent-rehearsal.md) for executed
checks and the remaining hosted deployment boundary.

## Staff offer revisions

`PUT /staff/booking-reviews/:bookingId/outsourced-details` retains the resource
fields and numeric `agreedCost`. It now requires `expectedVersion` (integer,
zero for no existing offer) and nonblank `customerTerms` (maximum 2,000 characters).
Staff must use the version returned by the current detail read. Under the booking
row lock the service compares the expected version, increments it and appends an
immutable snapshot containing the normalized resource details, internal cost,
current Customer quote and terms. A stale edit returns `409 STALE_REVIEW_OFFER`
without replacing the offer. Reload and review the latest record before saving.

The quote is not editable through this endpoint. Internal cost is not the
Customer's price. Each accepted save creates a new version, even if values match.
A retry after a lost save response must reload rather than guess a new version.

Staff detail reads include ordered `reviewEvents` with actor names and immutable
snapshots. The current pending queue still excludes resolved reviews. A durable
history search across closed reviews is outside this slice.

## Customer decision

`GET /bookings/:bookingId` includes safe `outsourcedDetails.version` and
`customerTerms` alongside provider, vehicle and Driver information. It excludes
internal outsourcing cost and Staff history. The Customer frontend shows these
details and the existing quote, then requires an explicit acknowledgement.

```json
{ "decision": "APPROVE", "offerVersion": 2 }
```

An offer decision, including rejection, must name the current displayed version.
Stale or omitted versions for an existing offer return `409`. Approval moves a
review to `AWAITING_PAYMENT`; rejection moves it to `CANCELLED`. Before any offer
exists, `{ "decision": "REJECT" }` withdraws the request without inventing a
version. Approval without an offer is rejected.

The owning active Customer and non-driver account checks remain server enforced.
The booking lock serializes consent with offer replacement and Staff rejection.
The decision event, status transition and notifications commit together. Retrying
the same action and version returns its original recorded result without another
mutation, even if the booking has since progressed. A conflicting retry returns
`409`. The returned replay state is a command receipt, not necessarily the latest
booking state; reread the booking afterward. On an uncertain response, the UI
offers only retrying that same decision. On conflict it requires a fresh read.

## Evidence and deployment

`booking_review_event` is append-only, rejects update/delete/truncate and denies
direct anon/authenticated access. The migration captures only each currently
stored legacy offer at version 1, labelled `LEGACY_OFFER_CAPTURED`. It preserves
the original recorded timestamp inside the snapshot and leaves additional terms
empty. It does not reconstruct earlier revisions or assert prior consent.

Generate the Prisma client, validate the complete migration chain in a fresh
disposable local database, and coordinate backend/frontend release because old
Staff request bodies no longer satisfy the contract. The full migration chain
and legacy backfill were verified on disposable local databases. No hosted
migration or application deployment was performed.

Authored cases cover stale revisions, decision replay/conflict, no-offer
withdrawal, HTTP validation, proxy authorization, database competing writers,
history immutability and rollback when history insertion fails. Focused tests and
the 25-case PostgreSQL suite passed; live browser verification also passed. The
verification record distinguishes user-run checks from later local execution.

Queue ownership, expiry duration, richer close outcomes and geographic service
policy remain open under #18 or their owning issue. This change introduces no
payment, assignment or trip confirmation.
