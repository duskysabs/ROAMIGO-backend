import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--apply') || args.length > 1) {
  console.error('Usage: node scripts/add-sedan-category.mjs [--apply]');
  process.exitCode = 1;
} else {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('DATABASE_URL is required. No changes were made.');
    process.exitCode = 1;
  } else if (process.env.NODE_ENV === 'production') {
    console.error('This one-time setup command cannot run in production.');
    process.exitCode = 1;
  } else {
    await addSedan(connectionString, args.includes('--apply'));
  }
}

async function addSedan(connectionString, apply) {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10000 });
  let transaction = false;
  let committing = false;
  try {
    await client.connect();
    await client.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
    transaction = true;
    await client.query('SET LOCAL statement_timeout = 10000');
    await client.query('SET LOCAL lock_timeout = 5000');
    const existing = await client.query(
      'SELECT vehicle_type_id AS id, vehicle_type::text AS category, is_active FROM public.vehicle_type WHERE vehicle_type::text = $1',
      ['SEDAN'],
    );
    let created = false;
    if (apply && existing.rowCount === 0) {
      const inserted = await client.query(
        'INSERT INTO public.vehicle_type (vehicle_type_id, vehicle_type, is_active) VALUES ($1, $2, false) ON CONFLICT (vehicle_type) DO NOTHING RETURNING vehicle_type_id',
        [randomUUID(), 'SEDAN'],
      );
      created = inserted.rowCount === 1;
    }
    const result = await client.query(
      `SELECT t.vehicle_type_id AS id, t.vehicle_type::text AS category, t.is_active,
        (SELECT count(*)::int FROM public.vehicle v WHERE v.vehicle_type_id = t.vehicle_type_id AND v.is_deleted = false) AS vehicle_count,
        (SELECT count(*)::int FROM public.pricing_configuration p WHERE p.vehicle_type_id = t.vehicle_type_id) AS pricing_count
       FROM public.vehicle_type t WHERE t.vehicle_type::text = $1`,
      ['SEDAN'],
    );
    if (apply && (result.rowCount !== 1 || (created && result.rows[0].is_active !== false))) {
      throw new Error('CATEGORY_VERIFICATION_FAILED');
    }
    if (apply) {
      committing = true;
      await client.query('COMMIT');
      transaction = false;
      committing = false;
      console.log(JSON.stringify({ status: created ? 'created' : 'already_exists', category: result.rows[0], other_records_changed: false }));
    } else {
      await client.query('ROLLBACK');
      transaction = false;
      console.log(JSON.stringify({ status: existing.rowCount ? 'already_exists' : 'plan_only', category: result.rows[0] ?? { category: 'SEDAN', is_active: false }, action: existing.rowCount ? 'Leave the existing category unchanged.' : 'Add one inactive Sedan category only. No vehicles, prices or permissions will be changed.' }));
    }
  } catch (error) {
    if (transaction) await client.query('ROLLBACK').catch(() => {});
    console.error(committing ? 'Commit outcome is uncertain. Run the command without --apply to inspect the category before retrying.' : 'Sedan setup did not complete. Any open transaction was rolled back.');
    console.error('Diagnostic:', typeof error?.code === 'string' ? error.code : 'CATEGORY_SETUP_FAILED');
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}
