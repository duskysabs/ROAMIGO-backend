# Deployment preparation

Current status: not deployed or accepted by this checklist. Follow the ordered
[release gates](release-readiness.md). This is a preparation procedure, not a
claim that hosting settings or production recovery have been verified.

## Restricted sandbox candidate

- Use reviewed backend `dev` and frontend `development` commit IDs. Build the
  frontend as a Next.js server because its authenticated proxies need server
  cookies and protected backend configuration; static export is insufficient.
- Supply database, identity, Geoapify and server-only backend endpoint settings
  through protected host configuration. Never commit credentials or copy test
  account files into the deployment artifact.
- Rehearse the complete Prisma migration chain on a disposable database and
  inspect existing target migration history before applying anything there.
  A successful fresh install does not prove an existing hosted upgrade is safe.
- Confirm the host runs the built server with its assigned PORT and correct
  working directory. Verify a suitable health/readiness endpoint before release.
- Configure approved identity redirect URLs, HTTPS frontend domain and session
  cookie behavior. Verify Customer, Staff, Admin and Driver access on the hosted
  domains, including refresh, logout and record isolation.
- Keep `PAYMONGO_TEST_UI_ENABLED=false` until the test backend is ready. Configure
  its test key, endpoint-specific signing secret and frontend return URLs
  privately. Register the permanent HTTPS test-webhook route and verify genuine
  signed delivery before enabling the sandbox UI. Never enable live credentials.
- Decide how allocation recovery and Driver-response expiry workers run and are
  monitored. A scheduled process must not be assumed merely because a script
  exists. Add payment-deadline scheduling only after its policy and command exist.

## Recovery and acceptance

- Record backup retention, restore access and a successful restore rehearsal.
- Document rollback for application versions and forward-only migration
  recovery. Do not assume reverting application code reverses a database change.
- Capture safe request/error logs and failed-worker visibility without tokens,
  secrets, raw payment data or unnecessary personal information.
- Remove synthetic fixtures from operational data. Confirm which screens are
  connected and clearly label any explicitly accepted sandbox-only previews.
- Run hosted Customer/operator booking, review consent, manual/sandbox payment,
  Driver execution and recovery journeys appropriate to the release scope.
- Record the exact deployed versions, checks, known gaps and acceptance owner.
  Full operational and capstone acceptance require the remaining release gates.

## Normal local startup

See [local development](local-development.md) for root environment setup, explicit migration commands and startup compatibility checks.
