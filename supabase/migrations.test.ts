// Static checks on the SQL. No database runs on the build machine, so these read the files as
// text and assert the rules CLAUDE.md and SPEC.md put on the schema.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SUPABASE_DIR = __dirname;
const MIGRATIONS_DIR = join(SUPABASE_DIR, 'migrations');
const TYPES_PATH = join(SUPABASE_DIR, '..', 'src', 'lib', 'supabase', 'database.types.ts');

// Built from the code point so this file never contains the character it forbids.
const EM_DASH = String.fromCharCode(0x2014);

const migrationFiles = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort();

const migrations = migrationFiles.map((name) => ({
  name,
  sql: readFileSync(join(MIGRATIONS_DIR, name), 'utf8'),
}));

const allSql = migrations.map((m) => m.sql).join('\n');
const seedSql = readFileSync(join(SUPABASE_DIR, 'seed.sql'), 'utf8');
const readme = readFileSync(join(SUPABASE_DIR, 'README.md'), 'utf8');
const typesSource = readFileSync(TYPES_PATH, 'utf8');

/** Names of every table created in the public schema, in creation order. */
function publicTables(sql: string): string[] {
  return [...sql.matchAll(/create table (?:if not exists )?public\.(\w+)\s*\(/g)].map((m) => m[1]);
}

/** The body of one create table statement, from the opening parenthesis to the closing one. */
function tableBody(sql: string, table: string): string {
  const start = sql.indexOf(`create table public.${table} (`);
  expect(start, `create table public.${table}`).toBeGreaterThanOrEqual(0);
  const end = sql.indexOf('\n);', start);
  expect(end, `end of create table public.${table}`).toBeGreaterThan(start);
  return sql.slice(start, end);
}

/** Names of every function created in a file, trigger functions included. */
function functionNames(sql: string): string[] {
  return [...sql.matchAll(/create (?:or replace )?function public\.(\w+)\s*\(/g)].map((m) => m[1]);
}

/** Functions that return trigger. supabase gen types leaves these out, so the types file may too. */
function triggerFunctionNames(sql: string): string[] {
  return [
    ...sql.matchAll(/create (?:or replace )?function public\.(\w+)\s*\([^)]*\)\s*returns trigger/g),
  ].map((m) => m[1]);
}

/**
 * Tables whose only job is to join two others. None today: sign_ons keeps created_at and
 * updated_at like every other table, so this list is empty on purpose and exists to make the
 * exception explicit if one is ever added.
 */
const PURE_JOIN_TABLES = new Set<string>([]);

describe('migration files', () => {
  it('are the seven expected files in order', () => {
    expect(migrationFiles).toEqual([
      '20261027000100_extensions.sql',
      '20261027000200_tables.sql',
      '20261027000300_rls.sql',
      '20261027000400_functions.sql',
      '20261027000500_storage.sql',
      '20261027000600_revenue_source.sql',
      '20261027000700_verified_at.sql',
    ]);
  });

  it('add organizations.verified_at and one open claim per person per organization (SPEC 5.5, 5.10)', () => {
    const verifiedAt = migrations[6].sql;
    expect(verifiedAt).toMatch(
      /alter table public\.organizations\s+add column verified_at timestamptz;/,
    );
    expect(verifiedAt).toMatch(/comment on column public\.organizations\.verified_at is/);
    // The backfill reads approved claims only and never invents a date for any other row.
    expect(verifiedAt).toMatch(/set verified_at = c\.reviewed_at/);
    expect(verifiedAt).toMatch(/where status = 'approved' and reviewed_at is not null/);
    expect(verifiedAt).not.toMatch(/verified_at = now\(\)/);
    expect(verifiedAt).toMatch(
      /create unique index org_claims_open_per_person_key on public\.org_claims\s+using btree \(org_id, user_id\) where status in \('pending', 'approved'\);/,
    );
    // The guard keeps letting the service role through, and members still cannot set the date.
    const rls = migrations[2].sql;
    expect(rls).toMatch(/if auth\.uid\(\) is null or public\.is_admin\(\) then\s+return new;/);
    const editable = rls.match(/editable text\[\] := array\[([\s\S]*?)\];/);
    expect(editable?.[1]).not.toContain("'verified_at'");
    expect(editable?.[1]).not.toContain("'verified'");
    const orgTypes = typesSource.slice(
      typesSource.indexOf('organizations: {'),
      typesSource.indexOf('policy_positions: {'),
    );
    // Row and Update; Insert leaves it out until the IRS seed row sets every insertable column.
    expect(orgTypes.match(/\n          verified_at[?]?: string \| null;/g)).toHaveLength(2);
    const bySlug = typesSource.slice(
      typesSource.indexOf('organization_by_slug: {'),
      typesSource.indexOf('SetofOptions', typesSource.indexOf('organization_by_slug: {')),
    );
    expect(bySlug).toMatch(/\n          verified_at[?]?: string \| null;/);
  });

  it('add the revenue source columns for the ProPublica enrichment (SPEC 7.1)', () => {
    const revenueSource = migrations[5].sql;
    expect(revenueSource).toMatch(
      /alter table public\.organizations\s+add column revenue_source text not null default 'irs_bmf',\s+add column revenue_tax_period text,\s+add column propublica_url text,\s+add column propublica_checked_at timestamptz;/,
    );
    expect(revenueSource).toMatch(
      /constraint organizations_revenue_source_check check \(revenue_source in \('irs_bmf', 'propublica'\)\)/,
    );
    expect(revenueSource).toMatch(
      /revenue_tax_period is null or revenue_tax_period ~ '\^\[0-9\]\{6\}\$'/,
    );
    // The comment says what the BMF TAX_PERIOD is and when the import leaves the period null.
    expect(revenueSource).toMatch(/the latest return filed, of any kind/);
    expect(revenueSource).toMatch(/null for Form 990-N filers/);
    const orgRow = typesSource.slice(
      typesSource.indexOf('organizations: {'),
      typesSource.indexOf('policy_positions: {'),
    );
    for (const column of [
      'revenue_source',
      'revenue_tax_period',
      'propublica_url',
      'propublica_checked_at',
    ]) {
      expect(orgRow, `organizations.${column}`).toMatch(new RegExp(`\\n          ${column}[?]?: `));
    }
  });

  it('enable the two extensions', () => {
    const extensions = migrations[0].sql;
    expect(extensions).toMatch(/create extension if not exists pgcrypto/);
    expect(extensions).toMatch(/create extension if not exists pg_trgm/);
  });

  it('create every table in SPEC section 4 plus the four support tables', () => {
    expect(publicTables(allSql).sort()).toEqual(
      [
        'organizations',
        'profiles',
        'org_claims',
        'memberships',
        'news_items',
        'rss_feeds',
        'quiz_results',
        'policy_positions',
        'sign_ons',
        'settings',
        'import_review',
        'import_logs',
        'featured_waitlist',
      ].sort(),
    );
  });

  it('enable row level security on every public table', () => {
    for (const table of publicTables(allSql)) {
      expect(allSql, `RLS on ${table}`).toMatch(
        new RegExp(`alter table public\\.${table} enable row level security;`),
      );
    }
  });

  it('give every table a primary key, created_at, updated_at and an updated_at trigger', () => {
    for (const table of publicTables(allSql)) {
      const body = tableBody(allSql, table);
      expect(body, `${table} primary key`).toMatch(/primary key/);
      if (PURE_JOIN_TABLES.has(table)) continue;
      expect(body, `${table}.created_at`).toMatch(
        /\bcreated_at timestamptz not null default now\(\)/,
      );
      expect(body, `${table}.updated_at`).toMatch(
        /\bupdated_at timestamptz not null default now\(\)/,
      );
      expect(allSql, `${table} updated_at trigger`).toMatch(
        new RegExp(
          `create trigger ${table}_set_updated_at\\s+before update on public\\.${table}\\s+for each row execute function public\\.set_updated_at\\(\\);`,
        ),
      );
    }
  });

  it('key every table by a generated uuid except profiles and settings', () => {
    for (const table of publicTables(allSql)) {
      const body = tableBody(allSql, table);
      if (table === 'profiles') {
        expect(body).toMatch(/id uuid primary key references auth\.users \(id\)/);
      } else if (table === 'settings') {
        expect(body).toMatch(/key text primary key/);
      } else {
        expect(body, `${table}.id`).toMatch(/id uuid primary key default gen_random_uuid\(\)/);
      }
    }
  });

  it('declare a check constraint for every enumerated text column', () => {
    const expectations: Array<[string, string, string[]]> = [
      ['organizations', 'revenue_band', ['Small organization', 'Over $10M']],
      ['organizations', 'irs_status', ['active', 'revoked', 'unknown']],
      ['organizations', 'source', ['irs_bmf', 'manual']],
      ['profiles', 'role', ['donor', 'member', 'admin']],
      ['org_claims', 'status', ['pending', 'approved', 'rejected']],
      ['org_claims', 'method', ['email_domain', 'document']],
      ['memberships', 'tier', ['quarterly', 'monthly', 'weekly', 'founding']],
      ['memberships', 'status', ['active', 'past_due', 'canceled', 'trialing', 'comped']],
      ['news_items', 'status', ['draft', 'published', 'hidden']],
      ['news_items', 'source', ['member', 'rss', 'coalition']],
      ['policy_positions', 'status', ['draft', 'published', 'adopted', 'archived']],
    ];
    for (const [table, column, values] of expectations) {
      const body = tableBody(allSql, table);
      const constraint = body.match(
        new RegExp(`constraint ${table}_${column}_check check \\(([\\s\\S]*?)\\)\\s*(?:,|$)`),
      );
      expect(constraint, `${table}.${column} check`).not.toBeNull();
      for (const value of values) {
        expect(constraint?.[1], `${table}.${column} allows ${value}`).toContain(`'${value}'`);
      }
    }
  });

  it('build the generated search vector and the SPEC indexes on organizations', () => {
    const body = tableBody(allSql, 'organizations');
    expect(body).toMatch(/search_tsv tsvector generated always as \(/);
    expect(body).toMatch(/immutable_array_to_string\(cause_areas, ' '\)/);
    expect(allSql).toMatch(/using gin \(search_tsv\)/);
    expect(allSql).toMatch(/using gin \(name extensions\.gin_trgm_ops\)/);
    expect(allSql).toMatch(/using btree \(city_normalized\)/);
    expect(allSql).toMatch(/using gin \(cause_areas\)/);
    expect(allSql).toMatch(/using btree \(featured\) where featured/);
    expect(allSql).toMatch(/using btree \(slug\)/);
    expect(allSql).toMatch(/using btree \(irs_status\)/);
    expect(allSql).toMatch(/using btree \(donor_match_eligible\) where donor_match_eligible/);
  });

  it('declare the unique keys SPEC names', () => {
    expect(allSql).toMatch(/using btree \(org_id, rss_guid\) where rss_guid is not null/);
    expect(allSql).toMatch(
      /sign_ons_position_org_key on public\.sign_ons using btree \(position_id, org_id\)/,
    );
    expect(allSql).toMatch(
      /create unique index memberships_org_id_key on public\.memberships using btree \(org_id\)/,
    );
    expect(allSql).toMatch(/create unique index organizations_ein_key/);
  });

  it('store the admin Featured comp on organizations.featured_comped', () => {
    const body = tableBody(allSql, 'organizations');
    expect(body).toMatch(/featured_comped boolean not null default false/);
  });

  it('create the profile row from auth.users with the donor role', () => {
    expect(allSql).toMatch(/create trigger on_auth_user_created\s+after insert on auth\.users/);
    expect(allSql).toMatch(
      /insert into public\.profiles \(id, email, role\)\s+values \(new\.id, new\.email, 'donor'\)/,
    );
  });

  it('define the four RLS helpers as stable security definer with search_path public', () => {
    const rls = migrations[2].sql;
    for (const fn of [
      'is_admin\\(\\)',
      'my_org_id\\(\\)',
      'membership_in_good_standing\\(org_id uuid\\)',
      'can_sign_on\\(org_id uuid\\)',
    ]) {
      const definition = rls.match(
        new RegExp(`create or replace function public\\.${fn}[\\s\\S]*?as \\$\\$`),
      );
      expect(definition, fn).not.toBeNull();
      expect(definition?.[0]).toMatch(/\nstable\n/);
      expect(definition?.[0]).toMatch(/\nsecurity definer\n/);
      expect(definition?.[0]).toMatch(/\nset search_path = public\n/);
    }
  });

  it('guard the member-editable columns with a trigger', () => {
    const rls = migrations[2].sql;
    expect(rls).toMatch(
      /create trigger organizations_guard_member_update\s+before update on public\.organizations/,
    );
    expect(rls).toMatch(
      /create trigger profiles_guard_role_update\s+before update on public\.profiles/,
    );
    expect(rls).toMatch(/new\.email is distinct from old\.email/);
    const editable = rls.match(/editable text\[\] := array\[([\s\S]*?)\];/);
    expect(editable).not.toBeNull();
    for (const column of [
      'mission',
      'description',
      'website',
      'phone',
      'donate_url',
      'logo_path',
      'cause_areas',
      'cities_served',
      'countywide',
      'match_vector',
      'donor_match_eligible',
    ]) {
      expect(editable?.[1]).toContain(`'${column}'`);
    }
  });

  it('let members only read memberships and admins read and write them', () => {
    const rls = migrations[2].sql;
    const policies = [
      ...rls.matchAll(/create policy (\w+) on public\.memberships\s+for (\w+) to ([\w, ]+)\n/g),
    ].map((m) => ({ name: m[1], kind: m[2], roles: m[3] }));
    expect(policies).toEqual([
      { name: 'memberships_member_select', kind: 'select', roles: 'authenticated' },
      { name: 'memberships_admin_all', kind: 'all', roles: 'authenticated' },
    ]);
    expect(rls).toMatch(
      /create policy memberships_admin_all[\s\S]*?using \(public\.is_admin\(\)\)\s+with check \(public\.is_admin\(\)\)/,
    );
  });

  it('give quiz_results an admin policy only, so writes stay on the service role', () => {
    const rls = migrations[2].sql;
    const policies = [
      ...rls.matchAll(/create policy (\w+) on public\.quiz_results\s+for (\w+) to ([\w, ]+)\n/g),
    ].map((m) => ({ name: m[1], kind: m[2], roles: m[3] }));
    expect(policies).toEqual([
      { name: 'quiz_results_admin_all', kind: 'all', roles: 'authenticated' },
    ]);
    expect(rls).toMatch(
      /create policy quiz_results_admin_all[\s\S]*?using \(public\.is_admin\(\)\)/,
    );
  });

  it('gate member news inserts and updates on a membership in good standing', () => {
    const rls = migrations[2].sql;
    for (const policy of ['news_items_member_insert', 'news_items_member_update']) {
      const definition = rls.match(
        new RegExp(`create policy ${policy} on public\\.news_items[\\s\\S]*?\\n  \\);`),
      );
      expect(definition, policy).not.toBeNull();
      expect(definition?.[0]).toMatch(
        /with check \([\s\S]*public\.membership_in_good_standing\(org_id\)\n  \);/,
      );
      expect(definition?.[0]).toContain("source = 'member'");
      expect(definition?.[0]).toContain('featured = false');
    }
    expect(rls).toMatch(
      /m\.status = 'past_due' and m\.status_changed_at >= now\(\) - interval '14 days'/,
    );
  });

  it('enforce the posting quota with a trigger on news_items', () => {
    const fn = migrations[3].sql;
    expect(fn).toMatch(
      /create trigger news_items_guard_member_quota\s+before insert or update on public\.news_items\s+for each row execute function public\.news_items_guard_member_quota\(\);/,
    );
    expect(fn).toMatch(/if new\.source <> 'member' or new\.status = 'draft' then/);
    expect(fn).toMatch(/if tg_op = 'UPDATE' and old\.status <> 'draft' then/);
    expect(fn).toMatch(/v_limit is not null and public\.news_quota_used\(new\.org_id\) >= v_limit/);
  });

  it('let members sign only published or adopted positions', () => {
    const rls = migrations[2].sql;
    const definition = rls.match(
      /create policy sign_ons_member_insert on public\.sign_ons[\s\S]*?\n  \);/,
    );
    expect(definition).not.toBeNull();
    expect(definition?.[0]).toMatch(
      /p\.id = position_id and p\.status in \('published', 'adopted'\)/,
    );
  });

  it('require an http or https scheme on news_items.url', () => {
    const body = tableBody(allSql, 'news_items');
    expect(body).toMatch(
      /constraint news_items_url_check check \(url is null or url ~\* '\^https\?:\/\/'\)/,
    );
  });

  it('record the question bank version on every quiz result', () => {
    const body = tableBody(allSql, 'quiz_results');
    expect(body).toMatch(/\n  question_bank_version int not null,/);
    expect(typesSource).toMatch(/\n          question_bank_version: number;/);
  });

  it('limit settings_get to the match, stats and featured keys', () => {
    const fn = migrations[3].sql;
    expect(fn).toMatch(
      /where s\.key = any \(settings_get\.keys\)\s+and \(s\.key like 'match\.%' or s\.key like 'stats\.%' or s\.key like 'featured\.%'\);/,
    );
  });

  it('create every function the task names in the 0400 file', () => {
    const names = functionNames(migrations[3].sql);
    for (const fn of [
      'search_organizations',
      'organization_by_slug',
      'match_candidates',
      'sign_on_count',
      'news_quota_used',
      'reconcile_featured',
      'settings_get',
    ]) {
      expect(names, fn).toContain(fn);
    }
  });

  it('search_organizations matches on full text, trigram similarity and EIN, verified first', () => {
    const fn = migrations[3].sql;
    expect(fn).toMatch(/websearch_to_tsquery\('english', v_q\)/);
    expect(fn).toMatch(/o\.name % v_q/);
    expect(fn).toMatch(/regexp_replace\(v_q, '\[\^0-9\]', '', 'g'\)/);
    expect(fn).toMatch(/order by f\.verified desc, f\.score desc, f\.name asc/);
  });

  it('reconcile_featured honors founding partners, the admin comp and the past_due grace', () => {
    const fn = migrations[3].sql;
    expect(fn).toMatch(
      /o\.founding_partner or o\.featured_comped or public\.featured_membership_active\(o\.id\)/,
    );
    expect(fn).toMatch(
      /and public\.membership_in_good_standing\(featured_membership_active\.org_id\);/,
    );
  });

  it('grant reconcile_featured and match_candidates to the service role only', () => {
    const fn = migrations[3].sql;
    expect(fn).toMatch(/grant execute on function public\.reconcile_featured\(\) to service_role;/);
    expect(fn).toMatch(/grant execute on function public\.match_candidates\(\) to service_role;/);
    expect(fn).not.toMatch(/grant execute on function public\.reconcile_featured\(\) to anon/);
    expect(fn).not.toMatch(/grant execute on function public\.match_candidates\(\) to anon/);
  });

  it('create the two storage buckets with the right visibility', () => {
    const storage = migrations[4].sql;
    expect(storage).toMatch(/'logos',\s+'logos',\s+true/);
    expect(storage).toMatch(/'claim-evidence',\s+'claim-evidence',\s+false/);
    expect(storage).toMatch(/\(storage\.foldername\(name\)\)\[1\] = public\.my_org_id\(\)::text/);
    expect(storage).toMatch(/\(storage\.foldername\(name\)\)\[1\] = auth\.uid\(\)::text/);
  });

  it('accept raster logos only, never SVG', () => {
    const storage = migrations[4].sql;
    expect(storage).toMatch(/array\['image\/png', 'image\/jpeg', 'image\/webp'\]/);
    expect(storage).not.toContain('image/svg+xml');
  });

  it('contain no em dash anywhere in supabase/', () => {
    for (const { name, sql } of migrations) {
      expect(sql, name).not.toContain(EM_DASH);
    }
    expect(seedSql, 'seed.sql').not.toContain(EM_DASH);
    expect(readme, 'README.md').not.toContain(EM_DASH);
  });
});

describe('database.types.ts', () => {
  it('declares every table found in the migrations', () => {
    const tablesBlock = typesSource.slice(
      typesSource.indexOf('Tables: {'),
      typesSource.indexOf('Views: {'),
    );
    for (const table of publicTables(allSql)) {
      expect(tablesBlock, table).toMatch(new RegExp(`\\n      ${table}: \\{\\n        Row: \\{`));
    }
  });

  it('declares every non-trigger function in the migrations', () => {
    const functionsBlock = typesSource.slice(
      typesSource.indexOf('Functions: {'),
      typesSource.indexOf('Enums: {'),
    );
    const triggers = new Set(triggerFunctionNames(allSql));
    const declared = functionNames(allSql).filter((fn) => !triggers.has(fn));
    expect(declared.length).toBeGreaterThan(10);
    for (const fn of declared) {
      expect(functionsBlock, fn).toMatch(new RegExp(`\\n      ${fn}: \\{\\n        Args:`));
    }
  });

  it('declares every organizations column in the Row type', () => {
    const body = tableBody(allSql, 'organizations');
    const columns = [
      ...body.matchAll(/^  (\w+) (?:uuid|text|numeric|int|boolean|jsonb|tsvector|timestamptz)/gm),
    ].map((m) => m[1]);
    expect(columns.length).toBeGreaterThan(30);
    const orgRow = typesSource.slice(
      typesSource.indexOf('organizations: {'),
      typesSource.indexOf('policy_positions: {'),
    );
    for (const column of columns) {
      expect(orgRow, `organizations.${column}`).toMatch(new RegExp(`\\n          ${column}[?]?: `));
    }
  });
});

describe('seed.sql', () => {
  const DIMENSION_KEYS = [
    'cause.arts_culture',
    'cause.education',
    'cause.youth',
    'cause.economic_opportunity',
    'cause.basic_needs',
    'cause.health',
    'cause.environment',
    'cause.animals',
    'cause.seniors',
    'cause.community_civic',
    'beneficiary.children',
    'beneficiary.adults_families',
    'beneficiary.seniors',
    'beneficiary.community',
    'giving.money',
    'giving.time',
    'giving.events',
    'horizon.relief',
    'horizon.build',
    'size.small',
    'size.established',
  ];

  function dollarQuoted(tag: string): string {
    const open = `$${tag}$`;
    const start = seedSql.indexOf(open);
    expect(start, `${open} opening`).toBeGreaterThanOrEqual(0);
    const end = seedSql.indexOf(open, start + open.length);
    expect(end, `${open} closing`).toBeGreaterThan(start);
    return seedSql.slice(start + open.length, end);
  }

  it('writes the five settings with the SPEC values and leaves the cap null', () => {
    expect(seedSql).toMatch(/\('match\.results_count', '3'::jsonb\)/);
    expect(seedSql).toMatch(/\('match\.featured_max_slots', '2'::jsonb\)/);
    expect(seedSql).toMatch(/\('match\.featured_min_score', '0\.30'::jsonb\)/);
    expect(seedSql).toMatch(/\('match\.city_penalty', '0\.5'::jsonb\)/);
    expect(seedSql).toMatch(/\('featured\.cap_per_cause', 'null'::jsonb\)/);
    expect(seedSql).toMatch(/\[CONFIRM\][\s\S]*featured\.cap_per_cause/);
  });

  it('inserts both founding partners with source manual and every founding flag', () => {
    expect(seedSql).toContain("'770406042'");
    expect(seedSql).toContain("'392204612'");
    expect(seedSql).toContain("'new-west-symphony-association-thousand-oaks'");
    expect(seedSql).toContain("'startup-ventura-ventura'");
    // Two value lists end with the source column set to 'manual'; the header comment is not counted.
    expect((seedSql.match(/,\n  'manual'\n\)/g) ?? []).length).toBe(2);
    expect(seedSql).toMatch(
      /update public\.organizations\s+set\s+founding_partner = true,\s+featured = true,\s+verified = true,\s+donor_match_eligible = true,\s+countywide = true\s+where ein in \('770406042', '392204612'\)/,
    );
  });

  it('seeds a comped founding membership with unlimited posts for both partners', () => {
    expect(seedSql).toMatch(
      /insert into public\.memberships \(org_id, tier, status, featured_addon, posts_per_year\)\s+select o\.id, 'founding', 'comped', true, null\s+from public\.organizations o\s+where o\.ein in \('770406042', '392204612'\)\s+on conflict \(org_id\) do nothing;/,
    );
  });

  it('stores NTEE codes as the IRS file writes them and marks the open items [CONFIRM]', () => {
    expect(seedSql).toContain("'A680'");
    expect(seedSql).toContain("'S20'");
    expect(seedSql).toMatch(/\[CONFIRM\] EIN and website with Luke/);
  });

  it('gives each founding partner a match_vector with all 21 dimension keys', () => {
    const vectors = [...seedSql.matchAll(/'(\{[\s\S]*?\})'::jsonb/g)].map((m) => JSON.parse(m[1]));
    expect(vectors).toHaveLength(2);
    for (const vector of vectors) {
      expect(Object.keys(vector).sort()).toEqual([...DIMENSION_KEYS].sort());
      for (const value of Object.values(vector)) {
        expect(typeof value).toBe('number');
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
    const [newWest, startupVentura] = vectors;
    expect(newWest['cause.arts_culture']).toBe(1);
    expect(newWest['size.established']).toBe(1);
    expect(newWest['size.small']).toBe(0);
    expect(startupVentura['cause.economic_opportunity']).toBe(1);
    expect(startupVentura['size.small']).toBe(1);
    expect(startupVentura['size.established']).toBe(0);
  });

  it('lists all ten cities for both founding partners', () => {
    const cities = [
      'Camarillo',
      'Fillmore',
      'Moorpark',
      'Ojai',
      'Oxnard',
      'Port Hueneme',
      'Santa Paula',
      'Simi Valley',
      'Thousand Oaks',
      'Ventura',
    ];
    const list = `array[${cities.map((c) => `'${c}'`).join(', ')}]`;
    expect(seedSql.split(list).length - 1).toBe(2);
  });

  it('keeps the first policy position in draft with a confirm-marked ask', () => {
    expect(seedSql).toContain("'fund-the-organizations-already-doing-the-work'");
    expect(seedSql).toContain("'Fund the organizations already doing the work'");
    const ask = dollarQuoted('ask');
    expect(ask).toContain('[CONFIRM service lines]');
    expect(ask).toContain('[CONFIRM date]');
    expect(seedSql).toMatch(/\$ask\$,\s+'draft'\s+\)/);
  });

  it('evidence_md is three marked placeholders and holds no digits outside them', () => {
    const evidence = dollarQuoted('evidence');
    const placeholders = evidence.match(/^> \[PLACEHOLDER, CONFIRM with Luke: [^\]]+\]$/gm) ?? [];
    expect(placeholders).toHaveLength(3);
    const remainder = evidence
      .replace(/^> \[PLACEHOLDER, CONFIRM with Luke: [^\]]+\]$/gm, '')
      .trim();
    expect(remainder).toBe('');
    expect(remainder).not.toMatch(/\d/);
  });

  it('keeps position_md to the one sentence SPEC 5.9 gives', () => {
    const position = dollarQuoted('position').trim();
    expect(position).not.toContain('\n');
    expect(position).toMatch(/^Ventura County should study contracting/);
    expect(position.endsWith('.')).toBe(true);
  });

  it('keeps the position and ask free of numbers and em dashes', () => {
    expect(dollarQuoted('position')).not.toMatch(/\d/);
    expect(dollarQuoted('position')).not.toContain(EM_DASH);
    expect(dollarQuoted('ask')).not.toMatch(/\d/);
    expect(dollarQuoted('ask')).not.toContain('!');
  });
});
