# Booking Review queue ownership

Follow-up to #18. A persistent claim coordinates work on a pending review only.
It does not reserve resources, record payment or confirm a trip.

Staff list/detail include `reviewClaim` with a version, handler identity/name and
claim timestamp. Null means unclaimed at version zero. A released claim retains
its incremented version with null handler and timestamp. All legacy reviews start
unclaimed; the migration does not infer a handler from the latest offer recorder.

| POST endpoint under /staff/booking-reviews/:bookingId | Body | Permission |
| --- | --- | --- |
| claim | expectedVersion | Active non-driver Staff/Admin, unclaimed review |
| release | expectedVersion, reason | Current handler or active non-driver Admin |
| takeover | expectedVersion, reason | Active non-driver Admin only |

Versions are nonnegative integers. Reasons are trimmed, nonblank and at most
2,000 characters. Actor identity is server owned. A stale version or claim by
another handler returns 409; unauthorized override returns 403. Retrying claim
when already the handler, or release when already unclaimed, returns current
state without another event. Conflicts and uncertain responses require a fresh
detail read before further action. These are current-state operations, not
receipts asserting that every repeated request made a new change.

All claim commands lock the booking row and recheck review state and operator
eligibility in the transaction. Only the current handler may replace an offer or
reject a review. Admin must take over before changing someone else's review.
Other operators retain read access. Customer decisions remain independent of
handler ownership and automatically release a held claim in the same transaction
as resolution. Staff rejection also releases it. A resolved review cannot be
claimed, and rejected commands retain the existing failed-attempt audit boundary.

Claim, release and takeover append immutable review events with actor, time,
claim revision, previous/new handler and reason. No Customer response exposes
these operational details. The new claim table denies direct anon/authenticated
access. Mutation failure rolls back the claim and its event together.

The frontend queue shows the handler. Review details reuse the existing Panel,
Modal and Button controls, disable edits until owned, and require a reason for
handover or Admin takeover. Reload checks current ownership after uncertain results.

Migration: `202611300004_booking_review_claims`. Deploy the paired frontend and
backend together because existing offer/rejection commands now require ownership.
No claim is automatically expired. Admin takeover/release provides recovery for
an unavailable handler; expiry duration and broader close policy remain open.

Verification on November 30, 2026 passed: 29 focused unit tests, 10 HTTP tests,
lint and build. A fresh disposable PostgreSQL database applied all 13 migrations
and passed 26 database tests. Browser verification covered Staff claim, reasoned
release, disabled editing without ownership, Admin takeover with a reason, offer
editing after takeover and Customer approval while the Admin held the claim.
Stored evidence confirmed claim version 5 with no owner or claim time after
approval, one booking transition and no payment or assignment for that review.

## User-run checks

From `work/issue22-master-data` on `codex/18-review-queue-claims`, generate the
claim client, verify ownership/replay rules and HTTP authorization, then lint/build:

```bash
npx prisma generate --config prisma7.config.ts
npm test -- test/unit/booking-review*.spec.ts
npm run test:e2e -- test/e2e/booking-reviews.e2e-spec.ts
npm run lint
npm run build
```

In the frontend checkout, the sandbox branch contains the paired claim branch:

```bash
node --test tests/review-claims.test.mjs tests/review-consent.test.mjs tests/paymongo-access.test.mjs
npm run lint
npm run build
```

These frontend cases verify parser/proxy boundaries; they do not prove the live
claim controls. Use the disposable PostgreSQL procedure in
`documentation/testing/manual-payments-postgres.md` on a new local target before
live browser rehearsal. Do not reuse a populated rehearsal database for the suite.
