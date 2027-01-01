# Private record photo storage delivery record

## Review scope

This document records private photo storage configuration already pushed to `dev` on January 1, 2027, before a feature-branch pull request was opened. The accompanying PR changes documentation only. It provides retrospective documentation review and does not represent prior code approval or reapply the configuration.

## Shipped commits

| Commit | Change |
| --- | --- |
| [1caf3ea](https://github.com/duskysabs/ROAMIGO-backend/commit/1caf3ea) | Configure the private record photo bucket and storage access policy |
| [bc956ef](https://github.com/duskysabs/ROAMIGO-backend/commit/bc956ef) | Integrate the storage configuration with upstream dev changes |

The storage feature change is [supabase/record-photo-storage.sql](../../supabase/record-photo-storage.sql). The integration merge also contains independent upstream work; this record does not attribute those changes to the storage feature.

## Implemented storage behavior

- Bucket: `record-photos`, private, WebP only, maximum object size 5 MB.
- Object paths: `staff/<staff UUID>.webp` and `vehicles/<vehicle UUID>.webp`.
- Staff and linked Driver profiles share the same portrait object.
- Storage RLS permits an authenticated account only when its database profile is ADMIN and ACTIVE, its Staff employment is ACTIVE, and the object path identifies an existing Staff or Vehicle record.
- The security-definer policy helper uses an empty search path, fully qualified tables and restricted execution privileges. Authorization does not trust user-editable JWT metadata.
- The frontend validates, normalizes and proxies photos with the signed-in administrator's session. No public photo URLs or service-role key are required.

## Deployment status and dependencies

The SQL was applied to the configured Supabase project during implementation. This documentation PR does not execute SQL or change the live bucket.

The setup file is separate from Prisma's application-schema migrations. For another environment, review and apply it to the intended Supabase project through the normal database change process.

The frontend deployment requires server-only `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Keep credentials and environment files out of Git. The relevant frontend delivery is [2100471](https://github.com/duskysabs/ROAMIGO-frontend/commit/2100471).

## Recorded verification

The following checks passed on the merged backend represented by `bc956ef`, before this documentation PR:

- `npm test`: 635 unit tests passed.
- `npm run test:e2e`: 163 HTTP tests passed.
- `node --test test/unit/demo-sedan-rates.test.mjs`: 3 standalone tariff tests passed.
- `npm run lint`: passed.
- `npm run build`: passed.

Read-only Supabase inspection confirmed the private bucket, MIME/size restrictions and an access-policy check that allowed an active Admin and denied active regular Staff.

Before the upstream merge, the frontend's live Supabase upload, download, replacement and removal flow passed using generated solid-color image data on an existing synthetic Staff record. The fixture was restored to its original empty-photo state. That live flow was not rerun after the upstream merge.

The destructive PostgreSQL integration suites were not run because no isolated test database was configured. These are recorded local results, not a claim about CI status. No suites or builds were rerun for this documentation-only PR.

## Review checklist

- Verify the shipped commit and SQL references.
- Confirm the stated access restrictions and deployment process.
- Check that recorded verification distinguishes performed checks from skipped checks.
- Use a separate feature PR for any implementation follow-up.

Future changes must start on a feature branch and be reviewed through a PR into the appropriate integration branch. Direct pushes to shared branches are outside the normal workflow.
