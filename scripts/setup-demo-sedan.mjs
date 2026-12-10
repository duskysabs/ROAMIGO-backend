import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { SEDAN_BASE_RATE, sedanTariffFields, matchesSedanTariff, hasLegacySedanTariff } from './demo-sedan-rates.mjs';

const DEMO = {
  plate: 'DEMO-SEDAN-001',
  model: 'Toyota Vios 1.3 E CVT (DEMO)',
  capacity: 4,
  baseRate: SEDAN_BASE_RATE,
  effectiveFrom: '2026-12-09T16:00:00.000Z',
  fuelEfficiency: '12.00',
  year: 2024,
};
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const driverArgument = args.find(arg => arg.startsWith('--driver-id='));
const driverId = driverArgument?.slice('--driver-id='.length);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

if (args.some(arg => arg !== '--apply' && arg !== driverArgument) ||
    args.filter(arg => arg === '--apply').length > 1 ||
    args.filter(arg => arg.startsWith('--driver-id=')).length > 1 ||
    (driverArgument !== undefined && !uuid.test(driverId ?? '')) || (apply && !driverId)) {
  console.error('Usage: node scripts/setup-demo-sedan.mjs [--driver-id=UUID] [--apply]');
  process.exitCode = 1;
} else if (!process.env.DATABASE_URL || process.env.NODE_ENV === 'production' ||
    (apply && process.env.ALLOW_DEMO_SEDAN_SETUP !== 'true')) {
  console.error('DATABASE_URL is required. Writes additionally require ALLOW_DEMO_SEDAN_SETUP=true and a non-production environment.');
  process.exitCode = 1;
} else {
  await setup();
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function setup() {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  let transaction = false;
  let committing = false;
  try {
    await client.connect();
    await client.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
    transaction = true;
    await client.query('SET LOCAL statement_timeout = 10000');
    await client.query('SET LOCAL lock_timeout = 5000');
    if (apply) await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['demo-sedan-setup-v1']);
    const categories = await client.query(
      'SELECT vehicle_type_id AS id, is_active FROM public.vehicle_type WHERE vehicle_type::text = $1' + (apply ? ' FOR UPDATE' : ''),
      ['SEDAN'],
    );
    assert(categories.rowCount === 1, 'Create the Sedan category first.');
    const category = categories.rows[0];
    await client.query('SELECT minimum_fare, included_distance_km, included_minutes, rate_per_km, rate_per_hour, package_vehicle_surcharge FROM public.pricing_configuration LIMIT 0');
    const vehicles = await client.query('SELECT * FROM public.vehicle WHERE vehicle_type_id = $1', [category.id]);
    const prices = await client.query('SELECT * FROM public.pricing_configuration WHERE vehicle_type_id = $1', [category.id]);
    assert(vehicles.rowCount <= 1 && prices.rowCount <= 2 && prices.rows.filter(row => row.is_active).length <= 1, 'Existing Sedan records need manual review. Nothing will be overwritten.');
    const vehicle = vehicles.rows[0];
    const price = prices.rows.find(row => row.is_active);
    if (vehicle) assert(vehicle.plate_number === DEMO.plate && vehicle.vehicle_model === DEMO.model &&
      vehicle.passenger_capacity === DEMO.capacity && !vehicle.is_deleted, 'The existing Sedan vehicle does not match this demo setup.');
    assert(prices.rows.every(row => vehicle && String(row.base_rate) === DEMO.baseRate &&
      Number(row.min_adjustment_pct) === 0 && Number(row.max_adjustment_pct) === 0 && row.effective_until === null &&
      (matchesSedanTariff(row) || (hasLegacySedanTariff(row) && row.effective_from.toISOString() === DEMO.effectiveFrom))),
    'The existing Sedan pricing does not match this demo setup.');
    const needsTariffUpgrade = price && !matchesSedanTariff(price);
    assert(!apply || !needsTariffUpgrade, 'Use upgrade-demo-sedan-tariff.mjs for the existing flat-price configuration.');
    assert(Boolean(vehicle) === Boolean(price), 'Incomplete existing demo records need manual review.');

    const owners = await client.query(
      `SELECT DISTINCT p.updated_by_admin_id AS id FROM public.pricing_configuration p
       JOIN public.vehicle_type t ON t.vehicle_type_id = p.vehicle_type_id
       JOIN public.user_profile u ON u.user_id = p.updated_by_admin_id
       WHERE t.vehicle_type::text = ANY($1) AND p.is_active = true
         AND p.effective_from <= now() AND (p.effective_until IS NULL OR p.effective_until > now())
         AND u.role::text = $2 AND u.account_status::text = $3`,
      [['SUV', 'VAN', 'MINIBUS'], 'ADMIN', 'ACTIVE'],
    );
    assert(owners.rowCount === 1, 'The existing demo pricing must have one active Admin owner.');
    assert(prices.rows.every(row => row.updated_by_admin_id === owners.rows[0].id), 'Existing pricing ownership has changed.');

    const drivers = await client.query(
      `SELECT d.driver_id AS id, d.driver_status::text AS status, d.license_expiry,
         p.role::text AS role, p.account_status::text AS account_status,
         s.employment_status::text AS employment_status
       FROM public.driver d JOIN public.staff s ON s.staff_id = d.staff_id
       JOIN public.user_profile p ON p.user_id = s.user_id
       WHERE (d.license_number ILIKE $1 OR d.license_number ILIKE $2)
         AND ($3::uuid IS NULL OR d.driver_id = $3::uuid)
         AND NOT EXISTS (SELECT 1 FROM public.vehicle v WHERE v.assigned_driver_id = d.driver_id AND v.plate_number <> $4)` +
         (apply ? ' FOR UPDATE OF d' : ''),
      ['%DEMO%', '%SYNTHETIC%', driverId ?? vehicle?.assigned_driver_id ?? null, DEMO.plate],
    );
    assert(drivers.rowCount === 1, 'Choose exactly one unused, clearly marked demo Driver using --driver-id=UUID.');
    const driver = drivers.rows[0];
    assert(['STAFF', 'DRIVER'].includes(driver.role) && driver.account_status === 'ACTIVE' &&
      driver.employment_status === 'ACTIVE', 'The demo Driver profile must already be active.');
    assert(new Date(driver.license_expiry).getTime() > Date.now(), 'The demo Driver licence is expired.');
    if (vehicle) {
      assert(vehicle.assigned_driver_id === driver.id && category.is_active, 'The existing demo pairing or category has changed.');
    } else {
      assert(['AVAILABLE', 'UNAVAILABLE'].includes(driver.status), 'The demo Driver readiness needs manual review.');
      const conflicts = await client.query(
        `SELECT
          (SELECT count(*)::int FROM public.resource_hold WHERE driver_id = $1 AND released_at IS NULL) AS holds,
          (SELECT count(*)::int FROM public.booking_assignment WHERE driver_id = $1 AND assignment_status::text = ANY($2)) AS assignments`,
        [driver.id, ['RESERVED', 'ASSIGNED', 'ACKNOWLEDGED']],
      );
      assert(conflicts.rows[0].holds === 0 && conflicts.rows[0].assignments === 0, 'The demo Driver has an active hold or assignment.');
    }

    let created = false;
    if (apply && !vehicle) {
      await client.query(
        `INSERT INTO public.vehicle (vehicle_id, assigned_driver_id, vehicle_type_id, plate_number, fuel_type,
          fuel_efficiency, vehicle_model, passenger_capacity, year_model, color, vehicle_status, created_at, updated_at, is_deleted)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now(), now(), false)`,
        [randomUUID(), driver.id, category.id, DEMO.plate, 'GASOLINE', DEMO.fuelEfficiency, DEMO.model, DEMO.capacity, DEMO.year, 'White (DEMO)', 'AVAILABLE'],
      );
      await client.query(
        `INSERT INTO public.pricing_configuration (pricing_config_id, vehicle_type_id, base_rate,
          minimum_fare, included_distance_km, included_minutes, rate_per_km, rate_per_hour, package_vehicle_surcharge,
          min_adjustment_pct, max_adjustment_pct, is_active, updated_by_admin_id, effective_from, effective_until, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, 0, true, $10, $11, NULL, now())`,
        [randomUUID(), category.id, DEMO.baseRate, ...sedanTariffFields.map(([, value]) => value), owners.rows[0].id, DEMO.effectiveFrom],
      );
      await client.query('UPDATE public.driver SET driver_status = $1 WHERE driver_id = $2', ['AVAILABLE', driver.id]);
      await client.query('UPDATE public.vehicle_type SET is_active = true WHERE vehicle_type_id = $1', [category.id]);
      created = true;
    }
    if (apply) {
      const verified = await client.query(
        `SELECT t.is_active, v.passenger_capacity, v.vehicle_status::text AS vehicle_status,
          d.driver_status::text AS driver_status, p.base_rate,
          p.minimum_fare, p.included_distance_km, p.included_minutes, p.rate_per_km, p.rate_per_hour, p.package_vehicle_surcharge
         FROM public.vehicle_type t JOIN public.vehicle v ON v.vehicle_type_id = t.vehicle_type_id
         JOIN public.driver d ON d.driver_id = v.assigned_driver_id
         JOIN public.pricing_configuration p ON p.vehicle_type_id = t.vehicle_type_id
         WHERE t.vehicle_type_id = $1 AND v.plate_number = $2 AND p.is_active = true`,
        [category.id, DEMO.plate],
      );
      assert(verified.rowCount === 1 && verified.rows[0].is_active &&
        verified.rows[0].passenger_capacity === DEMO.capacity && String(verified.rows[0].base_rate) === DEMO.baseRate && matchesSedanTariff(verified.rows[0]),
      'Demo Sedan verification failed.');
      committing = true;
      await client.query('COMMIT');
      transaction = false;
      committing = false;
      console.log(JSON.stringify({ status: created ? 'created' : 'already_exists', category: 'SEDAN', ...verified.rows[0], demo: true }));
    } else {
      await client.query('ROLLBACK');
      transaction = false;
      console.log(JSON.stringify({ status: needsTariffUpgrade ? 'tariff_upgrade_required' : vehicle ? 'already_exists' : 'plan_only', category: 'SEDAN', ...DEMO,
        ...Object.fromEntries(sedanTariffFields), driverId: driver.id,
        action: needsTariffUpgrade ? 'Run upgrade-demo-sedan-tariff.mjs to preview a history-preserving tariff replacement.' : vehicle ? 'Keep existing demo records unchanged.' : 'Add one demo Sedan with a complete tariff, pair the unused demo Driver, mark it available and activate Sedan. Other vehicles, categories, prices and account permissions stay unchanged.' }));
    }
  } catch (error) {
    if (transaction) await client.query('ROLLBACK').catch(() => {});
    console.error(committing ? 'Commit outcome is uncertain. Inspect with the read-only command before retrying.' : 'Setup did not complete. Any open transaction was rolled back.');
    console.error(error?.code === '42703' ? 'Apply the upstream Custom Trip rate-card migration first.' : error?.code ? 'Database diagnostic: ' + error.code : error?.message || 'DEMO_SEDAN_SETUP_FAILED');
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}
