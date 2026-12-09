# Partner catalog API

This API provides read-only `catalog:read` access with one independent key per integration. It is separate from Admin and Customer authentication. Partner keys never authorize existing booking, payment or Admin routes.

Apply `202612100002_partner_api_keys` with `npm run db:migrate` before deploying this release. No keys are seeded. Admin creates keys through `/admin/integrations` in the frontend. Secrets are displayed once, stored only as SHA-256 digests and omitted from key listings and audit snapshots. Rotation means create a replacement, update the partner server, then revoke the old key. Revocation blocks subsequent authorization; requests already accepted can finish.

## Requests

Send the key in the `X-API-Key` header over HTTPS, never in URLs or browser code.

| Method and path | Response |
| --- | --- |
| GET /partner/v1/tour-packages?page=1 | Published package summaries, 20 per page, `hasMore` |
| GET /partner/v1/tour-packages/{id} | Published package and ordered itinerary names, activities and stop durations |
| GET /partner/v1/vehicle-types | Active category IDs and names |
| GET /partner/v1/booking-policy | Advance notice, Philippine timezone, server date and earliest departure |

No prices are published while demo pricing is in use. Customer identities, private addresses, vehicle plates, Driver assignments, live locations, provider payloads and internal audit fields are excluded through explicit projections. Package descriptions and activities must contain only publication-approved catalog content.

Missing, invalid, expired or revoked keys return 401. Each key receives 60 accepted requests per fixed one-minute window, enforced atomically in PostgreSQL across instances; exhaustion returns 429. Quota is shared across catalog endpoints. Bad parameters return 400 and missing/unpublished packages return 404. Database failures fail closed. Configure edge-level limits separately for unauthenticated floods. Responses use no-store.

## Administration

Authenticated active non-driver Admins can list the latest 100 keys, create a key with a partner name and expiry within 365 days, and revoke by UUID. Permissions are fixed to `catalog:read`; no broader scope can be requested. Usage tracks accepted requests and last-used time, not individual request bodies. Creation and revocation are audited in the same transaction. The table has RLS enabled and no anon/authenticated database grants.

## Verification

Not run: unit tests, PostgreSQL integration checks, lint, build, migration and live browser checks. Before deployment, verify migration on an isolated database, expiration/revocation and concurrent quota enforcement, one-time secret display, Admin authorization, and the catalog projections. Do not use real customer records in examples.

## User-run checks and delivery

These commands have not been run for this change. From the backend checkout:

```bash
npm test -- --exclude 'work/**' test/unit/partner-api.spec.ts
npm run lint
npm run build
npm run postman:coverage
```

The focused tests cover key rejection, digest lookup, quota errors, guarded access and catalog projections. Lint/build check the backend and regenerate its Prisma client. Postman coverage checks the route inventory. In the existing local disposable PostgreSQL test environment, apply the full migration chain and run `npm run test:postgres -- test/integration/partner-api.postgres.test.ts` to check concurrent quotas and key expiry/revocation. Never point database tests at the hosted application database.

From the frontend checkout:

```bash
node --test tests/partner-integrations.test.mjs
npm run lint
npm run build
```

These verify proxy authorization/origin checks, key response caching and scope restrictions, followed by frontend lint and production compilation. Browser verification must separately check creation, saving the secret, refreshing metadata and revocation.

After reviewing and verifying, commit the scoped backend files:

```bash
git add src/partner src/app.module.ts src/openapi/api-documentation.ts prisma/schema.prisma prisma/migrations/202612100002_partner_api_keys test/unit/partner-api.spec.ts test/integration/partner-api.postgres.test.ts documentation/api/partner-api.md documentation/postman/ROAMIGO-partner-api.postman_collection.json
git commit -m "feat(partner): add scoped catalog API keys"
```

Commit the scoped frontend files separately:

```bash
git add app/admin/integrations app/api/admin/integrations components/admin/IntegrationsWorkspace.tsx lib/operations/navigation.ts docs/ADMIN_INTEGRATIONS.md docs/FRONTEND_DESIGN.md tests/partner-integrations.test.mjs
git commit -m "feat(admin): manage partner integration keys"
```

No push, pull request, merge, deployment, migration execution or real key creation is included in implementation. Backend branch: feat/partner-catalog-api. Frontend branch: feat/partner-integrations.
