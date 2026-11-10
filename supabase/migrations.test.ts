// Static checks on the SQL. No database runs on the build machine, so these read the files as
// text and assert the rules CLAUDE.md and SPEC.md put on the schema.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { CAUSE_AREAS, NEWS_CATEGORIES } from '@/data/cause-areas';
import { domainsMatch } from '@/lib/claims/domain';
import { ESTABLISHED_REVENUE_THRESHOLD, sizeFromRevenue } from '@/lib/match/vectors';
import { ELLIPSIS, EXCERPT_MAX_LENGTH, excerptFromMarkdown } from '@/lib/news/excerpt';
import {
  MEMBER_EDITABLE_ORGANIZATION_COLUMNS,
  MEMBER_NEWS_UPDATE_COLUMNS,
  MEMBER_PINNED_VECTOR_KEYS,
  RSS_FEED_MEMBER_RESET,
  RSS_FEED_VALIDATOR_COLUMNS,
  UNIQUE_VIOLATION,
} from '@/lib/supabase/types';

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
 * The last definition of a function across the migrations, from its create statement to the end
 * of its dollar-quoted body: what the database runs after every file is applied.
 */
function lastFunctionDefinition(sql: string, fn: string): string {
  const matches = [
    ...sql.matchAll(new RegExp(`create (?:or replace )?function public\\.${fn}\\(`, 'g')),
  ];
  expect(matches.length, `create function public.${fn}`).toBeGreaterThan(0);
  const start = matches[matches.length - 1].index ?? 0;
  const bodyStart = sql.indexOf('as $$', start);
  const end = sql.indexOf('$$;', bodyStart + 'as $$'.length);
  expect(end, `end of public.${fn}`).toBeGreaterThan(start);
  return sql.slice(start, end + 3);
}

/** One create policy statement, from its name to the closing semicolon. */
function policyDefinition(sql: string, policy: string, table: string): string {
  const match = sql.match(
    new RegExp(`create policy ${policy} on public\\.${table}\\b[\\s\\S]*?;\\n`),
  );
  expect(match, `create policy ${policy}`).not.toBeNull();
  return match?.[0] ?? '';
}

/**
 * Tables whose only job is to join two others. None today: sign_ons keeps created_at and
 * updated_at like every other table, so this list is empty on purpose and exists to make the
 * exception explicit if one is ever added.
 */
const PURE_JOIN_TABLES = new Set<string>([]);

describe('migration files', () => {
  it('are the twelve expected files in order', () => {
    expect(migrationFiles).toEqual([
      '20261027000100_extensions.sql',
      '20261027000200_tables.sql',
      '20261027000300_rls.sql',
      '20261027000400_functions.sql',
      '20261027000500_storage.sql',
      '20261027000600_revenue_source.sql',
      '20261027000700_verified_at.sql',
      '20261028000100_integration.sql',
      '20261028000200_search_cause_labels.sql',
      '20261028000300_member_write_guards.sql',
      '20261028000400_followups.sql',
      '20261110000100_filing_enrichment.sql',
    ]);
  });

  it('are each listed in apply order in supabase/README.md', () => {
    const listed = [...readme.matchAll(/^\d+\. `(\d{14}_\w+\.sql)`$/gm)].map((m) => m[1]);
    expect(listed).toEqual(migrationFiles);
  });

  it('recreate a policy only after dropping it, so every name is defined once at the end', () => {
    const live = new Set<string>();
    for (const { name, sql } of migrations) {
      for (const match of sql.matchAll(/(create|drop) policy (\w+) on (public|storage)\.(\w+)/g)) {
        const key = `${match[3]}.${match[4]}.${match[2]}`;
        if (match[1] === 'drop') {
          expect(live.has(key), `${name} drops ${key}, which exists`).toBe(true);
          live.delete(key);
        } else {
          expect(live.has(key), `${name} creates ${key} once`).toBe(false);
          live.add(key);
        }
      }
    }
    expect(live.size).toBeGreaterThan(30);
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
    // The 0200 partial index on (org_id, rss_guid) is replaced by a real constraint in the
    // integration migration; see the rss_guid test below.
    expect(allSql).toMatch(/using btree \(org_id, rss_guid\) where rss_guid is not null/);
    expect(allSql).toMatch(/drop index public\.news_items_org_rss_guid_key;/);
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

describe('20261028000100_integration.sql', () => {
  const integration = migrations[7].sql;
  /** The file without its comments, for assertions about what it runs. */
  const statements = integration.replace(/--.*$/gm, '');

  it('adds admin_hidden, merged_into, moderated and shown_count with their defaults', () => {
    expect(integration).toMatch(
      /alter table public\.organizations\s+add column admin_hidden boolean not null default false,\s+add column merged_into uuid references public\.organizations \(id\) on delete set null;/,
    );
    expect(integration).toMatch(
      /add constraint organizations_merged_into_not_self check \(merged_into is null or merged_into <> id\);/,
    );
    expect(integration).toMatch(
      /alter table public\.news_items\s+add column moderated boolean not null default false;/,
    );
    expect(integration).toMatch(
      /alter table public\.quiz_results\s+add column shown_count int,\s+add constraint quiz_results_shown_count_check check \(shown_count is null or shown_count >= 0\);/,
    );
    for (const column of ['admin_hidden', 'merged_into']) {
      expect(integration).toMatch(
        new RegExp(`comment on column public\\.organizations\\.${column} is`),
      );
    }
    expect(integration).toMatch(/comment on column public\.news_items\.moderated is/);
    // A hide or a merge never rewrites the IRS's word on the exemption.
    expect(statements).not.toMatch(/set irs_status/);
    expect(statements).not.toMatch(/update public\.organizations/);
  });

  it('turns the rss_guid partial index into a real unique constraint PostgREST can upsert on', () => {
    expect(integration).toMatch(
      /drop index public\.news_items_org_rss_guid_key;\s+alter table public\.news_items\s+add constraint news_items_org_rss_guid_key unique \(org_id, rss_guid\);/,
    );
    const statement = integration.match(/add constraint news_items_org_rss_guid_key[^;]*;/)?.[0];
    expect(statement).toBeDefined();
    expect(statement).not.toMatch(/\bwhere\b/);
    // Nothing recreates the partial index after the constraint.
    expect(integration).not.toMatch(/create unique index news_items_org_rss_guid_key/);
  });

  it('keeps one Featured waitlist row per organization, cause area and email in any case', () => {
    expect(integration).toMatch(
      /create unique index featured_waitlist_org_cause_email_key on public\.featured_waitlist\s+using btree \(org_id, cause_area, lower\(email\)\);/,
    );
    // Earlier duplicates are folded into the oldest row before the index is built.
    const dedupe = integration.indexOf('delete from public.featured_waitlist');
    expect(dedupe).toBeGreaterThan(0);
    expect(dedupe).toBeLessThan(integration.indexOf('featured_waitlist_org_cause_email_key'));
    expect(integration).toMatch(
      /partition by org_id, cause_area, lower\(email\)\s+order by created_at, id/,
    );
  });

  it('lets only an admin or the service role change the three admin-only columns', () => {
    const orgGuard = lastFunctionDefinition(allSql, 'organizations_guard_admin_columns');
    expect(orgGuard).toMatch(/returns trigger/);
    expect(orgGuard).toMatch(/set search_path = public/);
    expect(orgGuard).toMatch(/if auth\.uid\(\) is null or public\.is_admin\(\) then\s+return new;/);
    expect(orgGuard).toMatch(/new\.admin_hidden is distinct from old\.admin_hidden/);
    expect(orgGuard).toMatch(/new\.merged_into is distinct from old\.merged_into/);
    expect(orgGuard).toMatch(/using errcode = '42501'/);
    expect(integration).toMatch(
      /create trigger organizations_guard_admin_columns\s+before update on public\.organizations\s+for each row execute function public\.organizations_guard_admin_columns\(\);/,
    );

    const newsGuard = lastFunctionDefinition(allSql, 'news_items_guard_moderation');
    expect(newsGuard).toMatch(/returns trigger/);
    expect(newsGuard).toMatch(
      /if auth\.uid\(\) is null or public\.is_admin\(\) then\s+return new;/,
    );
    expect(newsGuard).toMatch(/v_changed := new\.moderated;/);
    expect(newsGuard).toMatch(/v_changed := new\.moderated is distinct from old\.moderated;/);
    expect(newsGuard).toMatch(/using errcode = '42501'/);
    expect(integration).toMatch(
      /create trigger news_items_guard_moderation\s+before insert or update on public\.news_items\s+for each row execute function public\.news_items_guard_moderation\(\);/,
    );

    // The member-editable list never grew to include them.
    const editable = migrations[2].sql.match(/editable text\[\] := array\[([\s\S]*?)\];/)?.[1];
    for (const column of ['admin_hidden', 'merged_into', 'moderated']) {
      expect(editable).not.toContain(`'${column}'`);
    }
  });

  it('leaves hidden organizations and moderated stories out of the public policies', () => {
    expect(policyDefinition(integration, 'organizations_public_select', 'organizations')).toMatch(
      /for select to anon, authenticated\s+using \(irs_status = 'active' and not admin_hidden\);/,
    );
    const news = policyDefinition(integration, 'news_items_public_select', 'news_items');
    expect(news).toMatch(/for select to anon, authenticated/);
    expect(news).toMatch(
      /status = 'published'\s+and not moderated\s+and \(published_at is null or published_at <= now\(\)\)/,
    );
    // Members keep reading their own rows through the 0300 member policies, which are untouched.
    expect(statements).not.toMatch(/organizations_member_select/);
    expect(statements).not.toMatch(/news_items_member_select/);
  });

  it('keeps a member from updating or deleting a moderated story', () => {
    const update = policyDefinition(integration, 'news_items_member_update', 'news_items');
    expect(update).toMatch(
      /using \(org_id = public\.my_org_id\(\) and source = 'member' and not moderated\)/,
    );
    expect(update).toMatch(
      /with check \([\s\S]*and not moderated[\s\S]*public\.membership_in_good_standing\(org_id\)\n  \);/,
    );
    expect(update).toContain('featured = false');
    const remove = policyDefinition(integration, 'news_items_member_delete', 'news_items');
    expect(remove).toMatch(
      /for delete to authenticated\s+using \(org_id = public\.my_org_id\(\) and not moderated\);/,
    );
  });

  it('recreates search_organizations with cities and updated_at, without hidden rows', () => {
    expect(integration).toMatch(
      /drop function public\.search_organizations\(text, text\[\], text, boolean, text, int, int\);/,
    );
    const fn = lastFunctionDefinition(allSql, 'search_organizations');
    expect(fn).toMatch(/\n  cities text\[\] default null\n\)/);
    expect(fn).toMatch(/\n  updated_at timestamptz,\n  total_count bigint\n\)/);
    expect(fn).toMatch(/o\.city_normalized = any \(v_places\)/);
    expect(fn).toMatch(
      /coalesce\(cities, '\{\}'::text\[\]\) \|\| nullif\(btrim\(coalesce\(city, ''\)\), ''\)/,
    );
    expect(fn).toMatch(/where o\.irs_status = 'active'\s+and not o\.admin_hidden/);
    expect(fn).toMatch(/\n    f\.updated_at,\n    count\(\*\) over \(\) as total_count/);
    // The 0400 matching and order are kept; the id only breaks ties so pages never overlap.
    expect(fn).toMatch(/websearch_to_tsquery\('english', v_q\)/);
    expect(fn).toMatch(/o\.name % v_q/);
    expect(fn).toMatch(/order by f\.verified desc, f\.score desc, f\.name asc, f\.id asc/);
    expect(fn).toMatch(/\nsecurity invoker\nset search_path = public, extensions\n/);
    const signature =
      'public\\.search_organizations\\(text, text\\[\\], text, boolean, text, int, int, text\\[\\]\\)';
    expect(integration).toMatch(
      new RegExp(`revoke execute on function ${signature}\\s+from public;`),
    );
    expect(integration).toMatch(
      new RegExp(`grant execute on function ${signature}\\s+to anon, authenticated, service_role;`),
    );
  });

  it('keeps hidden organizations out of organization_by_slug and match_candidates', () => {
    const bySlug = lastFunctionDefinition(allSql, 'organization_by_slug');
    expect(integration).toContain(bySlug);
    expect(bySlug).toMatch(/where o\.slug = organization_by_slug\.slug\s+and not o\.admin_hidden/);
    expect(bySlug).toMatch(/\nsecurity invoker\n/);

    // The integration file's own definition; 20261028000400 recreates it with verified and the
    // same filters (tested below).
    const candidates = lastFunctionDefinition(integration, 'match_candidates');
    expect(candidates).toMatch(/where o\.irs_status = 'active'\s+and not o\.admin_hidden/);
    expect(candidates).toMatch(/\nsecurity definer\nset search_path = public\n/);
    // Same signatures, so the 0400 grants carry over; match_candidates stays service role only.
    expect(integration).not.toMatch(/grant execute on function public\.match_candidates/);
    expect(integration).not.toMatch(/grant execute on function public\.organization_by_slug/);
  });
});

describe('20261028000200_search_cause_labels.sql', () => {
  const labels = migrations[8].sql;

  it('lists the ten cause areas with the labels src/data/cause-areas.ts shows, in order', () => {
    const fn = lastFunctionDefinition(allSql, 'cause_areas');
    expect(labels).toContain(fn);
    expect(fn).toMatch(/returns table \(key text, label text\)\nlanguage sql\nimmutable\n/);
    const pairs = [...fn.matchAll(/\('(\w+)', '([^']+)'\)/g)].map((m) => ({
      key: m[1],
      label: m[2],
    }));
    expect(pairs).toEqual(CAUSE_AREAS.map(({ key, label }) => ({ key, label })));
  });

  it('joins the labels of a cause_areas array in order with an immutable function', () => {
    const fn = lastFunctionDefinition(allSql, 'cause_area_labels');
    expect(fn).toMatch(/\nimmutable\nstrict\nparallel safe\n/);
    expect(fn).toMatch(/string_agg\(c\.label, ' ' order by u\.ord\)/);
    expect(fn).toMatch(/from unnest\(keys\) with ordinality as u \(key, ord\)/);
    expect(fn).toMatch(/join public\.cause_areas\(\) as c on c\.key = u\.key/);
  });

  it('rebuilds search_tsv so the cause section indexes the keys and their labels', () => {
    const drop = labels.indexOf('alter table public.organizations drop column search_tsv;');
    const add = labels.indexOf('add column search_tsv tsvector generated always as (');
    const index = labels.indexOf(
      'create index organizations_search_tsv_idx on public.organizations using gin (search_tsv);',
    );
    expect(labels.indexOf('create or replace function public.cause_area_labels')).toBeLessThan(
      drop,
    );
    expect(drop).toBeGreaterThan(0);
    expect(add).toBeGreaterThan(drop);
    expect(index).toBeGreaterThan(add);
    const expression = labels.slice(add, labels.indexOf(') stored;', add));
    // Name, mission and city keep their weights.
    expect(expression).toMatch(/setweight\(to_tsvector\('english', coalesce\(name, ''\)\), 'A'\)/);
    expect(expression).toMatch(
      /setweight\(to_tsvector\('english', coalesce\(mission, ''\)\), 'B'\)/,
    );
    expect(expression).toMatch(
      /setweight\(to_tsvector\('english', coalesce\(city_normalized, ''\)\), 'C'\)/,
    );
    expect(expression).toMatch(
      /coalesce\(public\.immutable_array_to_string\(cause_areas, ' '\), ''\)\s+\|\| ' '\s+\|\| coalesce\(public\.cause_area_labels\(cause_areas\), ''\)\s+\),\s+'C'/,
    );
  });

  it('gives a search for "food", "housing" or "crisis" words only the label carries', () => {
    const basicNeeds = CAUSE_AREAS.find((c) => c.key === 'basic_needs');
    for (const word of ['food', 'housing', 'crisis']) {
      expect(basicNeeds?.label.toLowerCase().split(/\W+/)).toContain(word);
      expect(basicNeeds?.key).not.toContain(word);
    }
  });
});

describe('20261028000300_member_write_guards.sql', () => {
  const guards = migrations[9].sql;
  /** The file without its comments, for assertions about what it runs. */
  const statements = guards.replace(/--.*$/gm, '');

  it("answers membership standing and the posting count only about the caller's own organization", () => {
    for (const fn of ['membership_in_good_standing', 'news_quota_used']) {
      const definition = lastFunctionDefinition(allSql, fn);
      expect(guards, fn).toContain(definition);
      expect(definition, fn).toMatch(/\nstable\nsecurity definer\nset search_path = public\n/);
      expect(definition, fn).toMatch(
        new RegExp(
          `auth\\.uid\\(\\) is null\\s+or coalesce\\(${fn}\\.org_id = public\\.my_org_id\\(\\), false\\)\\s+or public\\.is_admin\\(\\)`,
        ),
      );
    }
    // The rules themselves are unchanged.
    const standing = lastFunctionDefinition(allSql, 'membership_in_good_standing');
    expect(standing).toMatch(/m\.status in \('active', 'trialing', 'comped'\)/);
    expect(standing).toMatch(
      /m\.status = 'past_due' and m\.status_changed_at >= now\(\) - interval '14 days'/,
    );
    const quota = lastFunctionDefinition(allSql, 'news_quota_used');
    expect(quota).toMatch(
      /where c\.allowed\s+and n\.org_id = news_quota_used\.org_id\s+and n\.source = 'member'\s+and n\.status <> 'draft'\s+and n\.published_at >= w\.starts_at;/,
    );
    // Same signatures, so the authenticated grant the news_items policies need carries over.
    expect(statements).not.toMatch(
      /(revoke|grant) execute on function public\.(membership_in_good_standing|news_quota_used)/,
    );
  });

  it('runs featured_membership_active for the service role only', () => {
    const revoke =
      'revoke execute on function public.featured_membership_active(uuid) from authenticated;';
    expect(guards).toContain(revoke);
    expect(allSql.slice(allSql.indexOf(revoke))).not.toMatch(
      /grant execute on function public\.featured_membership_active/,
    );
  });

  it('keeps giving.money at 1 and the size keys as seeded on a member write to match_vector', () => {
    const guard = lastFunctionDefinition(allSql, 'organizations_guard_member_update');
    expect(guards).toContain(guard);
    // The 0300 rules stand: the same editable columns, and Donor Match is an opt-out only.
    const editable = guard.match(/editable text\[\] := array\[([\s\S]*?)\];/)?.[1] ?? '';
    expect([...editable.matchAll(/'(\w+)'/g)].map((m) => m[1])).toEqual([
      ...MEMBER_EDITABLE_ORGANIZATION_COLUMNS,
      'updated_at',
      'search_tsv',
    ]);
    expect(guard).toMatch(/if auth\.uid\(\) is null or public\.is_admin\(\) then\s+return new;/);
    expect(guard).toMatch(
      /if new\.donor_match_eligible and not old\.donor_match_eligible then\s+raise exception 'Only an admin can add an organization to Donor Match'/,
    );
    // The three keys, written back on every member change to match_vector.
    const pinned =
      guard.match(
        /new\.match_vector := new\.match_vector \|\| jsonb_build_object\(([\s\S]*?)\);/,
      )?.[1] ?? '';
    expect([...pinned.matchAll(/'([\w.]+)',/g)].map((m) => m[1])).toEqual([
      ...MEMBER_PINNED_VECTOR_KEYS,
    ]);
    expect(pinned).toMatch(/'giving\.money', 1,/);
    expect(guard).toMatch(/if jsonb_typeof\(new\.match_vector\) <> 'object' then/);
    // The stored size wins, as in vectorFromSliders; without one, sizeFromRevenue's seed rule.
    expect(guard).toMatch(
      /if jsonb_typeof\(old\.match_vector -> 'size\.small'\) = 'number'\s+and jsonb_typeof\(old\.match_vector -> 'size\.established'\) = 'number'\s+then\s+v_small := old\.match_vector -> 'size\.small';\s+v_established := old\.match_vector -> 'size\.established';/,
    );
    expect(sizeFromRevenue(null)).toEqual({ 'size.small': 0.5, 'size.established': 0.5 });
    expect(guard).toMatch(
      /elsif old\.revenue_amount is null then\s+v_small := to_jsonb\(0\.5\);\s+v_established := to_jsonb\(0\.5\);/,
    );
    expect(sizeFromRevenue(ESTABLISHED_REVENUE_THRESHOLD - 1)).toEqual({
      'size.small': 1,
      'size.established': 0,
    });
    expect(guard).toMatch(
      new RegExp(
        `elsif old\\.revenue_amount < ${ESTABLISHED_REVENUE_THRESHOLD} then\\s+v_small := to_jsonb\\(1\\);\\s+v_established := to_jsonb\\(0\\);`,
      ),
    );
    expect(sizeFromRevenue(ESTABLISHED_REVENUE_THRESHOLD)).toEqual({
      'size.small': 0,
      'size.established': 1,
    });
    expect(guard).toMatch(/else\s+v_small := to_jsonb\(0\);\s+v_established := to_jsonb\(1\);/);
  });

  it('lets an email domain claim in only with the domain and a document claim only with its document', () => {
    const drop = guards.indexOf('drop policy org_claims_own_insert on public.org_claims;');
    expect(drop).toBeGreaterThan(0);
    expect(drop).toBeLessThan(guards.indexOf('create policy org_claims_own_insert'));
    const policy = policyDefinition(guards, 'org_claims_own_insert', 'org_claims');
    expect(policy).toMatch(/for insert to authenticated/);
    expect(policy).toMatch(
      /user_id = auth\.uid\(\)\s+and status = 'pending'\s+and reviewed_by is null\s+and reviewed_at is null/,
    );
    expect(policy).toMatch(
      /method = 'document'\s+and evidence_path is not null\s+and split_part\(evidence_path, '\/', 1\) = auth\.uid\(\)::text\s+and lower\(split_part\(evidence_path, '\/', 2\)\) = org_id::text/,
    );
    expect(policy).toMatch(
      /method = 'email_domain'\s+and evidence_path is null\s+and public\.claim_email_domain_matches\(org_id\)/,
    );
    // The address comes from the confirmed auth user, never from profiles.email or the request.
    const fn = lastFunctionDefinition(allSql, 'claim_email_domain_matches');
    expect(fn).toMatch(/\nstable\nsecurity definer\nset search_path = public\n/);
    expect(fn).toMatch(
      /from auth\.users u\s+where u\.id = auth\.uid\(\)\s+and u\.email_confirmed_at is not null;/,
    );
    expect(fn).not.toMatch(/profiles|request\.jwt/);
    expect(guards).toMatch(
      /revoke execute on function public\.claim_email_domain_matches\(uuid\) from anon;/,
    );
    expect(guards).toMatch(
      /grant execute on function public\.claim_email_domain_matches\(uuid\) to authenticated, service_role;/,
    );
  });

  it('accepts every address the claim page matches by domain and refuses unrelated ones', () => {
    // claim_email_domain_matches step for step, so the claim page's own matches (domainsMatch in
    // src/lib/claims/domain.ts) are checked against the database's test.
    const HOME_PATH =
      /^\/(?:(?:en|es|fr|de|it|pt|zh|ko|ja|vi|tl)(?:-[a-z]{2})?\/?)?(?:(?:index|default|home)(?:\.[a-z]+)?\/?)?$/;
    const sqlRule = (email: string, website: string | null): boolean => {
      const address = email.trim().toLowerCase();
      if (!address.includes('@')) return false;
      const mail = address.replace(/^.*@/, '').replace(/\.+$/, '');
      let site = (website ?? '').trim().toLowerCase();
      site = site.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
      site = site.replace(/^[/\\]+/, '');
      const path = (/^[^/?#\\]*([/\\][^?#]*)/.exec(site)?.[1] ?? '/').replaceAll('\\', '/');
      if (!HOME_PATH.test(path)) return false;
      site = site.replace(/[/?#\\].*$/, '');
      site = site.replace(/^.*@/, '');
      site = site.replace(/:[0-9]*$/, '');
      site = site.replace(/\.+$/, '');
      if (site.startsWith('www.')) site = site.slice('www.'.length);
      if (!/^[^.]+(\.[^.]+)+$/.test(site)) return false;
      return mail === site || mail.endsWith(`.${site}`);
    };
    const fn = lastFunctionDefinition(allSql, 'claim_email_domain_matches');
    for (const step of [
      `regexp_replace(coalesce(v_site, ''), '^[a-z][a-z0-9+.-]*://', '')`,
      `regexp_replace(v_site, '^[/\\\\]+', '')`,
      `substring(v_site from '^[^/?#\\\\]*([/\\\\][^?#]*)')`,
      `'^/(?:(?:en|es|fr|de|it|pt|zh|ko|ja|vi|tl)(?:-[a-z]{2})?/?)?(?:(?:index|default|home)(?:\\.[a-z]+)?/?)?$'`,
      `regexp_replace(v_site, '[/?#\\\\].*$', '')`,
      `regexp_replace(v_site, '^.*@', '')`,
      `regexp_replace(v_site, ':[0-9]*$', '')`,
      `rtrim(v_site, '.')`,
      `if v_site like 'www.%' then`,
      `if v_site !~ '^[^.]+(\\.[^.]+)+$' then`,
      `return v_mail = v_site or right(v_mail, char_length(v_site) + 1) = '.' || v_site;`,
    ]) {
      expect(fn).toContain(step);
    }

    const matched: Array<[string, string]> = [
      ['jane@venturafoodbank.org', 'https://www.venturafoodbank.org/'],
      ['JANE@VENTURAFOODBANK.ORG', 'venturafoodbank.org'],
      ['jane@staff.venturafoodbank.org', 'http://venturafoodbank.org'],
      ['jane@venturafoodbank.org', 'https://www.venturafoodbank.org/?x=1#top'],
      ['jane@venturafoodbank.org', 'http://venturafoodbank.org:8080'],
      ['jane@venturafoodbank.org', 'www.VenturaFoodBank.ORG'],
      ['jane@venturafoodbank.org', '  https://venturafoodbank.org.  '],
      ['jane@venturafoodbank.org', 'https://venturafoodbank.org/index.html'],
      ['jane@venturafoodbank.org', 'https://venturafoodbank.org/Default.aspx'],
      ['jane@venturafoodbank.org', 'https://venturafoodbank.org/home'],
      ['jane@venturafoodbank.org', 'https://venturafoodbank.org/en/'],
      ['jane@venturafoodbank.org', 'https://venturafoodbank.org/es-mx/index.php'],
      ['jane@venturafoodbank.org', 'https://venturafoodbank.org\\'],
      ['jane@foodbank.org.uk', 'https://www.foodbank.org.uk'],
      ['jane@mail.foodbank.org.uk', 'https://foodbank.org.uk/'],
      ['jane@venturafoodbank.us', 'https://www.venturafoodbank.us'],
      ['"odd@name"@example.org', 'example.org'],
      ['jane@edu-foundation.org', 'https://www.edu-foundation.org'],
    ];
    for (const [email, website] of matched) {
      expect(domainsMatch(email, website), `${email} ${website}`).toBe(true);
      expect(sqlRule(email, website), `${email} ${website}`).toBe(true);
    }
    // Further in than the home page, so both rules say no even though the domain is the same.
    const pastHome: Array<[string, string]> = [
      ['jane@venturafoodbank.org', 'https://www.venturafoodbank.org/about'],
      ['jane@venturafoodbank.org', 'https://www.venturafoodbank.org/about/us?x=1#top'],
      ['jane@mail.foodbank.org.uk', 'https://foodbank.org.uk/about'],
      ['staff@nationalgroup.org', 'https://www.nationalgroup.org/chapters/ventura'],
      ['staff@nationalgroup.org', 'nationalgroup.org:8080/chapters/ventura'],
      ['staff@nationalgroup.org', 'https://nationalgroup.org\\chapters\\ventura'],
      ['staff@nationalgroup.org', 'https://nationalgroup.org/en/chapters'],
      ['staff@nationalgroup.org', 'https://nationalgroup.org//'],
    ];
    for (const [email, website] of pastHome) {
      expect(domainsMatch(email, website), `${email} ${website}`).toBe(false);
      expect(sqlRule(email, website), `${email} ${website}`).toBe(false);
    }
    const unrelated: Array<[string, string | null]> = [
      ['jane@gmail.com', 'https://venturafoodbank.org'],
      ['jane@venturafoodbank.com', 'https://venturafoodbank.org'],
      ['jane@notventurafoodbank.org', 'venturafoodbank.org'],
      ['jane@venturafoodbank.org.evil.com', 'venturafoodbank.org'],
      ['jane@other.org.uk', 'https://foodbank.org.uk'],
      ['jane@venturafoodbank.org', null],
      ['jane@venturafoodbank.org', ''],
      ['jane@venturafoodbank.org', 'localhost'],
    ];
    for (const [email, website] of unrelated) {
      expect(sqlRule(email, website), `${email} ${website}`).toBe(false);
    }
  });

  it('keeps one RSS feed per organization for a member and the fetch columns with the import', () => {
    expect(guards).toMatch(
      /create trigger rss_feeds_guard_member_write\s+before insert or update on public\.rss_feeds\s+for each row execute function public\.rss_feeds_guard_member_write\(\);/,
    );
    // This file's own definition; 20261028000400 adds last_modified to it (tested below).
    const fn = lastFunctionDefinition(guards, 'rss_feeds_guard_member_write');
    expect(fn).toMatch(/if auth\.uid\(\) is null or public\.is_admin\(\) then\s+return new;/);
    expect(fn).toMatch(/if new\.url !~\* '\^https\?:\/\/' then/);
    // One feed: concurrent saves for one organization take turns, then the count is read.
    expect(fn).toMatch(
      /perform pg_advisory_xact_lock\(hashtextextended\('public\.rss_feeds:' \|\| new\.org_id::text, 0\)\);\s+if exists \(select 1 from public\.rss_feeds f where f\.org_id = new\.org_id\) then/,
    );
    expect(fn).toContain(`using errcode = '${UNIQUE_VIOLATION}'`);
    // A new feed arrives unfetched.
    expect(fn).toMatch(
      /if new\.last_fetched_at is not null\s+or new\.last_status is not null\s+or new\.etag is not null\s+or new\.error_count <> 0/,
    );
    // An update changes only the address and the fetch columns, and those only to the dashboard's
    // reset (RSS_FEED_MEMBER_RESET), with the ETag cleared only beside a new address.
    const columns = fn.match(/v_member_columns constant text\[\] := array\[([\s\S]*?)\];/)?.[1];
    expect([...(columns ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1])).toEqual([
      'url',
      ...Object.keys(RSS_FEED_MEMBER_RESET),
      'etag',
      'updated_at',
    ]);
    for (const [column, value] of Object.entries(RSS_FEED_MEMBER_RESET)) {
      const changed = `new\\.${column} is distinct from old\\.${column} and new\\.${column}`;
      expect(fn, column).toMatch(
        new RegExp(value === null ? `${changed} is not null` : `${changed} <> ${value}`),
      );
    }
    expect(fn).toMatch(
      /new\.etag is distinct from old\.etag\s+and \(new\.etag is not null or new\.url is not distinct from old\.url\)/,
    );
    // No unique constraint: an admin merge moves feeds through the service role and may leave two.
    expect(statements).not.toMatch(
      /unique \(org_id\)|create unique index \w+ on public\.rss_feeds/,
    );
  });

  it('holds a member story to a cause area label, no link out and an excerpt from its body', () => {
    expect(guards).toMatch(
      /create trigger news_items_guard_member_columns\s+before insert or update on public\.news_items\s+for each row execute function public\.news_items_guard_member_columns\(\);/,
    );
    // Triggers fire in name order, so this guard runs before the quota and moderation guards.
    const newsTriggers = [...allSql.matchAll(/create trigger (news_items_guard_\w+)/g)].map(
      (m) => m[1],
    );
    expect([...newsTriggers].sort()[0]).toBe('news_items_guard_member_columns');
    const fn = lastFunctionDefinition(allSql, 'news_items_guard_member_columns');
    expect(fn).toMatch(/if auth\.uid\(\) is null or public\.is_admin\(\) then\s+return new;/);
    // After the insert, a member changes status and published_at only.
    const columns = fn.match(/v_member_columns constant text\[\] := array\[([^\]]*)\];/)?.[1];
    expect([...(columns ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1])).toEqual([
      ...MEMBER_NEWS_UPDATE_COLUMNS,
      'moderated',
      'updated_at',
    ]);
    expect(fn).toMatch(
      /if tg_op = 'UPDATE' then\s+if \(to_jsonb\(new\) - v_member_columns\) is distinct from \(to_jsonb\(old\) - v_member_columns\) then/,
    );
    expect(fn).toMatch(
      /if new\.external or new\.url is not null or new\.rss_guid is not null then/,
    );
    // The ten labels the compose form offers (MEMBER_NEWS_CATEGORIES), never Coalition.
    expect(fn).toMatch(
      /new\.category is null\s+or not exists \(select 1 from public\.cause_areas\(\) c where c\.label = new\.category\)/,
    );
    expect(NEWS_CATEGORIES.filter((category) => category !== 'Coalition')).toEqual(
      CAUSE_AREAS.map((c) => c.label),
    );
    expect(fn).toMatch(new RegExp(`char_length\\(new\\.excerpt\\) > ${EXCERPT_MAX_LENGTH}`));
    expect(fn).toMatch(/v_ellipsis constant text := chr\((\d+)\);/);
    expect(Number(fn.match(/v_ellipsis constant text := chr\((\d+)\);/)?.[1])).toBe(
      ELLIPSIS.codePointAt(0),
    );
  });

  /** The guard's whitespace class, read from the chr() list in the SQL. */
  function guardSpaceCodePoints(): Set<number> {
    const fn = lastFunctionDefinition(allSql, 'news_items_guard_member_columns');
    const definition = fn.match(/v_space constant text := '\['([\s\S]*?)\|\| '\]';/)?.[1] ?? '';
    const tokens = [...definition.matchAll(/chr\((\d+)\)|'-'/g)].map((m) =>
      m[1] === undefined ? '-' : Number(m[1]),
    );
    const points = new Set<number>();
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token === '-') continue;
      if (tokens[i + 1] === '-' && typeof tokens[i + 2] === 'number') {
        for (let cp = token; cp <= (tokens[i + 2] as number); cp += 1) points.add(cp);
        i += 2;
      } else {
        points.add(token);
      }
    }
    return points;
  }

  it("collapses the same whitespace as JavaScript's \\s, which excerptFromMarkdown collapses", () => {
    const points = guardSpaceCodePoints();
    expect(points.size).toBeGreaterThan(20);
    const differ: string[] = [];
    for (let cp = 0; cp <= 0x10ffff; cp += 1) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      if (points.has(cp) !== /\s/.test(String.fromCodePoint(cp)))
        differ.push(`U+${cp.toString(16)}`);
    }
    expect(differ).toEqual([]);
  });

  it('accepts every excerpt excerptFromMarkdown makes and refuses text the body does not carry', () => {
    // The guard's excerpt test step for step, so excerptFromMarkdown, which the News tab uses, is
    // checked against what the database accepts.
    const points = guardSpaceCodePoints();
    const strip = (text: string) =>
      [...text].filter((ch) => !points.has(ch.codePointAt(0) ?? -1)).join('');
    const sqlRule = (body: string, excerpt: string | null): boolean => {
      let drawn = strip(excerpt ?? '');
      if (drawn === '' || [...(excerpt ?? '')].length > EXCERPT_MAX_LENGTH) return false;
      if (drawn.endsWith(ELLIPSIS)) drawn = drawn.slice(0, -ELLIPSIS.length);
      const text = strip(body);
      let at = 0;
      for (const ch of drawn) {
        const found = text.indexOf(ch, at);
        if (found === -1) return false;
        at = found + ch.length;
      }
      return true;
    };

    const long = Array.from({ length: 90 }, (_, i) => `word${i}`).join(' ');
    const bodies = [
      'Plain first paragraph.\n\nSecond paragraph.',
      '# Heading\n\nWe opened a **second** warehouse in [Oxnard](https://example.org/oxnard) on `Monday`.',
      'Title\n=====\n\nAfter a setext heading, the _first_ real paragraph.',
      '- one item\n- [x] a done task\n\n> quoted text',
      '![a photo](https://example.org/a.png)\n\nText after an image, with <b>bold</b> HTML and <https://example.org>.',
      '```\nconst skipped = true;\n```\n\nText after a fenced block, with [a ref][1].\n\n[1]: https://example.org',
      'Escapes: opens \\*today\\* and keeps \\_this\\_ and un**believ**able.',
      'Food bank opens today.\r\n\r\nSecond line.',
      long,
      `${'x'.repeat(300)} tail`,
      `${'.'.repeat(300)}`,
      'Ends with a real ellipsis…',
      'Café au lait, über and 日本 with an emoji \u{1f600} in the text.',
      '***\n\n---\n\nAfter two rules.',
      '1. First step\n2. Second step\n\nAfter the list.',
    ];
    let checked = 0;
    for (const body of bodies) {
      const excerpt = excerptFromMarkdown(body);
      if (!excerpt) continue;
      expect(sqlRule(body, excerpt), JSON.stringify({ body, excerpt })).toBe(true);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(12);

    // The same over generated markdown, from a fixed seed so a failure repeats.
    const pieces = [
      'word',
      'Ventura',
      '**bold**',
      '_em_',
      '*star*',
      '`code`',
      '[link](https://example.org/x)',
      '![img](https://example.org/i.png)',
      '<i>tag</i>',
      '\\*',
      '~~gone~~',
      '&amp;',
      ' ',
      '…',
      '#',
      '>',
      '-',
      '1.',
      '\n',
      '\n\n',
      '```\nfenced\n```',
      'café',
      '...',
      ',',
    ];
    let seed = 20261028;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let run = 0; run < 400; run += 1) {
      const length = 1 + Math.floor(next() * 120);
      const body = Array.from(
        { length },
        () => pieces[Math.floor(next() * pieces.length)] + (next() < 0.7 ? ' ' : ''),
      ).join('');
      const excerpt = excerptFromMarkdown(body);
      if (!excerpt) continue;
      expect(sqlRule(body, excerpt), JSON.stringify({ body, excerpt })).toBe(true);
    }

    // What a member cannot write.
    expect(sqlRule('Our annual gala is on Friday.', 'The county endorsed us.')).toBe(false);
    expect(sqlRule('Body.', null)).toBe(false);
    expect(sqlRule('Body.', '   ')).toBe(false);
    expect(sqlRule(long, long.slice(0, EXCERPT_MAX_LENGTH + 1))).toBe(false);
    expect(sqlRule('Short body.', 'Short body. And more.')).toBe(false);
  });
});

/** The column list of a returns table (...) clause, one entry per line. */
function returnColumns(definition: string): string[] {
  const list = definition.match(/returns table \(\n([\s\S]*?)\n\)/)?.[1] ?? '';
  return list
    .split('\n')
    .map((line) => line.trim().replace(/,$/, ''))
    .filter(Boolean);
}

/** The select list of a sql function body that reads organizations. */
function selectedColumns(definition: string): string {
  return definition.match(/select\n([\s\S]*?)\n\s+from public\.organizations o/)?.[1] ?? '';
}

/** The from and where clauses of a sql function body, up to the closing semicolon. */
function fromWhere(definition: string): string {
  return definition.match(/\n\s+from public\.organizations o\n[\s\S]*?;\n/)?.[0] ?? '';
}

describe('20261028000400_followups.sql', () => {
  const followups = migrations[10].sql;
  const guards = migrations[9].sql;
  const integration = migrations[7].sql;
  /** The file without its comments, for assertions about what it runs. */
  const statements = followups.replace(/--.*$/gm, '');

  it('touches only rss_feeds.last_modified, its guard and match_candidates', () => {
    // Top-level statements start at column 0; function bodies are indented.
    const heads = [
      ...statements.matchAll(
        /^(alter table|comment on column|create (?:or replace )?function|drop function|create trigger|drop trigger|create policy|drop policy|create (?:unique )?index|revoke|grant|update|insert|delete)\b[^\n]*/gm,
      ),
    ].map((m) => m[0]);
    expect(heads).toEqual([
      'alter table public.rss_feeds',
      'comment on column public.rss_feeds.last_modified is',
      'create or replace function public.rss_feeds_guard_member_write()',
      'drop function public.match_candidates();',
      'create function public.match_candidates()',
      'revoke execute on function public.match_candidates() from public;',
      'revoke execute on function public.match_candidates() from anon, authenticated;',
      'grant execute on function public.match_candidates() to service_role;',
    ]);
  });

  it('adds rss_feeds.last_modified as nullable text with no default, described for the next reader', () => {
    expect(followups).toMatch(/alter table public\.rss_feeds\s+add column last_modified text;/);
    expect(followups).toMatch(
      /comment on column public\.rss_feeds\.last_modified is\s+'The Last-Modified header the feed server sent/,
    );
    // Not in the 0200 table: a column of its own, added once.
    expect(allSql.match(/add column last_modified\b/g)).toHaveLength(1);
    expect(migrations[1].sql).not.toContain('last_modified');
  });

  it('gives last_modified the etag rule in rss_feeds_guard_member_write and changes nothing else', () => {
    const final = lastFunctionDefinition(allSql, 'rss_feeds_guard_member_write');
    expect(followups).toContain(final);
    // The trigger from the 0300 file calls the function by name, so it is not created again.
    expect(guards).toMatch(
      /create trigger rss_feeds_guard_member_write\s+before insert or update on public\.rss_feeds\s+for each row execute function public\.rss_feeds_guard_member_write\(\);/,
    );
    expect(statements).not.toMatch(/(create|drop) trigger/);

    // A member's update may name the reset columns and both validators, nothing more.
    const columns = final.match(/v_member_columns constant text\[\] := array\[([\s\S]*?)\];/)?.[1];
    expect([...(columns ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1])).toEqual([
      'url',
      ...Object.keys(RSS_FEED_MEMBER_RESET),
      ...RSS_FEED_VALIDATOR_COLUMNS,
      'updated_at',
    ]);
    for (const column of RSS_FEED_VALIDATOR_COLUMNS) {
      // A new feed arrives without it.
      expect(final, column).toMatch(
        new RegExp(
          `if tg_op = 'INSERT' then[\\s\\S]*?or new\\.${column} is not null[\\s\\S]*?then`,
        ),
      );
      // A member changes it only to null, and only beside a new address.
      expect(final, column).toMatch(
        new RegExp(
          `new\\.${column} is distinct from old\\.${column}\\s+and \\(new\\.${column} is not null or new\\.url is not distinct from old\\.url\\)`,
        ),
      );
    }

    // With the last_modified lines taken out, the 0300 guard comes back character for character:
    // the exceptions, error codes, the one-feed lock and the reset rules are unchanged.
    const before = lastFunctionDefinition(guards, 'rss_feeds_guard_member_write');
    const stripped = final
      .replace("'etag', 'last_modified', 'updated_at'", "'etag', 'updated_at'")
      .replace(/\n\s+or new\.last_modified is not null(?=\n)/, '')
      .replace(
        /\n\s+or \(\n\s+new\.last_modified is distinct from old\.last_modified\n\s+and \(new\.last_modified is not null or new\.url is not distinct from old\.url\)\n\s+\)(?=\n)/,
        '',
      );
    expect(stripped).toBe(before);
  });

  it('recreates match_candidates with verified, the same filters and the same definer settings', () => {
    const drop = followups.indexOf('drop function public.match_candidates();');
    const create = followups.indexOf('create function public.match_candidates()');
    expect(drop).toBeGreaterThan(0);
    expect(create).toBeGreaterThan(drop);

    // This file's own definition; 20261110000100 recreates it with can_act and the same filters
    // (tested below).
    const recreated = lastFunctionDefinition(followups, 'match_candidates');
    const earlier = lastFunctionDefinition(integration, 'match_candidates');
    expect(returnColumns(recreated)).toEqual([...returnColumns(earlier), 'verified boolean']);
    expect(recreated).toMatch(
      /as featured_active,\n\s+o\.verified\n\s+from public\.organizations o/,
    );
    // Every earlier select item is still selected, in order.
    expect(selectedColumns(earlier)).toMatch(/^\s+o\.id,\n[\s\S]*as featured_active$/);
    expect(selectedColumns(recreated)).toContain(selectedColumns(earlier));
    // The same filters: active, not hidden or merged, in Donor Match, with a vector.
    expect(fromWhere(earlier)).toMatch(/where o\.irs_status = 'active'/);
    expect(fromWhere(recreated)).toBe(fromWhere(earlier));
    expect(recreated).toMatch(
      /\nlanguage sql\nstable\nsecurity definer\nset search_path = public\n/,
    );
  });

  it('runs the recreated match_candidates for the service role only', () => {
    const create = followups.indexOf('create function public.match_candidates()');
    const grants = followups.slice(create);
    expect(grants).toMatch(/revoke execute on function public\.match_candidates\(\) from public;/);
    expect(grants).toMatch(
      /revoke execute on function public\.match_candidates\(\) from anon, authenticated;/,
    );
    expect(grants).toMatch(
      /grant execute on function public\.match_candidates\(\) to service_role;/,
    );
    expect(statements).not.toMatch(
      /grant execute on function public\.match_candidates\(\) to [^;]*\b(anon|authenticated)\b/,
    );
  });

  it('is listed in supabase/README.md with what it does', () => {
    expect(readme).toMatch(/20261028000400_followups\.sql\s+rss_feeds\.last_modified/);
    expect(readme).toContain('`last_modified`');
  });
});

describe('20261110000100_filing_enrichment.sql', () => {
  const enrichment = migrations[11].sql;
  const followups = migrations[10].sql;
  /** The file without its comments, for assertions about what it runs. */
  const statements = enrichment.replace(/--.*$/gm, '');

  it('recreates match_candidates with can_act last, the same filters and the same definer settings', () => {
    const drop = enrichment.indexOf('drop function public.match_candidates();');
    const create = enrichment.indexOf('create function public.match_candidates()');
    expect(drop).toBeGreaterThan(0);
    expect(create).toBeGreaterThan(drop);

    const final = lastFunctionDefinition(allSql, 'match_candidates');
    const earlier = lastFunctionDefinition(followups, 'match_candidates');
    expect(enrichment).toContain(final);
    expect(returnColumns(final)).toEqual([...returnColumns(earlier), 'can_act boolean']);
    // Every earlier select item is still selected, in order, and can_act comes after them.
    expect(selectedColumns(final)).toContain(selectedColumns(earlier));
    expect(selectedColumns(final)).toMatch(
      /\n\s+concat\(o\.website, o\.donate_url\) ~ '.+' as can_act$/,
    );
    expect(fromWhere(final)).toBe(fromWhere(earlier));
    expect(final).toMatch(/\nlanguage sql\nstable\nsecurity definer\nset search_path = public\n/);
  });

  it('adds filing_removed, empty for every row that exists, and leaves it to the guard', () => {
    expect(enrichment).toMatch(/add column filing_removed text\[\] not null default '\{\}';/);
    expect(enrichment).toMatch(/comment on column public\.organizations\.filing_removed is/);
    expect(MEMBER_EDITABLE_ORGANIZATION_COLUMNS).not.toContain('filing_removed');
    const guard = lastFunctionDefinition(allSql, 'organizations_guard_member_update');
    expect(guard.match(/editable text\[\] := array\[([\s\S]*?)\];/)?.[1]).not.toContain(
      "'filing_removed'",
    );
  });

  it('adds filing_removed to the organization types, optional until the migration is applied', () => {
    const organizations = typesSource.slice(
      typesSource.indexOf('      organizations: {'),
      typesSource.indexOf('      policy_positions: {'),
    );
    const row = organizations.slice(
      organizations.indexOf('Row: {'),
      organizations.indexOf('Insert: {'),
    );
    const update = organizations.slice(organizations.indexOf('Update: {'));
    expect(row).toMatch(/\n {10}filing_removed\?: string\[\];/);
    expect(update).toMatch(/\n {10}filing_removed\?: string\[\];/);
    const bySlug = typesSource.slice(
      typesSource.indexOf('organization_by_slug: {'),
      typesSource.indexOf('SetofOptions', typesSource.indexOf('organization_by_slug: {')),
    );
    expect(bySlug).toMatch(/\n {10}filing_removed\?: string\[\];/);
  });

  it('marks a removal in the trigger only when the statement left the source alone', () => {
    const fn = lastFunctionDefinition(allSql, 'organizations_sources_follow_edits');
    expect(fn).toMatch(
      /foreach v_field in array array\['mission', 'description', 'website', 'donate_url'\] loop/,
    );
    expect(fn).toMatch(
      /v_new -> \(v_field \|\| '_source'\) is not distinct from v_old -> \(v_field \|\| '_source'\)/,
    );
    expect(fn).toMatch(/new\.filing_removed := array_append\(new\.filing_removed, v_field\);/);
  });

  it('reads cause_areas as a set in the trigger, and restores updated_at for a look alone', () => {
    const fn = lastFunctionDefinition(allSql, 'organizations_sources_follow_edits');
    expect(fn).toMatch(
      /not \(new\.cause_areas @> old\.cause_areas and new\.cause_areas <@ old\.cause_areas\)/,
    );
    expect(fn).not.toMatch(/new\.cause_areas is distinct from old\.cause_areas/);
    expect(fn).toMatch(
      /v_not_edits constant text\[\] := array\['filings_checked_at', 'updated_at', 'search_tsv'\];/,
    );
    expect(fn).toMatch(/new\.updated_at := old\.updated_at;/);
    // Triggers fire in name order. The guard has to see the row before filing_removed changes, and
    // organizations_set_updated_at has to have run for the restored value to be the one that stays.
    const inFiringOrder = [
      ...allSql.matchAll(/create trigger (\w+)\s+before update on public\.organizations\b/g),
    ]
      .map((m) => m[1])
      .sort();
    const order = (name: string) => inFiringOrder.indexOf(name);
    expect(order('organizations_set_updated_at')).toBeGreaterThanOrEqual(0);
    expect(order('organizations_guard_member_update')).toBeGreaterThanOrEqual(0);
    const followEdits = order('organizations_sources_follow_edits');
    expect(followEdits).toBeGreaterThan(order('organizations_set_updated_at'));
    expect(followEdits).toBeGreaterThan(order('organizations_guard_member_update'));
  });

  it('gives apply_filing_enrichment what it needs to compare and to clear, for the service role only', () => {
    const fn = lastFunctionDefinition(allSql, 'apply_filing_enrichment');
    expect(fn).toMatch(
      /p_expected_vector jsonb default null,\n {2}p_expected_cause_areas text\[\] default null,\n {2}p_clear text\[\] default '\{\}'\n\)/,
    );
    expect(fn).toMatch(/and not v_field = any\(v_org\.filing_removed\)/);
    expect(fn).toMatch(/and v_org\.cause_areas @> p_expected_cause_areas/);
    expect(fn).toMatch(/and v_org\.cause_areas <@ p_expected_cause_areas/);
    expect(fn).toMatch(/v_written := v_written \|\| \('cleared:' \|\| v_field\);/);
    const signature = 'public.apply_filing_enrichment(uuid, jsonb, jsonb, text[], text[])';
    expect(enrichment).toContain(`revoke execute on function ${signature} from public;`);
    expect(enrichment).toContain(
      `revoke execute on function ${signature} from anon, authenticated;`,
    );
    expect(enrichment).toContain(`grant execute on function ${signature} to service_role;`);
  });

  it('declares the arguments apply_filing_enrichment takes', () => {
    const declared = typesSource.slice(
      typesSource.indexOf('      apply_filing_enrichment: {'),
      typesSource.indexOf('Returns: string[];', typesSource.indexOf('apply_filing_enrichment: {')),
    );
    expect(declared).toMatch(/p_expected_cause_areas\?: string\[\];/);
    expect(declared).toMatch(/p_clear\?: string\[\];/);
  });

  it('leaves the grants on claim_email_domain_matches to the file that set them', () => {
    expect(statements).toMatch(
      /create or replace function public\.claim_email_domain_matches\(org_id uuid\)/,
    );
    expect(statements).not.toMatch(
      /(grant|revoke) execute on function public\.claim_email_domain_matches/,
    );
  });

  it('runs the recreated match_candidates for the service role only', () => {
    const create = enrichment.indexOf('create function public.match_candidates()');
    const grants = enrichment.slice(create);
    expect(grants).toMatch(/revoke execute on function public\.match_candidates\(\) from public;/);
    expect(grants).toMatch(
      /revoke execute on function public\.match_candidates\(\) from anon, authenticated;/,
    );
    expect(grants).toMatch(
      /grant execute on function public\.match_candidates\(\) to service_role;/,
    );
    expect(statements).not.toMatch(
      /grant execute on function public\.match_candidates\(\) to [^;]*\b(anon|authenticated)\b/,
    );
  });
});

describe('database.types.ts', () => {
  it('declares rss_feeds.last_modified and the verified column match_candidates returns (20261028000400)', () => {
    const feeds = typesSource.slice(
      typesSource.indexOf('      rss_feeds: {'),
      typesSource.indexOf('      settings: {'),
    );
    const row = feeds.slice(feeds.indexOf('Row: {'), feeds.indexOf('Insert: {'));
    const insert = feeds.slice(feeds.indexOf('Insert: {'), feeds.indexOf('Update: {'));
    const update = feeds.slice(feeds.indexOf('Update: {'));
    expect(row).toMatch(/\n {10}last_modified: string \| null;/);
    expect(insert).toMatch(/\n {10}last_modified\?: string \| null;/);
    expect(update).toMatch(/\n {10}last_modified\?: string \| null;/);

    const candidates = typesSource.slice(
      typesSource.indexOf('      match_candidates: {'),
      typesSource.indexOf('}[];', typesSource.indexOf('      match_candidates: {')),
    );
    const declared = [...candidates.matchAll(/\n {10}(\w+): /g)].map((m) => m[1]);
    const final = lastFunctionDefinition(allSql, 'match_candidates');
    const list = final.match(/returns table \(\n([\s\S]*?)\n\)/)?.[1] ?? '';
    const returned = [...list.matchAll(/^\s+(\w+) /gm)].map((m) => m[1]);
    expect(declared).toEqual(returned);
    expect(candidates).toMatch(/\n {10}verified: boolean;/);
  });

  it('declares the integration columns: required in Row once every row builder sets them, optional in Insert and Update', () => {
    const block = (from: string, to: string) =>
      typesSource.slice(
        typesSource.indexOf(from),
        typesSource.indexOf(to, typesSource.indexOf(from)),
      );
    const organizations = block('      organizations: {', '      policy_positions: {');
    const news = block('      news_items: {', '      org_claims: {');
    const quiz = block('      quiz_results: {', '      rss_feeds: {');
    // moderated and shown_count stay optional in Row until the News, home and Donor Match test
    // rows set them; the organizations columns are required now.
    const expectations: Array<[string, string, string, '' | '[?]?']> = [
      [organizations, 'admin_hidden', 'boolean', ''],
      [organizations, 'merged_into', 'string \\| null', ''],
      [news, 'moderated', 'boolean', '[?]?'],
      [quiz, 'shown_count', 'number \\| null', '[?]?'],
    ];
    for (const [source, column, type, rowOptional] of expectations) {
      const row = source.slice(source.indexOf('Row: {'), source.indexOf('Insert: {'));
      const insert = source.slice(source.indexOf('Insert: {'), source.indexOf('Update: {'));
      const update = source.slice(source.indexOf('Update: {'));
      expect(row, `${column} in Row`).toMatch(
        new RegExp(`\\n          ${column}${rowOptional}: ${type};`),
      );
      expect(insert, `${column} in Insert`).toMatch(
        new RegExp(`\\n          ${column}\\?: ${type};`),
      );
      expect(update, `${column} in Update`).toMatch(
        new RegExp(`\\n          ${column}\\?: ${type};`),
      );
    }
    expect(organizations).toMatch(/foreignKeyName: 'organizations_merged_into_fkey';/);
    const bySlug = block('organization_by_slug: {', 'SetofOptions');
    expect(bySlug).toMatch(/\n          admin_hidden: boolean;/);
    expect(bySlug).toMatch(/\n          merged_into: string \| null;/);
    const search = block('search_organizations: {', 'settings_get: {');
    expect(search).toMatch(/\n          cities\?: string\[\];/);
    expect(search).toMatch(/\n          updated_at: string;\n          total_count: number;/);
  });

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

  it('inserts the three founding partners with source manual and every founding flag', () => {
    expect(seedSql).toContain("'770406042'");
    expect(seedSql).toContain("'392204612'");
    expect(seedSql).toContain("'208615264'");
    expect(seedSql).toContain("'new-west-symphony-association-thousand-oaks'");
    expect(seedSql).toContain("'startup-ventura-ventura'");
    expect(seedSql).toContain("'serra-cross-conservancy-ventura'");
    // Three value lists end with the source column set to 'manual'; comments are not counted.
    expect((seedSql.match(/,\n  'manual'\n\)/g) ?? []).length).toBe(3);
    expect((seedSql.match(/on conflict \(ein\) do nothing;/g) ?? []).length).toBe(3);
    expect(seedSql).toMatch(
      /update public\.organizations\s+set\s+founding_partner = true,\s+featured = true,\s+verified = true,\s+donor_match_eligible = true,\s+countywide = true\s+where ein in \('770406042', '392204612'\)/,
    );
    expect(seedSql).toMatch(
      /update public\.organizations\s+set\s+founding_partner = true,\s+featured = true,\s+verified = true,\s+donor_match_eligible = true,\s+website = 'https:\/\/serracrosspark\.com',\s+countywide = false,\s+cities_served = array\['Ventura'\],\s+source = 'manual'\s+where ein = '208615264';/,
    );
  });

  it('seeds Serra Cross Conservancy with the October 2026 IRS facts and its website', () => {
    const start = seedSql.indexOf("'208615264',");
    const end = seedSql.indexOf('on conflict (ein) do nothing;', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const values = seedSql
      .slice(start, seedSql.indexOf("'{", start))
      .split(',\n')
      .map((value) => value.trim());
    expect(values).toEqual([
      "'208615264'",
      "'serra-cross-conservancy-ventura'",
      "'Serra Cross Conservancy'",
      "'PO Box 48'",
      "'Ventura'",
      "'CA'",
      "'93002-0048'",
      "'Ventura'",
      "'https://serracrosspark.com'",
      "'A80'",
      "array['arts_culture']",
      "'03'",
      "'15'",
      '0',
      "'Small organization'",
      '2007',
      "'active'",
      'true',
      'true',
      'true',
      'true',
      '',
    ]);
  });

  it('seeds a comped founding membership with unlimited posts for all three partners', () => {
    expect(seedSql).toMatch(
      /insert into public\.memberships \(org_id, tier, status, featured_addon, posts_per_year\)\s+select o\.id, 'founding', 'comped', true, null\s+from public\.organizations o\s+where o\.ein in \('770406042', '392204612', '208615264'\)\s+on conflict \(org_id\) do nothing;/,
    );
  });

  it('stores NTEE codes as the IRS file writes them and marks the open items [CONFIRM]', () => {
    expect(seedSql).toContain("'A680'");
    expect(seedSql).toContain("'S20'");
    expect(seedSql).toContain("'A80'");
    expect(seedSql).toMatch(/\[CONFIRM\] EIN and website with Luke/);
  });

  it('gives each founding partner a match_vector with all 21 dimension keys', () => {
    const vectors = [...seedSql.matchAll(/'(\{[\s\S]*?\})'::jsonb/g)].map((m) => JSON.parse(m[1]));
    expect(vectors).toHaveLength(3);
    for (const vector of vectors) {
      expect(Object.keys(vector).sort()).toEqual([...DIMENSION_KEYS].sort());
      for (const value of Object.values(vector)) {
        expect(typeof value).toBe('number');
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
    const [newWest, startupVentura, serraCross] = vectors;
    expect(newWest['cause.arts_culture']).toBe(1);
    expect(newWest['size.established']).toBe(1);
    expect(newWest['size.small']).toBe(0);
    expect(startupVentura['cause.economic_opportunity']).toBe(1);
    expect(startupVentura['size.small']).toBe(1);
    expect(startupVentura['size.established']).toBe(0);
    // Serra Cross Conservancy's IRS seed (A80, a Form 990-N filer, so small).
    expect(serraCross['cause.arts_culture']).toBe(1);
    expect(serraCross['horizon.build']).toBe(0.8);
    expect(serraCross['size.small']).toBe(1);
    expect(serraCross['size.established']).toBe(0);
  });

  it('keeps Serra Cross Conservancy off countywide, serving Ventura only', () => {
    const start = seedSql.indexOf("'208615264',");
    const insert = seedSql.slice(start, seedSql.indexOf('on conflict (ein) do nothing;', start));
    expect(insert).toMatch(/\}'::jsonb,\n {2}array\['Ventura'\],\n {2}false,\n {2}'manual'\n\)/);
    // The two SPEC 6.4 partners are the only rows the countywide = true update names.
    const countywideUpdates = [
      ...seedSql.matchAll(/countywide = true\s+where ein in \(([^)]*)\)/g),
    ];
    expect(countywideUpdates.map((m) => m[1])).toEqual(["'770406042', '392204612'"]);
    expect(seedSql).toMatch(/countywide = false,\s+cities_served = array\['Ventura'\],/);
  });

  it('lists all ten cities for New West Symphony and Startup Ventura only', () => {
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
