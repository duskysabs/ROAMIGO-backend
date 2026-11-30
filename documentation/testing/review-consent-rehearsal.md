# Versioned Booking Review verification

November 30, 2026. Related: backend #18 and frontend
[issue #27](https://github.com/duskysabs/ROAMIGO-frontend/issues/27).

## Executed checks

The user supplied passing Prisma generation, 35 unit tests, eight HTTP cases,
clean backend lint and build, and five frontend tests with clean lint/build.

The subsequent disposable database rehearsal applied all 12 migrations to
`roamigo_consent_20261130_test`. Its first run passed 24 of 25 tests; the rollback
fixture had replaced the complete history delegate and omitted `findFirst`.
After preserving the other delegate methods, all 12 migrations applied to a
second fresh `roamigo_consent_20261130_retry_test` database and all 25 PostgreSQL
cases passed. This includes the earlier rejected-command audit and controlled
review row-lock cases, plus concurrent offer edits, stale Customer consent,
matching replay, immutable history and rollback on history-write failure.

A new copy of the old pricing-switch test database,
`roamigo_consent_legacy_test`, received the final three migrations. A synthetic
pre-migration offer produced exactly one `LEGACY_OFFER_CAPTURED` event with
version 1, the original actor and timestamp, empty additional terms and no
fabricated Customer decision. The original test database was preserved.

Backend lint and build passed again after the fixture correction. Live browser
verification found that parsing Staff history at both server and client
boundaries lost actor names. The parser now preserves the normalized name; the
regression increased the frontend focused suite to six passing tests. Frontend
lint and production build passed again. Git diff whitespace checks passed.

## Live browser and stored-record evidence

The real built backend ran on localhost:3001 against the disposable database.
The real built frontend ran on localhost:3003. Newly created synthetic identities
authenticated through the already approved non-production Supabase Auth project;
application profiles and bookings were created only in the local database.
No hosted application migration or application-record mutation was performed.

- Staff recorded version 1 and revised it to version 2 through the UI. A second
  stale Staff view could not overwrite it and required Reload review.
- A competing verified Staff API edit produced version 3 while the Customer
  displayed version 2. Approval returned a conflict; Reload booking showed the
  latest terms and reset acknowledgement before allowing approval.
- Current-version approval showed Awaiting Payment. Separate decline and
  pre-offer withdrawal cases showed Cancelled.
- A local-only proxy on port 3004 forwarded a real approval, then replaced the
  successful response with a synthetic 503. The frontend on port 3005 offered
  only Retry same decision. Retrying recovered Awaiting Payment.
- Read-only database checks after matching API replays found exactly one
  Customer decision and one transition per approval, decline, withdrawal and
  lost-response case. Every case had zero payments and zero assignments.
- A conflicting retry returned 409. Customer detail responses excluded internal
  cost and Staff history. Direct anon/authenticated history privileges were false.
- The rebuilt Staff UI displayed the correct actor name and expandable recorded
  snapshot with the Staff-only internal cost, Customer quote and terms.

The PostgreSQL suite emitted an existing pg concurrent-query deprecation
warning. It did not fail the suite. No dependencies were upgraded.

## Remaining boundary

These are local integration results, not hosted migration or deployment proof.
Ship the migration, backend and paired frontend together. Queue claims, expiry
policy, richer close outcomes and complete submission-to-outcome history remain
open under #18. No automatic provider search, payment, assignment or final trip
confirmation is claimed.
