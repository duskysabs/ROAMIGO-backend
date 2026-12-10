# Sedan category maintenance

`add-sedan-category.mjs` is a one-time, category-only maintenance command. It uses the configured `DATABASE_URL` and requires existing database write privileges, not an application login. It is not an HTTP endpoint and does not change application authorization.

Run only with explicit database-owner authorization. The command refuses `NODE_ENV=production` and defaults to a read-only preview. Applying it inserts one inactive `SEDAN` category if it is missing. An existing category is left unchanged, including its active status. No vehicle, pricing, account, role or application audit records are inserted or edited. It does not impersonate an Admin account.

From the backend repository:

```bash
node scripts/add-sedan-category.mjs
node scripts/add-sedan-category.mjs --apply
node scripts/add-sedan-category.mjs
```

The first command previews the change. The second applies the explicitly approved category addition in a transaction. The third confirms its saved state. Re-running does not create duplicate categories.

This does not make Sedan customer-bookable. Add actual fleet records and approved pricing through the existing application workflow, then activate the category. Do not insert placeholder vehicles, invented capacities or arbitrary rates to enable customer selection.

If a commit reports an uncertain outcome, use the read-only command to inspect the saved state before retrying. Tests, lint, type checks and builds have not been run for this maintenance command.

## Approved demo fleet setup

`setup-demo-sedan.mjs` is a separate, explicitly opt-in setup for the presentation environment. The category-only command above still does not create vehicles or pricing.

The demo setup adds a Toyota Vios 1.3 E CVT labelled `(DEMO)`, with plate `DEMO-SEDAN-001`, four passenger seats and a PHP 1,500 base charge. It pairs one explicitly selected, previously unused Driver whose licence identifier contains `DEMO` or `SYNTHETIC`, marks that Driver and the vehicle available, and activates Sedan. It requires an active existing profile, valid licence, and no active Driver holds or assignments. It does not create Auth users, change roles, move a Driver from another vehicle, or alter other categories' prices.

The mandatory pricing owner is reused from the single active Admin owner of the existing SUV, Van and Minibus configurations. This is privileged maintenance, not an authenticated Admin action. It does not fabricate an application audit event or impersonate a signed-in account.

### Pricing rationale and limits

The PHP 1,500 value is a sample base charge chosen below the existing demo SUV PHP 1,800, Van PHP 2,500 and Minibus PHP 5,000 charges. Those existing rates were not changed. It is not a published full-day commercial tariff. The complete Sedan tariff is:

| Setting | Demo value |
| --- | --- |
| Base price / minimum fare | PHP 1,500 |
| Included distance | 40 km |
| Included reserved time | 240 minutes (4 hours) |
| Excess distance | PHP 15/km |
| Excess reserved time | PHP 150/hour, prorated by the minute |
| Tour Package vehicle surcharge | PHP 600 |

For context, [Cebu Tours](https://www.cebutours.ph/package/car-rental-with-driver/) and [Cebu Van for Rental](https://www.cebuvanforrental.com/CityCarRentalWithdriver.html) publish approximately PHP 3,500 for an eight-hour city Sedan rental with fuel and Driver. [Cebu Tours' rental service listing](https://www.cebutours.ph/car-rental-services/) also lists short private transfers from PHP 1,500. These are comparison points, not ROAMIGO service promises or reproduced operator terms. Rates and inclusions were checked on December 10, 2026.

The earlier local backend checkout uses the fixed-price `AdminPricingQuoteGateway`. The latest `origin/dev` introduces `custom-trip-tariff-v1` and rejects Custom Trip configurations with missing tariff fields. The setup script now writes every required field and the separate package surcharge. The rate-card migration must exist before running it. Distance and reserved-time charging becomes active when the latest backend source is integrated and restarted; changing these database fields does not update an older running application by itself. Adjustment bounds remain zero. This setup does not change the quote engine or accepted quote amounts.

The upstream tariff adds charges beyond both the included distance and reserved time, then enforces the minimum fare. It rejects trips longer than 24 hours and schedules shorter than the verified drive plus declared stops. Long and provincial routes still need business-approved rates before production use.

### Running the demo setup

Read-only preview and subsequent inspection:

```bash
cd ~/Desktop/Projects/"ROAMIGO Development"/ROAMIGO-backend
node scripts/setup-demo-sedan.mjs
```

Applying additionally requires `ALLOW_DEMO_SEDAN_SETUP=true`, `--apply` and `--driver-id=UUID` using the Driver ID returned by the preview. `NODE_ENV=production` is refused. Existing matching demo data is not duplicated or reset. Unexpected Sedan vehicles, prices, ownership, pairing, or active assignments cause an abort rather than an overwrite. All writes run in one transaction. No credentials are printed. Existing legacy flat pricing is reported as requiring the separate upgrade below, not accepted as a complete tariff.

### Observed verification

On December 10, 2026, the approved setup was applied and read back from the database. Sedan was active, the vehicle and paired synthetic Driver were available, passenger capacity was four and the base charge was PHP 1,500. A browser check of `/plan-a-trip` confirmed the Sedan option was visible and selectable. No quote, booking or payment was submitted. Tests, lint, type checks and builds were not run.

## Upgrading the original flat-price Sedan

`upgrade-demo-sedan-tariff.mjs` only accepts the previously approved `DEMO-SEDAN-001` vehicle and its unchanged PHP 1,500 pricing. It requires the new rate-card columns. The default is a read-only preview. With `--apply` and `ALLOW_DEMO_SEDAN_SETUP=true`, it deactivates the matching legacy row and creates a complete replacement in one transaction, retaining the original row, pricing owner and accepted quote values. It does not edit vehicle readiness, Driver pairing, other categories or account permissions. A second run reports `already_current` without creating another row. Partial, operator-modified or ambiguous configurations are refused.

The upgrade was applied and read back on December 10, 2026. Exactly one effective active Sedan price had all six tariff fields filled, and the original flat-price row remained in history. No migrations, Git merges, tests, lint, type checks or builds were run as part of this repair.

The isolated `integration/vehicle-options-sync` backend checkout is based on `origin/dev` at `73a7162`, including its complete tariff engine and partner catalog changes. Only the guarded Sedan maintenance scripts and focused regression file are added to that baseline. The original development folder remains unchanged by this integration. Dependencies and ignored environment files were not copied during integration. User-run verification on December 10, 2026 passed: frozen-lockfile pnpm installation, the build including Prisma client generation and TypeScript, three Sedan rate tests, 16 tariff and pricing gateway tests, and lint with zero warnings and errors. The full test suites and PostgreSQL integration checks are not run for this integration. Do not rerun approved demo writes merely to verify it.

Read-only inspection and focused user-run regression checks:

```bash
cd ~/Desktop/Projects/"ROAMIGO Development"/ROAMIGO-backend
node scripts/upgrade-demo-sedan-tariff.mjs
node --test test/unit/demo-sedan-rates.test.mjs
```

The first command inspects saved pricing without writes. The second checks complete, legacy, partial and operator-modified tariff recognition; all three tests passed in the user-provided verification output.
