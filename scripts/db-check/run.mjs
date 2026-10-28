// Apply the Supabase shim, every file in supabase/migrations in name order and supabase/seed.sql
// (twice, since the seed says it is safe to run more than once) to a fresh PGlite database, each
// file as its own exec. Prints ok or FAIL per file with the exact error and its line and column.
//
//   node run.mjs            stop at the first failure
//   node run.mjs --all      attempt every file
//
// Exit code 0 when everything applies.

import { buildDatabase } from './lib.mjs';

const all = process.argv.includes('--all');
const { db, failures } = await buildDatabase({ stopOnError: !all, seedTwice: true });

if (failures.length === 0) {
  const counts = await db.query(`
    select
      (select count(*) from pg_tables where schemaname = 'public')::int as tables,
      (select count(*) from pg_policies where schemaname in ('public', 'storage'))::int as policies,
      (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public')::int as functions,
      (select count(*) from public.organizations)::int as organizations,
      (select count(*) from public.memberships)::int as memberships,
      (select count(*) from public.settings)::int as settings,
      (select count(*) from public.policy_positions)::int as positions,
      (select count(*) from storage.buckets)::int as buckets
  `);
  console.log('\nApplied cleanly:', counts.rows[0]);
} else {
  console.log(`\n${failures.length} file(s) failed.`);
}
await db.close();
process.exit(failures.length === 0 ? 0 : 1);
