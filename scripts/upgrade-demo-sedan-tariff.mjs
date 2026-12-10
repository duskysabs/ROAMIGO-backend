import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { SEDAN_BASE_RATE, sedanTariffFields, matchesSedanTariff, hasLegacySedanTariff } from './demo-sedan-rates.mjs';

const args = process.argv.slice(2);
const apply = args.length === 1 && args[0] === '--apply';
if (args.length > 1 || (args.length === 1 && !apply)) {
  console.error('Usage: node scripts/upgrade-demo-sedan-tariff.mjs [--apply]');
  process.exitCode = 1;
} else if (!process.env.DATABASE_URL || process.env.NODE_ENV === 'production' ||
    (apply && process.env.ALLOW_DEMO_SEDAN_SETUP !== 'true')) {
  console.error('DATABASE_URL is required. Writes additionally require ALLOW_DEMO_SEDAN_SETUP=true and a non-production environment.');
  process.exitCode = 1;
} else {
  await upgrade();
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function upgrade() {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  let transaction = false;
  let committing = false;
  try {
    await client.connect();
    await client.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
    transaction = true;
    await client.query('SET LOCAL statement_timeout = 10000');
    await client.query('SET LOCAL lock_timeout = 5000');
    const categories = await client.query('SELECT vehicle_type_id AS id FROM public.vehicle_type WHERE vehicle_type::text = $1' + (apply ? ' FOR UPDATE' : ''), ['SEDAN']);
    assert(categories.rowCount === 1, 'The Sedan category must already exist.');
    const categoryId = categories.rows[0].id;
    const vehicles = await client.query('SELECT plate_number, vehicle_model, passenger_capacity, is_deleted FROM public.vehicle WHERE vehicle_type_id = $1', [categoryId]);
    assert(vehicles.rowCount === 1 && vehicles.rows[0].plate_number === 'DEMO-SEDAN-001' &&
      vehicles.rows[0].vehicle_model === 'Toyota Vios 1.3 E CVT (DEMO)' &&
      vehicles.rows[0].passenger_capacity === 4 && !vehicles.rows[0].is_deleted,
    'Only the previously approved demo Sedan can be upgraded.');
    const prices = await client.query(
      `SELECT p.*, u.role::text AS owner_role, u.account_status::text AS owner_status,
        p.minimum_fare, p.included_distance_km, p.included_minutes, p.rate_per_km, p.rate_per_hour, p.package_vehicle_surcharge
       FROM public.pricing_configuration p JOIN public.user_profile u ON u.user_id = p.updated_by_admin_id
       WHERE p.vehicle_type_id = $1` + (apply ? ' FOR UPDATE OF p' : ''), [categoryId],
    );
    const active = prices.rows.filter(row => row.is_active);
    assert(active.length === 1 && prices.rowCount <= 2, 'Existing Sedan pricing requires manual review.');
    const previous = active[0];
    assert(previous.owner_role === 'ADMIN' && previous.owner_status === 'ACTIVE', 'The current pricing owner must remain an active Admin.');
    assert(prices.rows.every(row => String(row.base_rate) === SEDAN_BASE_RATE &&
      Number(row.min_adjustment_pct) === 0 && Number(row.max_adjustment_pct) === 0 &&
      row.effective_until === null && row.updated_by_admin_id === previous.updated_by_admin_id &&
      (matchesSedanTariff(row) || (hasLegacySedanTariff(row) && row.effective_from.toISOString() === '2026-12-09T16:00:00.000Z'))),
    'An existing Sedan rate was changed. Nothing will be overwritten.');
    const complete = matchesSedanTariff(previous);
    if (apply && !complete) {
      const retired = await client.query('UPDATE public.pricing_configuration SET is_active = false, updated_at = now() WHERE pricing_config_id = $1 AND is_active = true', [previous.pricing_config_id]);
      assert(retired.rowCount === 1, 'Active pricing changed during the upgrade.');
      const inserted = await client.query(
        `INSERT INTO public.pricing_configuration (pricing_config_id, vehicle_type_id, base_rate,
          minimum_fare, included_distance_km, included_minutes, rate_per_km, rate_per_hour, package_vehicle_surcharge,
          min_adjustment_pct, max_adjustment_pct, is_active, updated_by_admin_id, effective_from, effective_until, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, 0, true, $10, now(), NULL, now()) RETURNING *`,
        [randomUUID(), categoryId, SEDAN_BASE_RATE, ...sedanTariffFields.map(([, value]) => value), previous.updated_by_admin_id],
      );
      const replacement = inserted.rows[0];
      assert(matchesSedanTariff(replacement), 'Replacement tariff verification failed.');
    }
    const check = await client.query('SELECT * FROM public.pricing_configuration WHERE vehicle_type_id = $1 AND is_active = true AND effective_from <= now() AND (effective_until IS NULL OR effective_until > now())', [categoryId]);
    assert(check.rowCount === 1 && (!apply || matchesSedanTariff(check.rows[0])), 'A single effective Sedan tariff could not be verified.');
    const outcome = {
      status: complete ? 'already_current' : apply ? 'upgraded' : 'plan_only',
      category: 'SEDAN', base_rate: SEDAN_BASE_RATE,
      ...Object.fromEntries(sedanTariffFields),
      legacy_price_preserved: prices.rows.some(hasLegacySedanTariff),
      action: complete ? 'Keep the current tariff unchanged.' : 'Replace only the approved demo Sedan flat price with a complete tariff; retain the old row and accepted quotes.',
    };
    if (apply) {
      committing = true;
      await client.query('COMMIT');
      transaction = false;
      committing = false;
    } else {
      await client.query('ROLLBACK');
      transaction = false;
    }
    console.log(JSON.stringify(outcome));
  } catch (error) {
    if (transaction) await client.query('ROLLBACK').catch(() => {});
    console.error(committing ? 'Commit outcome is uncertain. Inspect with the read-only command before retrying.' : 'Tariff upgrade did not complete. Any open transaction was rolled back.');
    console.error(error?.code === '42703' ? 'Apply the upstream Custom Trip rate-card migration first.' : error?.code ? 'Database diagnostic: ' + error.code : error?.message || 'SEDAN_TARIFF_UPGRADE_FAILED');
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}
