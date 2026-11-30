# Local development

Use the main repository checkout and a branch based on current dev. Keep DATABASE_URL, DIRECT_URL, Supabase and Geoapify settings in an ignored root .env. Auth and application data must belong to the same non-production project. PORT=3014 matches a frontend BACKEND_API_URL=http://localhost:3014 in its ignored .env.local.

Before running a newer backend against an existing database, review its migration history and back up the target. Run npm run db:status, then npm run db:migrate to apply only the migration chain belonging to the selected branch. Do not use db push or migration reset on an existing project. Startup never applies migrations automatically; it checks the customer schema and fails clearly if required fields cannot be read.

After setup, start the backend with npm run start:dev and the frontend with pnpm dev. No temporary launcher or worktree is required. Restart after changing environment files. Do not copy synthetic accounts, ignored credentials or backups into a commit or deployment artifact.

## Issue #100 verification

The configured non-production database was backed up privately before applying the nine missing merged migrations. All 18 dev migrations are now applied. The separate unmerged worker migration was not applied. Two startup-readiness unit tests, backend lint and build passed. Normal npm run start:dev from the main checkout started successfully on port 3014. Chrome verified Custom Trip and Tour Package quotation/submission, Customer-owned detail and booking history after navigation. Read-only inspection confirmed both test bookings and package notes persisted. This does not establish payment or cancellation acceptance.
