// Scenario checks for the row level security, guard triggers and functions in supabase/migrations,
// run as the real roles the way PostgREST and the Storage API run them: inside a transaction,
// set local role anon, authenticated or service_role, and request.jwt.claims set to a JSON object
// with sub and role. Every scenario rolls back, so each starts from the same base data.
//
//   node rls.mjs             run every scenario, print PASS or FAIL per check, exit 1 on a failure
//   node rls.mjs --verbose   also print the detail of passing checks

import { readFileSync } from 'node:fs';
import { buildDatabase, describeError, SEED_PATH } from './lib.mjs';

const VERBOSE = process.argv.includes('--verbose');

const { db, failures } = await buildDatabase({ log: () => {} });
if (failures.length > 0) {
  for (const f of failures) console.log(`FAIL  ${f.file}\n${f.error}`);
  console.log('The migrations do not apply; run node run.mjs for details.');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const results = [];
let currentScenario = '';

function check(name, ok, detail = '') {
  results.push({ scenario: currentScenario, name, ok: Boolean(ok), detail });
}

function claimsFor(role, user) {
  if (role === 'anon') return { role: 'anon' };
  if (role === 'service_role') return { role: 'service_role' };
  return { sub: user.id, role: 'authenticated', aud: 'authenticated', email: user.email };
}

/** What PostgREST and the Storage API do at the start of every request. */
async function setRequest(role, user = null) {
  await db.query(
    `select set_config('search_path', 'public, extensions', true),
            set_config('request.jwt.claims', $1, true)`,
    [JSON.stringify(claimsFor(role, user))],
  );
  await db.exec(`set local role ${role}`);
}

/** Run fn as role inside a transaction that is always rolled back. */
async function scenario(title, role, user, fn) {
  currentScenario = title;
  await db.exec('begin');
  try {
    await setRequest(role, user);
    await fn();
  } catch (error) {
    check('scenario ran without an unexpected error', false, describeError(error));
  } finally {
    await db.exec('rollback');
  }
}

async function q(sql, params = []) {
  return (await db.query(sql, params)).rows;
}

/** One statement under a savepoint: { ok, rows } or { ok: false, error }. */
async function attempt(sql, params = []) {
  await db.exec('savepoint attempt');
  try {
    const result = await db.query(sql, params);
    await db.exec('release savepoint attempt');
    return { ok: true, rows: result.rows, affected: result.affectedRows ?? result.rows.length };
  } catch (error) {
    await db.exec('rollback to savepoint attempt');
    return { ok: false, error };
  }
}

function errText(r) {
  if (r.ok) return `no error (${r.affected} row(s))`;
  return `${r.error.code ?? ''} ${r.error.message}`.trim();
}

function sameSet(actual, expected) {
  const a = [...new Set(actual)].sort();
  const e = [...new Set(expected)].sort();
  return a.length === e.length && a.every((v, i) => v === e[i]);
}

// ---------------------------------------------------------------------------
// Base data, written once and committed
// ---------------------------------------------------------------------------

const uid = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const oid = (n) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`;
const nid = (n) => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`;
const pid = (n) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;

const U = {
  A: { id: uid(1), email: 'director@oxnardfoodshare.org' },
  ADMIN: { id: uid(2), email: 'admin@vcnonprofits.org' },
  C: { id: uid(3), email: 'coach@simisoccer.org' },
  D: { id: uid(4), email: 'chair@fillmorearts.org' },
  E: { id: uid(5), email: 'lead@moorparkseniors.org' },
  DONOR: { id: uid(6), email: 'donor@example.com' },
  OTHER: { id: uid(7), email: 'other@example.com' },
  P: { id: uid(8), email: 'trustee@camarillofamily.org' },
};

const O = {
  A: oid(1), // active, verified, claimed by U.A, membership active monthly
  B: oid(2), // active, unverified, no membership
  R: oid(3), // revoked
  H: oid(4), // admin hidden
  P: oid(5), // private foundation, donor_match_eligible false, member U.P
  U: oid(6), // active, unverified, member U.C, membership active
  D: oid(7), // past_due for 20 days with the Featured add-on, member U.D
  E: oid(8), // past_due for 3 days with the Featured add-on, member U.E
  F: oid(9), // active with the Featured add-on
  G: oid(10), // canceled with the Featured add-on
  C: oid(11), // admin Featured comp, no membership
  N: oid(12), // active membership without the add-on
  X: oid(13), // active, eligible, no match_vector
  M: oid(14), // merged into A (admin_hidden and merged_into)
};

const VECTOR = JSON.stringify({ 'cause.basic_needs': 1, 'giving.money': 1, 'horizon.relief': 0.9 });

// The founding partners seed.sql writes, by EIN. Serra Cross Conservancy (Luke, October 28, 2026)
// serves Ventura only and is not countywide.
const NEW_WEST_EIN = '770406042';
const STARTUP_VENTURA_EIN = '392204612';
const SERRA_CROSS_EIN = '208615264';
const FOUNDING_EINS = [NEW_WEST_EIN, STARTUP_VENTURA_EIN, SERRA_CROSS_EIN];
const TEN_CITIES = [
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

// What the News tab's compose form writes beside the headline (src/app/dashboard/news/actions.ts):
// the body, the excerpt excerptFromMarkdown makes from it and a cause area label. A member story
// without them is refused by news_items_guard_member_columns (20261028000300).
const STORY_COLUMNS = 'body, excerpt, category';
const STORY_VALUES = `'Body.', 'Body.', 'Food, housing and crisis'`;

async function seedBaseData() {
  // GoTrue writes auth.users as its own admin role with no JWT; the trigger makes the profiles.
  for (const user of Object.values(U)) {
    await db.query(
      `insert into auth.users (id, email, aud, role, raw_user_meta_data, created_at)
       values ($1, $2, 'authenticated', 'authenticated', '{}'::jsonb, now())`,
      [user.id, user.email],
    );
  }

  await db.exec('begin');
  await setRequest('service_role');
  const orgs = [
    // id, ein, slug, name, city_normalized, irs_status, verified, admin_hidden, eligible, vector, featured_comped, causes
    [
      O.A,
      '100000001',
      'oxnard-food-share-oxnard',
      'Oxnard Food Share',
      'Oxnard',
      'active',
      true,
      false,
      true,
      VECTOR,
      false,
      ['basic_needs'],
    ],
    [
      O.B,
      '100000002',
      'ojai-valley-land-trust-ojai',
      'Ojai Valley Land Trust',
      'Ojai Valley',
      'active',
      false,
      false,
      true,
      VECTOR,
      false,
      ['environment'],
    ],
    [
      O.R,
      '100000003',
      'revoked-example-society-ventura',
      'Revoked Example Society',
      'Ventura',
      'revoked',
      false,
      false,
      true,
      VECTOR,
      false,
      ['basic_needs'],
    ],
    [
      O.H,
      '100000004',
      'hidden-example-club-ventura',
      'Hidden Example Club',
      'Ventura',
      'active',
      false,
      true,
      true,
      VECTOR,
      false,
      ['basic_needs'],
    ],
    [
      O.P,
      '100000005',
      'camarillo-family-foundation-camarillo',
      'Camarillo Family Foundation',
      'Camarillo',
      'active',
      true,
      false,
      false,
      VECTOR,
      false,
      [],
    ],
    [
      O.U,
      '100000006',
      'simi-valley-youth-soccer-simi-valley',
      'Simi Valley Youth Soccer',
      'Simi Valley',
      'active',
      false,
      false,
      true,
      VECTOR,
      false,
      ['youth'],
    ],
    [
      O.D,
      '100000007',
      'fillmore-arts-council-fillmore',
      'Fillmore Arts Council',
      'Fillmore',
      'active',
      true,
      false,
      true,
      VECTOR,
      false,
      ['arts_culture'],
    ],
    [
      O.E,
      '100000008',
      'moorpark-seniors-network-moorpark',
      'Moorpark Seniors Network',
      'Moorpark',
      'active',
      true,
      false,
      true,
      VECTOR,
      false,
      ['seniors'],
    ],
    [
      O.F,
      '100000009',
      'port-hueneme-harbor-cleanup-port-hueneme',
      'Port Hueneme Harbor Cleanup',
      'Port Hueneme',
      'active',
      true,
      false,
      true,
      VECTOR,
      false,
      ['environment'],
    ],
    [
      O.G,
      '100000010',
      'santa-paula-library-friends-santa-paula',
      'Santa Paula Library Friends',
      'Santa Paula',
      'active',
      true,
      false,
      true,
      VECTOR,
      false,
      ['education'],
    ],
    [
      O.C,
      '100000011',
      'thousand-oaks-community-theater-thousand-oaks',
      'Thousand Oaks Community Theater',
      'Thousand Oaks',
      'active',
      false,
      false,
      true,
      VECTOR,
      true,
      ['arts_culture'],
    ],
    [
      O.N,
      '100000012',
      'newbury-park-tutors-newbury-park',
      'Newbury Park Tutors',
      'Newbury Park (Thousand Oaks)',
      'active',
      true,
      false,
      true,
      VECTOR,
      false,
      ['education'],
    ],
    [
      O.X,
      '100000013',
      'ventura-no-vector-ventura',
      'Ventura No Vector Group',
      'Ventura',
      'active',
      false,
      false,
      true,
      null,
      false,
      [],
    ],
    [
      O.M,
      '100000014',
      'oxnard-food-share-duplicate-oxnard',
      'Oxnard Food Share Duplicate',
      'Oxnard',
      'active',
      false,
      true,
      true,
      VECTOR,
      false,
      ['basic_needs'],
    ],
  ];
  for (const [
    id,
    ein,
    slug,
    name,
    city,
    status,
    verified,
    hidden,
    eligible,
    vector,
    comped,
    causes,
  ] of orgs) {
    await db.query(
      `insert into public.organizations
         (id, ein, slug, name, city, state, city_normalized, irs_status, verified, admin_hidden,
          donor_match_eligible, match_vector, featured_comped, cause_areas, website, source)
       values ($1, $2, $3, $4, $5, 'CA', $5, $6, $7, $8, $9, $10::jsonb, $11, $12, 'https://example.org', 'irs_bmf')`,
      [id, ein, slug, name, city, status, verified, hidden, eligible, vector, comped, causes],
    );
  }
  await db.query(`update public.organizations set merged_into = $1 where id = $2`, [O.A, O.M]);
  // Paging set: eleven organizations that all match the word "harbor", five with the same name.
  for (let i = 0; i < 11; i += 1) {
    const name =
      i < 5 ? 'Harbor Twin Society' : `Harbor Paging Group ${String(i).padStart(2, '0')}`;
    await db.query(
      `insert into public.organizations (id, ein, slug, name, city_normalized, irs_status, source)
       values ($1, $2, $3, $4, 'Ventura', 'active', 'irs_bmf')`,
      [oid(100 + i), `2000000${String(i).padStart(2, '0')}`, `harbor-${i}`, name],
    );
  }

  // Members, the admin and their organizations. claimed_by follows an approved claim.
  const members = [
    [U.A, 'member', O.A],
    [U.ADMIN, 'admin', null],
    [U.C, 'member', O.U],
    [U.D, 'member', O.D],
    [U.E, 'member', O.E],
    [U.P, 'member', O.P],
  ];
  for (const [user, role, org] of members) {
    await db.query(
      `update public.profiles set role = $2, org_id = $3, full_name = 'Test' where id = $1`,
      [user.id, role, org],
    );
    if (org)
      await db.query(`update public.organizations set claimed_by = $1 where id = $2`, [
        user.id,
        org,
      ]);
  }

  // Memberships.
  const memberships = [
    // org, tier, status, featured_addon, posts_per_year, current_period_end, status_changed_at
    [
      O.A,
      'monthly',
      'active',
      false,
      12,
      `now() + interval '200 days'`,
      `now() - interval '165 days'`,
    ],
    [
      O.U,
      'monthly',
      'active',
      false,
      12,
      `now() + interval '200 days'`,
      `now() - interval '165 days'`,
    ],
    [
      O.D,
      'monthly',
      'past_due',
      true,
      12,
      `now() + interval '340 days'`,
      `now() - interval '20 days'`,
    ],
    [
      O.E,
      'weekly',
      'past_due',
      true,
      52,
      `now() + interval '360 days'`,
      `now() - interval '3 days'`,
    ],
    [
      O.F,
      'monthly',
      'active',
      true,
      12,
      `now() + interval '100 days'`,
      `now() - interval '265 days'`,
    ],
    [
      O.G,
      'monthly',
      'canceled',
      true,
      12,
      `now() - interval '10 days'`,
      `now() - interval '10 days'`,
    ],
    [
      O.N,
      'monthly',
      'active',
      false,
      12,
      `now() + interval '100 days'`,
      `now() - interval '265 days'`,
    ],
  ];
  for (const [org, tier, status, addon, posts, end, changed] of memberships) {
    await db.query(
      `insert into public.memberships
         (org_id, tier, status, featured_addon, posts_per_year, current_period_end, status_changed_at)
       values ($1, $2, $3, $4, $5, ${end}, ${changed})`,
      [org, tier, status, addon, posts],
    );
  }

  // News.
  const news = [
    // id, org, slug, status, source, published_at sql, moderated, featured
    [
      nid(1),
      O.A,
      'published-story',
      'published',
      'member',
      `now() - interval '1 day'`,
      false,
      false,
    ],
    [nid(2), O.A, 'draft-story', 'draft', 'member', 'null', false, false],
    [
      nid(3),
      O.A,
      'scheduled-story',
      'published',
      'member',
      `now() + interval '3 days'`,
      false,
      false,
    ],
    [
      nid(4),
      O.A,
      'moderated-story',
      'published',
      'member',
      `now() - interval '2 days'`,
      true,
      false,
    ],
    [
      nid(5),
      O.H,
      'hidden-org-story',
      'published',
      'member',
      `now() - interval '1 day'`,
      false,
      false,
    ],
    [
      nid(6),
      O.R,
      'revoked-org-story',
      'published',
      'rss',
      `now() - interval '1 day'`,
      false,
      false,
    ],
    [
      nid(7),
      null,
      'coalition-story',
      'published',
      'coalition',
      `now() - interval '4 days'`,
      false,
      true,
    ],
    [
      nid(8),
      O.A,
      'member-hidden-story',
      'hidden',
      'member',
      `now() - interval '5 days'`,
      false,
      false,
    ],
    [
      nid(9),
      O.M,
      'merged-org-story',
      'published',
      'member',
      `now() - interval '1 day'`,
      false,
      false,
    ],
  ];
  for (const [id, org, slug, status, source, at, moderated, featured] of news) {
    await db.query(
      `insert into public.news_items (id, org_id, slug, headline, excerpt, body, status, source, published_at, moderated, featured, external, url, rss_guid)
       values ($1, $2, $3, $3, 'Excerpt.', 'Body.', $4, $5, ${at}, $6, $7, $8, $9, $10)`,
      [
        id,
        org,
        slug,
        status,
        source,
        moderated,
        featured,
        source === 'rss',
        source === 'rss' ? 'https://example.org/story' : null,
        source === 'rss' ? 'guid-1' : null,
      ],
    );
  }

  // Policy positions and a sign-on.
  await db.query(
    `insert into public.policy_positions (id, slug, title, summary, position_md, evidence_md, ask_md, status)
     values ($1, 'published-position', 'Published position', 'Summary.', 'P.', 'E.', 'A.', 'published'),
            ($2, 'draft-position', 'Draft position', 'Summary.', 'P.', 'E.', 'A.', 'draft')`,
    [pid(1), pid(2)],
  );
  await db.query(`insert into public.sign_ons (position_id, org_id) values ($1, $2)`, [
    pid(1),
    O.F,
  ]);

  // Settings beyond the seed: generated stats, a Stripe idempotency row and an admin-only key.
  await db.query(
    `insert into public.settings (key, value) values
       ('stats.organizations', '{"value": 3855, "source": "Source: IRS EO BMF, October 2026."}'::jsonb),
       ('stripe.event.evt_123', '{"state": "done"}'::jsonb),
       ('admin.secret_note', '"not for the public"'::jsonb)`,
  );

  // A quiz result.
  await db.query(
    `insert into public.quiz_results (id, answers, question_bank_version, result_org_ids, featured_org_ids, email)
     values ('55555555-5555-4555-8555-000000000001', '{"q1":"county"}'::jsonb, 1, array[$1::uuid], '{}', 'donor@example.com')`,
    [O.A],
  );

  // Storage objects already present: one logo for organization B, one claim document for the donor.
  await db.query(
    `insert into storage.objects (bucket_id, name, owner, metadata) values
       ('logos', $1, null, '{"mimetype": "image/png"}'::jsonb),
       ('claim-evidence', $2, $3, '{"mimetype": "application/pdf"}'::jsonb)`,
    [`${O.B}/logo.png`, `${U.DONOR.id}/${O.B}/1761600000000-letter.pdf`, U.DONOR.id],
  );
  await db.exec('commit');
}

try {
  await seedBaseData();
} catch (error) {
  console.log(`Base data could not be written:\n${describeError(error)}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

const ALL_ORGS = Object.values(O);
const ALL_NEWS = Array.from({ length: 9 }, (_, i) => nid(i + 1));

await scenario('anon sees only active organizations no admin hid', 'anon', null, async () => {
  const rows = await q(`select id from public.organizations where id = any($1::uuid[])`, [
    ALL_ORGS,
  ]);
  const seen = rows.map((r) => r.id);
  check('revoked organization is not visible', !seen.includes(O.R));
  check('admin-hidden organization is not visible', !seen.includes(O.H));
  check('merged organization is not visible', !seen.includes(O.M));
  check(
    'active organizations are visible',
    seen.includes(O.A) && seen.includes(O.B) && seen.includes(O.P),
  );
  const bySlugHidden = await q(
    `select id from public.organization_by_slug('hidden-example-club-ventura')`,
  );
  const bySlugRevoked = await q(
    `select id from public.organization_by_slug('revoked-example-society-ventura')`,
  );
  const bySlugActive = await q(
    `select id from public.organization_by_slug('oxnard-food-share-oxnard')`,
  );
  check('organization_by_slug: hidden is a 404', bySlugHidden.length === 0);
  check('organization_by_slug: revoked is a 404', bySlugRevoked.length === 0);
  check('organization_by_slug: active is found', bySlugActive.length === 1);
  const write = await attempt(
    `update public.organizations set name = 'Defaced' where id = $1 returning id`,
    [O.A],
  );
  check('anon cannot update an organization', !write.ok || write.rows.length === 0, errText(write));
  const ins = await attempt(
    `insert into public.organizations (ein, slug, name) values ('999999999', 'x', 'X') returning id`,
  );
  check('anon cannot insert an organization', !ins.ok, errText(ins));
});

await scenario('anon sees only published, due, unmoderated news', 'anon', null, async () => {
  const rows = await q(`select id, slug from public.news_items where id = any($1::uuid[])`, [
    ALL_NEWS,
  ]);
  const slugs = rows.map((r) => r.slug);
  check('published member story is visible', slugs.includes('published-story'));
  check('coalition story is visible', slugs.includes('coalition-story'));
  check('draft is not visible', !slugs.includes('draft-story'));
  check('scheduled story is not visible before its time', !slugs.includes('scheduled-story'));
  check('moderated story is not visible', !slugs.includes('moderated-story'));
  check('member-hidden story is not visible', !slugs.includes('member-hidden-story'));
  check(
    'story from an admin-hidden organization is not visible',
    !slugs.includes('hidden-org-story'),
    `visible: ${slugs.join(', ')}`,
  );
  check(
    'story from a merged organization is not visible',
    !slugs.includes('merged-org-story'),
    `visible: ${slugs.join(', ')}`,
  );
  check(
    'story from a revoked organization is not visible',
    !slugs.includes('revoked-org-story'),
    `visible: ${slugs.join(', ')}`,
  );
  const ins = await attempt(
    `insert into public.news_items (org_id, slug, headline, source, status) values ($1, 'anon', 'Anon', 'member', 'published')`,
    [O.A],
  );
  check('anon cannot post news', !ins.ok, errText(ins));
});

await scenario(
  'member edits only the member-editable columns of their own organization',
  'authenticated',
  U.A,
  async () => {
    const own = await attempt(
      `update public.organizations
        set mission = 'We feed Oxnard.', description = 'Longer.', website = 'https://oxnardfoodshare.org',
            phone = '805-555-0100', donate_url = 'https://oxnardfoodshare.org/give',
            logo_path = $2, cause_areas = array['basic_needs', 'health'],
            cities_served = array['Oxnard'], countywide = false, match_vector = $3::jsonb
      where id = $1 returning id, mission`,
      [O.A, `${O.A}/logo.png`, VECTOR],
    );
    check(
      'member updates the editable columns of their own organization',
      own.ok && own.rows.length === 1,
      errText(own),
    );
    const other = await attempt(
      `update public.organizations set mission = 'Taken over' where id = $1 returning id`,
      [O.B],
    );
    check(
      'member cannot update another organization (no row matches)',
      other.ok && other.rows.length === 0,
      errText(other),
    );
    const otherHidden = await attempt(
      `update public.organizations set mission = 'Taken over' where id = $1 returning id`,
      [O.H],
    );
    check(
      'member cannot update a hidden organization',
      otherHidden.ok && otherHidden.rows.length === 0,
      errText(otherHidden),
    );
    const name = await attempt(`update public.organizations set name = 'Renamed' where id = $1`, [
      O.A,
    ]);
    check(
      'member cannot rename their organization (IRS column)',
      !name.ok && name.error.code === '42501',
      errText(name),
    );
    const del = await attempt(`delete from public.organizations where id = $1 returning id`, [O.A]);
    check(
      'member cannot delete their organization',
      !del.ok || del.rows.length === 0,
      errText(del),
    );
  },
);

await scenario(
  'member cannot set the admin, claim and Featured columns',
  'authenticated',
  U.A,
  async () => {
    const cases = [
      ['verified', 'false'],
      ['featured', 'true'],
      ['featured_comped', 'true'],
      ['founding_partner', 'true'],
      ['claimed_by', `'${U.OTHER.id}'`],
      ['admin_hidden', 'true'],
      ['merged_into', `'${O.B}'`],
      ['verified_at', 'now()'],
      ['irs_status', `'unknown'`],
      ['revenue_amount', '1000000'],
      ['ein', `'100000099'`],
      ['slug', `'new-slug'`],
    ];
    for (const [column, value] of cases) {
      const r = await attempt(
        `update public.organizations set ${column} = ${value} where id = $1`,
        [O.A],
      );
      check(
        `member cannot set organizations.${column}`,
        !r.ok && r.error.code === '42501',
        errText(r),
      );
    }
    const mod = await attempt(
      `update public.news_items set moderated = true where id = $1 returning id`,
      [nid(1)],
    );
    check(
      'member cannot set news_items.moderated on their story',
      !mod.ok && mod.error.code === '42501',
      errText(mod),
    );
    const unmod = await attempt(
      `update public.news_items set moderated = false where id = $1 returning id`,
      [nid(4)],
    );
    check(
      'member cannot clear moderated on a moderated story',
      !unmod.ok || unmod.rows.length === 0,
      errText(unmod),
    );
    const delMod = await attempt(`delete from public.news_items where id = $1 returning id`, [
      nid(4),
    ]);
    check(
      'member cannot delete a moderated story',
      delMod.ok && delMod.rows.length === 0,
      errText(delMod),
    );
    const insMod = await attempt(
      `insert into public.news_items (org_id, slug, headline, ${STORY_COLUMNS}, source, status, published_at, moderated)
     values ($1, 'mod-insert', 'X', ${STORY_VALUES}, 'member', 'draft', null, true)`,
      [O.A],
    );
    check(
      'member cannot insert a story with moderated set',
      !insMod.ok && insMod.error.code === '42501',
      errText(insMod),
    );
    const feat = await attempt(
      `insert into public.news_items (org_id, slug, headline, ${STORY_COLUMNS}, source, status, featured) values ($1, 'feat', 'X', ${STORY_VALUES}, 'member', 'draft', true)`,
      [O.A],
    );
    check('member cannot insert a featured story', !feat.ok, errText(feat));
    const coal = await attempt(
      `insert into public.news_items (org_id, slug, headline, ${STORY_COLUMNS}, source, status) values ($1, 'coal', 'X', ${STORY_VALUES}, 'coalition', 'draft')`,
      [O.A],
    );
    check('member cannot insert a coalition story', !coal.ok, errText(coal));
    const otherOrg = await attempt(
      `insert into public.news_items (org_id, slug, headline, ${STORY_COLUMNS}, source, status) values ($1, 'other', 'X', ${STORY_VALUES}, 'member', 'draft')`,
      [O.F],
    );
    check('member cannot post for another organization', !otherOrg.ok, errText(otherOrg));
    const optOut = await attempt(
      `update public.organizations set donor_match_eligible = false where id = $1 returning id`,
      [O.A],
    );
    check(
      'member can opt their organization out of Donor Match',
      optOut.ok && optOut.rows.length === 1,
      errText(optOut),
    );
  },
);

await scenario(
  'member of a private foundation cannot opt it into Donor Match',
  'authenticated',
  U.P,
  async () => {
    const r = await attempt(
      `update public.organizations set donor_match_eligible = true where id = $1 returning id`,
      [O.P],
    );
    check(
      'donor_match_eligible false (set by the import or an admin) cannot be turned on by a member',
      !r.ok && r.error.code === '42501',
      errText(r),
    );
  },
);

await scenario(
  'member cannot change their own role, organization or email',
  'authenticated',
  U.A,
  async () => {
    const role = await attempt(`update public.profiles set role = 'admin' where id = $1`, [U.A.id]);
    check(
      'member cannot make themselves admin',
      !role.ok && role.error.code === '42501',
      errText(role),
    );
    const org = await attempt(`update public.profiles set org_id = $2 where id = $1`, [
      U.A.id,
      O.B,
    ]);
    check(
      'member cannot move to another organization',
      !org.ok && org.error.code === '42501',
      errText(org),
    );
    const email = await attempt(
      `update public.profiles set email = 'x@ojaivalleylandtrust.org' where id = $1`,
      [U.A.id],
    );
    check(
      'member cannot change profiles.email',
      !email.ok && email.error.code === '42501',
      errText(email),
    );
    const name = await attempt(
      `update public.profiles set full_name = 'Ana Ruiz' where id = $1 returning id`,
      [U.A.id],
    );
    check('member can change their full name', name.ok && name.rows.length === 1, errText(name));
    const other = await attempt(
      `update public.profiles set full_name = 'X' where id = $1 returning id`,
      [U.DONOR.id],
    );
    check(
      'member cannot edit another profile',
      other.ok && other.rows.length === 0,
      errText(other),
    );
    const read = await q(`select id from public.profiles`);
    check(
      'member reads only their own profile',
      read.length === 1 && read[0].id === U.A.id,
      JSON.stringify(read),
    );
    const ins = await attempt(`insert into public.profiles (id, role) values ($1, 'admin')`, [
      U.OTHER.id,
    ]);
    check('member cannot insert a profile', !ins.ok, errText(ins));
  },
);

await scenario('donor cannot promote themselves', 'authenticated', U.DONOR, async () => {
  const role = await attempt(
    `update public.profiles set role = 'member', org_id = $2 where id = $1`,
    [U.DONOR.id, O.B],
  );
  check('donor cannot set role and org_id', !role.ok && role.error.code === '42501', errText(role));
  const claim = await attempt(
    `insert into public.org_claims (org_id, user_id, status, method) values ($1, $2, 'approved', 'email_domain')`,
    [O.B, U.DONOR.id],
  );
  check('donor cannot insert an approved claim', !claim.ok, errText(claim));
  const pending = await attempt(
    `insert into public.org_claims (org_id, user_id, status, method, evidence_path) values ($1, $2, 'pending', 'document', $3) returning id`,
    [O.B, U.DONOR.id, `${U.DONOR.id}/${O.B}/1761600000000-letter.pdf`],
  );
  check('donor can insert a pending claim', pending.ok, errText(pending));
  const second = await attempt(
    `insert into public.org_claims (org_id, user_id, status, method, evidence_path) values ($1, $2, 'pending', 'document', $3)`,
    [O.B, U.DONOR.id, `${U.DONOR.id}/${O.B}/1761600000001-resolution.pdf`],
  );
  check(
    'a second open claim on the same organization is refused',
    !second.ok && second.error.code === '23505',
    errText(second),
  );
  const borrowed = await attempt(
    `insert into public.org_claims (org_id, user_id, status, method, evidence_path) values ($1, $2, 'pending', 'document', $3)`,
    [O.U, U.DONOR.id, `${U.OTHER.id}/${O.U}/1761600000000-letter.pdf`],
  );
  check(
    "a claim cannot point at a document in someone else's folder",
    !borrowed.ok && borrowed.error.code === '42501',
    errText(borrowed),
  );
  const ms = await q(`select org_id from public.memberships`);
  check('donor reads no memberships', ms.length === 0, JSON.stringify(ms));
});

await scenario(
  'posting quota: n+1th post refused, drafts not counted',
  'authenticated',
  U.A,
  async () => {
    const limit = 12;
    const used0 = Number((await q(`select public.news_quota_used($1) as n`, [O.A]))[0].n);
    check(
      'news_quota_used counts published, scheduled, moderated and hidden stories, not drafts',
      used0 === 4,
      `used ${used0}`,
    );
    for (let i = 0; i < 3; i += 1) {
      const d = await attempt(
        `insert into public.news_items (org_id, slug, headline, ${STORY_COLUMNS}, source, status) values ($1, $2, 'Draft', ${STORY_VALUES}, 'member', 'draft')`,
        [O.A, `quota-draft-${i}`],
      );
      if (!d.ok) check(`draft ${i} inserts`, false, errText(d));
    }
    const used1 = Number((await q(`select public.news_quota_used($1) as n`, [O.A]))[0].n);
    check('drafts do not count', used1 === used0, `used ${used1}`);
    let refusedAt = null;
    for (let i = used1; i < limit + 1; i += 1) {
      const r = await attempt(
        `insert into public.news_items (org_id, slug, headline, ${STORY_COLUMNS}, source, status, published_at)
       values ($1, $2, 'Story', ${STORY_VALUES}, 'member', 'published', now())`,
        [O.A, `quota-${i}`],
      );
      if (!r.ok) {
        refusedAt = { i, error: errText(r) };
        break;
      }
    }
    check(
      `post number ${limit + 1} is refused with the quota message`,
      refusedAt &&
        refusedAt.i === limit &&
        /12 posts for the membership year/.test(refusedAt.error),
      JSON.stringify(refusedAt),
    );
    const draft = await attempt(
      `insert into public.news_items (org_id, slug, headline, ${STORY_COLUMNS}, source, status) values ($1, 'after-quota-draft', 'Draft', ${STORY_VALUES}, 'member', 'draft') returning id`,
      [O.A],
    );
    check('a draft still saves at the quota', draft.ok, errText(draft));
    const publish = await attempt(
      `update public.news_items set status = 'published', published_at = now() where id = $1 returning id`,
      [draft.ok ? draft.rows[0].id : nid(2)],
    );
    check(
      'publishing a draft at the quota is refused',
      !publish.ok && /posts for the membership year/.test(publish.error.message),
      errText(publish),
    );
    const hide = await attempt(
      `update public.news_items set status = 'hidden' where id = $1 returning id`,
      [nid(1)],
    );
    check(
      'a member can still hide a published story at the quota',
      hide.ok && hide.rows.length === 1,
      errText(hide),
    );
  },
);

await scenario(
  'posting quota cannot be stepped around through published_at',
  'authenticated',
  U.A,
  async () => {
    // At 4 of 12 used. Each of these would leave news_quota_used unchanged if the date were taken as given.
    const tries = [
      ['no published_at', 'null'],
      ['backdated to 2001', `'2001-01-01'::timestamptz`],
      ['scheduled past the membership year', `now() + interval '300 days'`],
    ];
    for (const [label, at] of tries) {
      let accepted = 0;
      for (let i = 0; i < 14; i += 1) {
        const r = await attempt(
          `insert into public.news_items (org_id, slug, headline, ${STORY_COLUMNS}, source, status, published_at)
         values ($1, $2, 'Story', ${STORY_VALUES}, 'member', 'published', ${at})`,
          [O.A, `bypass-${label.replace(/\W+/g, '-')}-${i}`],
        );
        if (r.ok) accepted += 1;
        else break;
      }
      check(
        `quota holds for stories with ${label}`,
        accepted <= 8,
        `${accepted} of 14 accepted with 8 posts left`,
      );
      await db.exec(`delete from public.news_items where slug like 'bypass-%'`);
    }
    // Re-dating a published story out of the year must not free a slot.
    const redate = await attempt(
      `update public.news_items set published_at = '2001-01-01' where id = $1 returning id`,
      [nid(1)],
    );
    const after = Number((await q(`select public.news_quota_used($1) as n`, [O.A]))[0].n);
    check(
      'a member cannot re-date a published story out of the count',
      !redate.ok || after === 4,
      `${errText(redate)}; used ${after}`,
    );
  },
);

await scenario(
  'the dashboard News flows still work under the quota guard',
  'authenticated',
  U.A,
  async () => {
    // composeNews: publish now, schedule, save a draft (src/app/dashboard/news/actions.ts).
    const now = await attempt(
      `insert into public.news_items (org_id, slug, headline, body, excerpt, category, source, external, featured, status, published_at)
     values ($1, 'compose-now', 'Now', 'Body.', 'Body.', 'Food, housing and crisis', 'member', false, false, 'published', now()) returning published_at <= now() as due`,
      [O.A],
    );
    check('publish now is accepted and due', now.ok && now.rows[0].due === true, errText(now));
    const later = await attempt(
      `insert into public.news_items (org_id, slug, headline, ${STORY_COLUMNS}, source, status, published_at)
     values ($1, 'compose-later', 'Later', ${STORY_VALUES}, 'member', 'published', '2027-03-01T17:00:00Z') returning published_at`,
      [O.A],
    );
    check(
      'a scheduled story keeps its date',
      later.ok && new Date(later.rows[0].published_at).toISOString() === '2027-03-01T17:00:00.000Z',
      later.ok ? String(later.rows[0].published_at) : errText(later),
    );
    // publishDraft: draft to published with published_at now.
    const publish = await attempt(
      `update public.news_items set status = 'published', published_at = now()
      where id = $1 and org_id = $2 and source = 'member' and status = 'draft' and moderated = false returning id`,
      [nid(2), O.A],
    );
    check(
      'publishing a draft below the quota is accepted',
      publish.ok && publish.rows.length === 1,
      errText(publish),
    );
    // setNewsStatus: hide then unhide, published_at untouched.
    const hide = await attempt(
      `update public.news_items set status = 'hidden' where id = $1 and status = 'published' returning id`,
      [nid(1)],
    );
    const unhide = await attempt(
      `update public.news_items set status = 'published' where id = $1 and status = 'hidden' returning id`,
      [nid(1)],
    );
    check(
      'hide and unhide keep working',
      hide.ok && unhide.ok && unhide.rows.length === 1,
      `${errText(hide)}; ${errText(unhide)}`,
    );
    const toDraft = await attempt(
      `update public.news_items set status = 'draft' where id = $1 returning id`,
      [nid(3)],
    );
    check(
      'a member can move a scheduled story back to draft',
      toDraft.ok && toDraft.rows.length === 1,
      errText(toDraft),
    );
    // deleteDraft.
    const del = await attempt(
      `delete from public.news_items where id = $1 and status = 'draft' returning id`,
      [nid(3)],
    );
    check('a member deletes their draft', del.ok && del.rows.length === 1, errText(del));
  },
);

await scenario(
  'a hidden profile takes its stories off the public feed, not off the dashboard',
  'service_role',
  null,
  async () => {
    await q(`update public.organizations set admin_hidden = true where id = $1`, [O.A]);
    await setRequest('authenticated', U.A);
    const own = await q(
      `select slug from public.news_items where org_id = $1 and slug = 'published-story'`,
      [O.A],
    );
    check('the member still reads their own story', own.length === 1);
    await setRequest('authenticated', U.DONOR);
    const donor = await q(`select slug from public.news_items where org_id = $1`, [O.A]);
    check('a signed-in donor does not', donor.length === 0, JSON.stringify(donor));
    await setRequest('anon');
    const anon = await q(`select slug from public.news_items where org_id = $1`, [O.A]);
    check('anon does not', anon.length === 0, JSON.stringify(anon));
    const coalition = await q(`select slug from public.news_items where org_id is null`);
    check('coalition stories stay public', coalition.length === 1);
  },
);

await scenario(
  'past_due beyond 14 days cannot post; within the grace can',
  'authenticated',
  U.D,
  async () => {
    const r = await attempt(
      `insert into public.news_items (org_id, slug, headline, ${STORY_COLUMNS}, source, status, published_at) values ($1, 'late', 'Late', ${STORY_VALUES}, 'member', 'published', now())`,
      [O.D],
    );
    check('past_due for 20 days: post refused', !r.ok && r.error.code === '42501', errText(r));
    const d = await attempt(
      `insert into public.news_items (org_id, slug, headline, ${STORY_COLUMNS}, source, status) values ($1, 'late-draft', 'Late', ${STORY_VALUES}, 'member', 'draft')`,
      [O.D],
    );
    check(
      'past_due for 20 days: even a draft is refused (policy requires good standing)',
      !d.ok,
      errText(d),
    );
    await setRequest('authenticated', U.E);
    const e = await attempt(
      `insert into public.news_items (org_id, slug, headline, ${STORY_COLUMNS}, source, status, published_at) values ($1, 'grace', 'Grace', ${STORY_VALUES}, 'member', 'published', now()) returning id`,
      [O.E],
    );
    check('past_due for 3 days: post accepted', e.ok, errText(e));
  },
);

await scenario(
  'can_sign_on: a verified member signs, an unverified one cannot',
  'authenticated',
  U.A,
  async () => {
    const can = (await q(`select public.can_sign_on($1) as ok`, [O.A]))[0].ok;
    check('can_sign_on is true for a verified member', can === true);
    const sign = await attempt(
      `insert into public.sign_ons (position_id, org_id, signed_by) values ($1, $2, $3) returning id`,
      [pid(1), O.A, U.A.id],
    );
    check('verified member signs a published position', sign.ok, errText(sign));
    const repeat = await attempt(
      `insert into public.sign_ons (position_id, org_id, signed_by) values ($1, $2, $3)`,
      [pid(1), O.A, U.A.id],
    );
    check(
      'a repeat sign-on is a unique violation',
      !repeat.ok && repeat.error.code === '23505',
      errText(repeat),
    );
    const draft = await attempt(
      `insert into public.sign_ons (position_id, org_id, signed_by) values ($1, $2, $3)`,
      [pid(2), O.A, U.A.id],
    );
    check('a draft position cannot be signed', !draft.ok, errText(draft));
    const forOther = await attempt(
      `insert into public.sign_ons (position_id, org_id, signed_by) values ($1, $2, $3)`,
      [pid(1), O.F, U.A.id],
    );
    check('a member cannot sign for another organization', !forOther.ok, errText(forOther));
    const asOther = await attempt(
      `insert into public.sign_ons (position_id, org_id, signed_by) values ($1, $2, $3)`,
      [pid(1), O.A, U.ADMIN.id],
    );
    check('signed_by cannot name someone else', !asOther.ok, errText(asOther));
    await setRequest('authenticated', U.C);
    const cannot = (await q(`select public.can_sign_on($1) as ok`, [O.U]))[0].ok;
    check('can_sign_on is false for an unverified organization', cannot === false);
    const refused = await attempt(
      `insert into public.sign_ons (position_id, org_id, signed_by) values ($1, $2, $3)`,
      [pid(1), O.U, U.C.id],
    );
    check(
      'unverified member is refused',
      !refused.ok && refused.error.code === '42501',
      errText(refused),
    );
    await setRequest('anon');
    const count = Number((await q(`select public.sign_on_count($1) as n`, [pid(1)]))[0].n);
    check('anon reads the sign-on count', count === 2, `count ${count}`);
  },
);

await scenario('quiz_results has no public read or write', 'anon', null, async () => {
  const rows = await q(`select id from public.quiz_results`);
  check('anon reads no quiz results', rows.length === 0, `${rows.length} rows`);
  const ins = await attempt(
    `insert into public.quiz_results (answers, question_bank_version, result_org_ids, featured_org_ids) values ('{}', 1, array[$1::uuid], array[$1::uuid])`,
    [O.A],
  );
  check('anon cannot write a quiz result', !ins.ok, errText(ins));
  await setRequest('authenticated', U.DONOR);
  const donorRows = await q(`select id from public.quiz_results`);
  check(
    'a signed-in donor reads no quiz results',
    donorRows.length === 0,
    `${donorRows.length} rows`,
  );
  await setRequest('authenticated', U.ADMIN);
  const adminRows = await q(`select id from public.quiz_results`);
  check('an admin reads quiz results', adminRows.length === 1, `${adminRows.length} rows`);
});

await scenario(
  'settings_get returns only match., stats. and featured. keys',
  'anon',
  null,
  async () => {
    const rows = await q(
      `select key from public.settings_get(array['match.results_count', 'featured.cap_per_cause', 'stats.organizations', 'stripe.event.evt_123', 'admin.secret_note'])`,
    );
    const keys = rows.map((r) => r.key);
    check(
      'only the three public prefixes come back',
      sameSet(keys, ['match.results_count', 'featured.cap_per_cause', 'stats.organizations']),
      keys.join(', '),
    );
    const table = await q(`select key from public.settings`);
    check('anon reads nothing from the settings table', table.length === 0, `${table.length} rows`);
    await setRequest('authenticated', U.A);
    const memberTable = await q(`select key from public.settings`);
    check(
      'a member reads nothing from the settings table',
      memberTable.length === 0,
      `${memberTable.length} rows`,
    );
  },
);

await scenario('search_organizations: name, EIN, cities, paging', 'anon', null, async () => {
  const search = async (args) => {
    const sql = `select id, name, total_count from public.search_organizations(${Object.keys(args)
      .map((k, i) => `${k} => $${i + 1}`)
      .join(', ')})`;
    return q(sql, Object.values(args));
  };
  const byName = await search({ q: 'food share' });
  check(
    'finds by name',
    byName.some((r) => r.id === O.A),
    byName.map((r) => r.name).join(', '),
  );
  check('leaves out the merged duplicate', !byName.some((r) => r.id === O.M));
  const fuzzy = await search({ q: 'Oxnrd Food Shar' });
  check(
    'trigram fallback finds a misspelled name',
    fuzzy.some((r) => r.id === O.A),
    fuzzy.map((r) => r.name).join(', '),
  );
  const ein = await search({ q: '100000001' });
  check(
    'finds by EIN without the dash',
    ein.length === 1 && ein[0].id === O.A,
    JSON.stringify(ein),
  );
  const einDash = await search({ q: '10-0000001' });
  check(
    'finds by EIN with the dash',
    einDash.length >= 1 && einDash[0].id === O.A,
    JSON.stringify(einDash),
  );
  const hiddenEin = await search({ q: '100000004' });
  check(
    'an admin-hidden organization is not found by EIN',
    hiddenEin.length === 0,
    JSON.stringify(hiddenEin),
  );
  const revokedEin = await search({ q: '100000003' });
  check(
    'a revoked organization is not found by EIN',
    revokedEin.length === 0,
    JSON.stringify(revokedEin),
  );
  const places = ['Thousand Oaks', 'Newbury Park (Thousand Oaks)', 'Westlake Village'];
  const cities = await search({ cities: places, per_page: 100 });
  const expectedCities = (
    await q(`select id from public.organizations where city_normalized = any($1::text[])`, [places])
  ).map((r) => r.id);
  check(
    'cities filter returns every place a city option covers and nothing else',
    sameSet(
      cities.map((r) => r.id),
      expectedCities,
    ) &&
      cities.some((r) => r.id === O.C) &&
      cities.some((r) => r.id === O.N),
    cities.map((r) => r.name).join(', '),
  );
  const cityOne = await search({ city: 'Ojai Valley' });
  check(
    'single city still filters',
    sameSet(
      cityOne.map((r) => r.id),
      [O.B],
    ),
    cityOne.map((r) => r.name).join(', '),
  );
  const both = await search({ city: 'Ojai Valley', cities: ['Oxnard'] });
  check(
    'city and cities together match either',
    sameSet(
      both.map((r) => r.id),
      [O.A, O.B],
    ),
    both.map((r) => r.name).join(', '),
  );
  const causes = await search({ causes: ['environment'], per_page: 100 });
  check(
    'cause filter',
    sameSet(
      causes.map((r) => r.id),
      [O.B, O.F],
    ),
    causes.map((r) => r.name).join(', '),
  );
  const verified = await search({ verified_only: true, per_page: 100 });
  check(
    'verified only',
    verified.every(
      (r) =>
        [O.A, O.P, O.D, O.E, O.F, O.G, O.N].includes(r.id) ||
        r.name.includes('Symphony') ||
        r.name === 'Startup Ventura' ||
        r.name === 'Serra Cross Conservancy',
    ),
    verified.map((r) => r.name).join(', '),
  );
  // Paging over a set with five identical names: pages must neither overlap nor skip.
  const total = Number((await search({ q: 'harbor', per_page: 3 }))[0]?.total_count ?? 0);
  const seen = [];
  for (let page = 1; page <= Math.ceil(total / 3) + 1; page += 1) {
    const rows = await search({ q: 'harbor', page, per_page: 3 });
    seen.push(...rows.map((r) => r.id));
  }
  check(
    'pages do not overlap',
    new Set(seen).size === seen.length,
    `${seen.length} ids, ${new Set(seen).size} distinct`,
  );
  check(
    'pages cover the whole result',
    new Set(seen).size === total && total >= 11,
    `total ${total}, covered ${new Set(seen).size}`,
  );
  const empty = await search({});
  const visible = Number((await q(`select count(*) as n from public.organizations`))[0].n);
  check(
    'an empty search lists the first 24 public organizations with the public total',
    empty.length === Math.min(24, visible) && Number(empty[0].total_count) === visible,
    `${empty.length} rows, total ${empty[0]?.total_count}, public ${visible}`,
  );
  const past = await search({ q: 'harbor', page: 99, per_page: 3 });
  check('a page past the end is empty', past.length === 0);
  for (const odd of ['the', 'a', "'", 'food & (', '"oxnard food"', '-food', 'or', '%', '\\']) {
    const r = await attempt(`select count(*) from public.search_organizations(q => $1)`, [odd]);
    check(`search does not error on ${JSON.stringify(odd)}`, r.ok, errText(r));
  }
  const noCities = await search({ cities: [], per_page: 100 });
  check(
    'an empty cities list does not filter',
    noCities.length === Math.min(100, visible),
    `${noCities.length} rows`,
  );
  const clamp = await attempt(
    `select count(*) as n from public.search_organizations(per_page => 1000, page => -3)`,
  );
  check(
    'per_page is capped at 100 and page at 1',
    clamp.ok && Number(clamp.rows[0].n) === Math.min(100, visible),
    errText(clamp),
  );
});

await scenario(
  'match_candidates excludes hidden and ineligible organizations',
  'service_role',
  null,
  async () => {
    const rows = await q(`select id, featured_active from public.match_candidates()`);
    const ids = rows.map((r) => r.id);
    check('admin-hidden organization excluded', !ids.includes(O.H));
    check('merged organization excluded', !ids.includes(O.M));
    check('revoked organization excluded', !ids.includes(O.R));
    check('donor_match_eligible false excluded', !ids.includes(O.P));
    check('organization without a vector excluded', !ids.includes(O.X));
    check('eligible organization included', ids.includes(O.A) && ids.includes(O.F));
    const active = Object.fromEntries(rows.map((r) => [r.id, r.featured_active]));
    check('featured_active: add-on in good standing', active[O.F] === true && active[O.E] === true);
    check('featured_active: comp', active[O.C] === true);
    check(
      'featured_active: add-on past the grace or canceled',
      active[O.D] === false && active[O.G] === false,
    );
    check('featured_active: no add-on', active[O.A] === false && active[O.N] === false);
  },
);

await scenario(
  'match_candidates returns each founding partner with its reach (seed.sql)',
  'service_role',
  null,
  async () => {
    const rows = await q(
      `select o.ein, c.featured_active, c.founding_partner, c.countywide, c.cities_served
       from public.match_candidates() c
       join public.organizations o on o.id = c.id
       where o.ein = any ($1)`,
      [FOUNDING_EINS],
    );
    const byEin = Object.fromEntries(rows.map((r) => [r.ein, r]));
    check(
      'all three founding partners are Donor Match candidates',
      sameSet(Object.keys(byEin), FOUNDING_EINS),
      Object.keys(byEin).join(', '),
    );
    check(
      'every founding partner is featured_active',
      FOUNDING_EINS.every((ein) => byEin[ein]?.featured_active === true),
      JSON.stringify(rows.map((r) => [r.ein, r.featured_active])),
    );
    const serra = byEin[SERRA_CROSS_EIN];
    check(
      'Serra Cross Conservancy is featured_active and a founding partner',
      serra?.featured_active === true && serra?.founding_partner === true,
      JSON.stringify(serra),
    );
    check(
      'Serra Cross Conservancy is not countywide and serves Ventura only',
      serra?.countywide === false &&
        Array.isArray(serra?.cities_served) &&
        serra.cities_served.length === 1 &&
        serra.cities_served[0] === 'Ventura',
      JSON.stringify(serra),
    );
    check(
      'New West Symphony and Startup Ventura stay countywide with all ten cities',
      [NEW_WEST_EIN, STARTUP_VENTURA_EIN].every(
        (ein) =>
          byEin[ein]?.countywide === true &&
          JSON.stringify(byEin[ein]?.cities_served) === JSON.stringify(TEN_CITIES),
      ),
      JSON.stringify(rows.map((r) => [r.ein, r.countywide, r.cities_served])),
    );
  },
);

await scenario(
  'match_candidates returns verified with every candidate (20261028000400)',
  'service_role',
  null,
  async () => {
    const rows = await q(
      `select c.id, c.verified, o.verified as stored, o.ein
       from public.match_candidates() c
       join public.organizations o on o.id = c.id`,
    );
    const verified = Object.fromEntries(rows.map((r) => [r.id, r.verified]));
    check(
      'a verified organization comes back verified true',
      verified[O.A] === true && verified[O.F] === true,
      `A ${verified[O.A]}, F ${verified[O.F]}`,
    );
    check(
      'an unverified organization comes back verified false',
      verified[O.B] === false && verified[O.U] === false && verified[O.C] === false,
      `B ${verified[O.B]}, U ${verified[O.U]}, C ${verified[O.C]}`,
    );
    const byEin = Object.fromEntries(rows.map((r) => [r.ein, r.verified]));
    check(
      'the founding partners come back verified, as seed.sql writes them',
      FOUNDING_EINS.every((ein) => byEin[ein] === true),
      FOUNDING_EINS.map((ein) => `${ein} ${byEin[ein]}`).join(', '),
    );
    check(
      'verified is a boolean on every row and matches organizations.verified',
      rows.length > 0 &&
        rows.every((r) => typeof r.verified === 'boolean' && r.verified === r.stored),
      `${rows.length} rows`,
    );

    // A claim approval is seen at once: the function reads the column, not a copy.
    await q(`update public.organizations set verified = true where id = $1`, [O.B]);
    const after = await q(`select verified from public.match_candidates() where id = $1`, [O.B]);
    check(
      'an organization verified later comes back verified true',
      after.length === 1 && after[0].verified === true,
      JSON.stringify(after),
    );

    // Recreating the function kept its grant to the service role alone.
    const grants = await q(
      `select r.rolname, has_function_privilege(r.oid, 'public.match_candidates()', 'execute') as can
       from pg_roles r
       where r.rolname in ('anon', 'authenticated', 'service_role')`,
    );
    const can = Object.fromEntries(grants.map((g) => [g.rolname, g.can]));
    check(
      'only the service role may execute the recreated match_candidates()',
      can.service_role === true && can.anon === false && can.authenticated === false,
      JSON.stringify(can),
    );
    const definer = await q(
      `select p.prosecdef, p.proconfig from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'match_candidates'`,
    );
    check(
      'match_candidates() is still one security definer function with search_path public',
      definer.length === 1 &&
        definer[0].prosecdef === true &&
        (definer[0].proconfig ?? []).includes('search_path=public'),
      JSON.stringify(definer),
    );

    await setRequest('authenticated', U.A);
    const member = await attempt(`select count(*) from public.match_candidates()`);
    check(
      'a signed-in member cannot execute match_candidates()',
      !member.ok && member.error.code === '42501',
      errText(member),
    );
  },
);

await scenario(
  'reconcile_featured derives organizations.featured (SPEC 8.2)',
  'service_role',
  null,
  async () => {
    // Start from a drifted state: everything Featured.
    await q(`update public.organizations set featured = true`);
    const changed = Number((await q(`select public.reconcile_featured() as n`))[0].n);
    const rows = await q(`select id, ein, featured from public.organizations`);
    const f = Object.fromEntries(rows.map((r) => [r.id, r.featured]));
    const byEin = Object.fromEntries(rows.map((r) => [r.ein, r.featured]));
    check(
      'founding partners stay Featured',
      byEin[NEW_WEST_EIN] === true && byEin[STARTUP_VENTURA_EIN] === true,
    );
    check(
      'Serra Cross Conservancy, a founding partner that is not countywide, stays Featured',
      byEin[SERRA_CROSS_EIN] === true,
      `${byEin[SERRA_CROSS_EIN]}`,
    );
    check('admin comp is Featured', f[O.C] === true);
    check('active add-on is Featured', f[O.F] === true);
    check('past_due add-on inside the 14 day grace is Featured', f[O.E] === true);
    check('past_due add-on outside the grace is not Featured', f[O.D] === false);
    check('canceled add-on is not Featured', f[O.G] === false);
    check(
      'active membership without the add-on is not Featured',
      f[O.N] === false && f[O.A] === false,
    );
    check('no membership is not Featured', f[O.B] === false);
    check('reconcile_featured reports the changed rows', changed > 0, `changed ${changed}`);
    const again = Number((await q(`select public.reconcile_featured() as n`))[0].n);
    check('a second run changes nothing', again === 0, `changed ${again}`);
  },
);

await scenario(
  'seed.sql turns the IRS row for Serra Cross Conservancy into a Ventura-only founding partner',
  'service_role',
  null,
  async () => {
    // The live database before October 28, 2026: the IRS import's row, not Featured, no
    // membership, and a vector tuned since, which a seed run must keep.
    const [before] = await q(`select id, match_vector from public.organizations where ein = $1`, [
      SERRA_CROSS_EIN,
    ]);
    const tuned = { ...before.match_vector, 'cause.environment': 0.6 };
    await q(
      `update public.organizations
       set founding_partner = false, featured = false, verified = false, website = null,
           countywide = false, cities_served = '{}', source = 'irs_bmf', match_vector = $2::jsonb
       where id = $1`,
      [before.id, JSON.stringify(tuned)],
    );
    await q(`delete from public.memberships where org_id = $1`, [before.id]);

    // seed.sql runs as the database owner, as psql or the SQL editor runs it. Twice, as it may be.
    await db.exec('reset role');
    const seedSql = readFileSync(SEED_PATH, 'utf8');
    await db.exec(seedSql);
    await db.exec(seedSql);
    await setRequest('service_role');

    const [row] = await q(
      `select founding_partner, featured, verified, donor_match_eligible, website, countywide,
              cities_served, source, match_vector
       from public.organizations where id = $1`,
      [before.id],
    );
    check(
      'the seed sets every founding flag on the existing row',
      row.founding_partner === true &&
        row.featured === true &&
        row.verified === true &&
        row.donor_match_eligible === true,
      JSON.stringify(row),
    );
    check(
      'the seed sets its website, Ventura-only reach and source manual',
      row.website === 'https://serracrosspark.com' &&
        row.countywide === false &&
        JSON.stringify(row.cities_served) === JSON.stringify(['Ventura']) &&
        row.source === 'manual',
      JSON.stringify(row),
    );
    check(
      'the seed keeps the tuned vector',
      JSON.stringify(row.match_vector) === JSON.stringify(tuned),
      JSON.stringify(row.match_vector),
    );
    const memberships = await q(
      `select tier, status, featured_addon, posts_per_year from public.memberships where org_id = $1`,
      [before.id],
    );
    check(
      'the seed gives it one comped founding membership with the Featured add-on and unlimited posts',
      memberships.length === 1 &&
        memberships[0].tier === 'founding' &&
        memberships[0].status === 'comped' &&
        memberships[0].featured_addon === true &&
        memberships[0].posts_per_year === null,
      JSON.stringify(memberships),
    );

    await q(`select public.reconcile_featured()`);
    const [candidate] = await q(
      `select featured_active, countywide, cities_served from public.match_candidates() where id = $1`,
      [before.id],
    );
    const [afterReconcile] = await q(`select featured from public.organizations where id = $1`, [
      before.id,
    ]);
    check(
      'reconcile_featured keeps it Featured and match_candidates shows it featured_active, Ventura only',
      afterReconcile.featured === true &&
        candidate?.featured_active === true &&
        candidate?.countywide === false &&
        JSON.stringify(candidate?.cities_served) === JSON.stringify(['Ventura']),
      JSON.stringify({ afterReconcile, candidate }),
    );
  },
);

await scenario('only the service role runs the server-only functions', 'anon', null, async () => {
  const tries = [
    ['reconcile_featured()', `select public.reconcile_featured()`],
    ['match_candidates()', `select count(*) from public.match_candidates()`],
    ['news_quota_used(uuid)', `select public.news_quota_used('${O.A}')`],
    ['membership_in_good_standing(uuid)', `select public.membership_in_good_standing('${O.A}')`],
    ['featured_membership_active(uuid)', `select public.featured_membership_active('${O.F}')`],
  ];
  for (const [fn, sql] of tries) {
    const r = await attempt(sql);
    check(`anon cannot execute ${fn}`, !r.ok && r.error.code === '42501', errText(r));
  }
  await setRequest('authenticated', U.DONOR);
  for (const [fn, sql] of tries.slice(0, 2)) {
    const r = await attempt(sql);
    check(`a signed-in donor cannot execute ${fn}`, !r.ok && r.error.code === '42501', errText(r));
  }
  await setRequest('anon');
  const pub = await attempt(`select public.settings_get(array['match.results_count'])`);
  check('anon still executes settings_get', pub.ok, errText(pub));
  const search = await attempt(`select * from public.search_organizations('food')`);
  check('anon still executes search_organizations', search.ok, errText(search));
});

await scenario(
  'storage: logos by organization folder, claim evidence by claimant',
  'authenticated',
  U.A,
  async () => {
    const own = await attempt(
      `insert into storage.objects (bucket_id, name, owner, metadata) values ('logos', $1, $2, '{}') returning id`,
      [`${O.A}/logo.png`, U.A.id],
    );
    check('member writes logos/<own org id>/logo.png', own.ok, errText(own));
    const upsert = await attempt(
      `insert into storage.objects (bucket_id, name, owner, metadata) values ('logos', $1, $2, '{}')
     on conflict (bucket_id, name) do update set metadata = excluded.metadata, updated_at = now() returning id`,
      [`${O.A}/logo.png`, U.A.id],
    );
    check('member upserts their own logo', upsert.ok, errText(upsert));
    const other = await attempt(
      `insert into storage.objects (bucket_id, name, owner, metadata) values ('logos', $1, $2, '{}')`,
      [`${O.B}/logo2.png`, U.A.id],
    );
    check(
      "member cannot write another organization's folder",
      !other.ok && other.error.code === '42501',
      errText(other),
    );
    const root = await attempt(
      `insert into storage.objects (bucket_id, name, owner, metadata) values ('logos', 'logo.png', $1, '{}')`,
      [U.A.id],
    );
    check('member cannot write the bucket root', !root.ok, errText(root));
    const overwrite = await attempt(
      `update storage.objects set metadata = '{"x":1}' where bucket_id = 'logos' and name = $1 returning id`,
      [`${O.B}/logo.png`],
    );
    check(
      "member cannot overwrite another organization's logo",
      overwrite.ok && overwrite.rows.length === 0,
      errText(overwrite),
    );
    const remove = await attempt(
      `delete from storage.objects where bucket_id = 'logos' and name = $1 returning id`,
      [`${O.B}/logo.png`],
    );
    check(
      "member cannot delete another organization's logo",
      remove.ok && remove.rows.length === 0,
      errText(remove),
    );
    const evidence = await q(`select name from storage.objects where bucket_id = 'claim-evidence'`);
    check(
      "member cannot read someone else's claim evidence",
      evidence.length === 0,
      JSON.stringify(evidence),
    );

    await setRequest('anon');
    const anonLogos = await q(`select name from storage.objects where bucket_id = 'logos'`);
    check('anon reads logos', anonLogos.length === 2, JSON.stringify(anonLogos));
    const anonEvidence = await q(
      `select name from storage.objects where bucket_id = 'claim-evidence'`,
    );
    check('anon reads no claim evidence', anonEvidence.length === 0);
    const anonWrite = await attempt(
      `insert into storage.objects (bucket_id, name) values ('logos', $1)`,
      [`${O.A}/x.png`],
    );
    check('anon cannot upload a logo', !anonWrite.ok, errText(anonWrite));

    await setRequest('authenticated', U.DONOR);
    const mine = await q(`select name from storage.objects where bucket_id = 'claim-evidence'`);
    check('claimant reads their own claim evidence', mine.length === 1, JSON.stringify(mine));
    const up = await attempt(
      `insert into storage.objects (bucket_id, name, owner, metadata) values ('claim-evidence', $1, $2, '{}') returning id`,
      [`${U.DONOR.id}/${O.B}/1761600000001-resolution.pdf`, U.DONOR.id],
    );
    check('claimant uploads under their own folder', up.ok, errText(up));
    const elsewhere = await attempt(
      `insert into storage.objects (bucket_id, name, owner, metadata) values ('claim-evidence', $1, $2, '{}')`,
      [`${U.OTHER.id}/${O.B}/1761600000002-letter.pdf`, U.DONOR.id],
    );
    check(
      "claimant cannot upload into someone else's folder",
      !elsewhere.ok && elsewhere.error.code === '42501',
      errText(elsewhere),
    );
    const donorLogo = await attempt(
      `insert into storage.objects (bucket_id, name) values ('logos', $1)`,
      [`${O.B}/x.png`],
    );
    check('a donor with no organization cannot upload a logo', !donorLogo.ok, errText(donorLogo));

    await setRequest('authenticated', U.OTHER);
    const notMine = await q(`select name from storage.objects where bucket_id = 'claim-evidence'`);
    check(
      "another person cannot read the claimant's evidence",
      notMine.length === 0,
      JSON.stringify(notMine),
    );

    await setRequest('authenticated', U.ADMIN);
    const adminEvidence = await q(
      `select name from storage.objects where bucket_id = 'claim-evidence'`,
    );
    check(
      'admin reads every claim document',
      adminEvidence.length === 2,
      JSON.stringify(adminEvidence),
    );
    const adminLogo = await attempt(
      `insert into storage.objects (bucket_id, name, owner, metadata) values ('logos', $1, $2, '{}') returning id`,
      [`${O.B}/admin.png`, U.ADMIN.id],
    );
    check('admin writes any logo folder', adminLogo.ok, errText(adminLogo));
  },
);

await scenario('member reads and admin writes memberships', 'authenticated', U.A, async () => {
  const own = await q(`select org_id from public.memberships`);
  check(
    'member reads only their own membership',
    own.length === 1 && own[0].org_id === O.A,
    JSON.stringify(own),
  );
  const write = await attempt(
    `update public.memberships set posts_per_year = null where org_id = $1 returning id`,
    [O.A],
  );
  check(
    'member cannot change their membership',
    write.ok && write.rows.length === 0,
    errText(write),
  );
  const ins = await attempt(
    `insert into public.memberships (org_id, tier, status, featured_addon) values ($1, 'founding', 'comped', true)`,
    [O.B],
  );
  check('member cannot create a membership', !ins.ok, errText(ins));
  await setRequest('authenticated', U.ADMIN);
  const comp = await attempt(
    `insert into public.memberships (org_id, tier, status, featured_addon, posts_per_year) values ($1, 'founding', 'comped', true, null) returning id`,
    [O.B],
  );
  check('admin creates a comped membership', comp.ok, errText(comp));
  const pd = await attempt(
    `update public.memberships set status = 'past_due' where org_id = $1 returning status_changed_at`,
    [O.N],
  );
  check('a status change stamps status_changed_at', pd.ok && pd.rows.length === 1, errText(pd));
});

await scenario(
  'admin can hide, merge and moderate; the member reads their own',
  'authenticated',
  U.ADMIN,
  async () => {
    const hide = await attempt(
      `update public.organizations set admin_hidden = true where id = $1 returning id`,
      [O.B],
    );
    check('admin hides an organization', hide.ok && hide.rows.length === 1, errText(hide));
    const merge = await attempt(
      `update public.organizations set admin_hidden = true, merged_into = $2 where id = $1 returning id`,
      [O.N, O.A],
    );
    check('admin merges an organization', merge.ok && merge.rows.length === 1, errText(merge));
    const self = await attempt(`update public.organizations set merged_into = id where id = $1`, [
      O.N,
    ]);
    check(
      'an organization cannot be merged into itself',
      !self.ok && self.error.code === '23514',
      errText(self),
    );
    const mod = await attempt(
      `update public.news_items set moderated = true where id = $1 returning id`,
      [nid(1)],
    );
    check('admin moderates a story', mod.ok && mod.rows.length === 1, errText(mod));
    const flags = await attempt(
      `update public.organizations set featured_comped = true, founding_partner = true, verified = true where id = $1 returning id`,
      [O.B],
    );
    check(
      'admin sets the comp, founding and verified flags',
      flags.ok && flags.rows.length === 1,
      errText(flags),
    );
    await setRequest('authenticated', U.A);
    const ownNews = await q(`select slug from public.news_items where org_id = $1`, [O.A]);
    check(
      'member reads their own drafts, scheduled and moderated stories',
      ['draft-story', 'scheduled-story', 'moderated-story', 'member-hidden-story'].every((s) =>
        ownNews.some((r) => r.slug === s),
      ),
      ownNews.map((r) => r.slug).join(', '),
    );
  },
);

await scenario(
  'member reads their own organization when it is not public',
  'service_role',
  null,
  async () => {
    await q(`update public.organizations set irs_status = 'revoked' where id = $1`, [O.A]);
    await setRequest('authenticated', U.A);
    const own = await q(`select id from public.organizations where id = $1`, [O.A]);
    check('member still reads their revoked organization', own.length === 1);
    await setRequest('anon');
    const pub = await q(`select id from public.organizations where id = $1`, [O.A]);
    check('the public does not', pub.length === 0);
  },
);

await scenario(
  'service role writes the import, RSS and Stripe paths',
  'service_role',
  null,
  async () => {
    const upsert = await attempt(
      `insert into public.organizations (ein, slug, name, city_normalized, irs_status, source)
     values ('100000001', 'oxnard-food-share-oxnard', 'Oxnard Food Share Inc', 'Oxnard', 'active', 'irs_bmf')
     on conflict (ein) do update set name = excluded.name returning id`,
    );
    check('IRS upsert on ein', upsert.ok && upsert.rows[0].id === O.A, errText(upsert));
    const rss = await attempt(
      `insert into public.news_items (org_id, slug, headline, source, status, external, url, rss_guid, published_at)
     values ($1, 'rss-dup', 'Dup', 'rss', 'published', true, 'https://example.org/story', 'guid-1', now())
     on conflict (org_id, rss_guid) do nothing returning id`,
      [O.R],
    );
    check(
      'RSS upsert on (org_id, rss_guid) ignores a duplicate',
      rss.ok && rss.rows.length === 0,
      errText(rss),
    );
    const js = await attempt(
      `insert into public.news_items (org_id, slug, headline, url) values ($1, 'js', 'X', 'javascript:alert(1)')`,
      [O.A],
    );
    check('news_items.url refuses javascript:', !js.ok && js.error.code === '23514', errText(js));
    const ms = await attempt(
      `update public.memberships set status = 'canceled', featured_addon = false where org_id = $1 returning id`,
      [O.F],
    );
    check('webhook updates a membership', ms.ok && ms.rows.length === 1, errText(ms));
    const waitlist = await attempt(
      `insert into public.featured_waitlist (org_id, email, cause_area) values ($1, 'A@Example.com', 'environment')`,
      [O.B],
    );
    const dup = await attempt(
      `insert into public.featured_waitlist (org_id, email, cause_area) values ($1, 'a@example.com', 'environment')`,
      [O.B],
    );
    check(
      'waitlist keeps one row per organization, cause and email in any case',
      waitlist.ok && !dup.ok && dup.error.code === '23505',
      `${errText(waitlist)}; ${errText(dup)}`,
    );
    const stripe = await attempt(
      `insert into public.memberships (org_id, stripe_customer_id, stripe_subscription_id, tier, status, posts_per_year, current_period_end)
     values ($1, 'cus_1', 'sub_1', 'weekly', 'active', 52, now() + interval '1 year')
     on conflict (org_id) do update set tier = excluded.tier, status = excluded.status, posts_per_year = excluded.posts_per_year
     returning tier`,
      [O.A],
    );
    check(
      'Stripe webhook upsert on memberships(org_id)',
      stripe.ok && stripe.rows[0].tier === 'weekly',
      errText(stripe),
    );
    const approve = await attempt(
      `with org as (
       update public.organizations set verified = true, verified_at = now(), claimed_by = $2 where id = $1 returning id
     )
     update public.profiles set role = 'member', org_id = $1 where id = $2 returning id`,
      [O.B, U.DONOR.id],
    );
    check(
      'claim approval writes through the service role',
      approve.ok && approve.rows.length === 1,
      errText(approve),
    );
  },
);

await scenario(
  'deleting an account clears its claim and keeps the organization',
  'service_role',
  null,
  async () => {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claims', '', true)`);
    const del = await attempt(`delete from auth.users where id = $1`, [U.A.id]);
    check('auth user delete cascades without a guard refusal', del.ok, errText(del));
    const org = await q(`select claimed_by from public.organizations where id = $1`, [O.A]);
    check(
      'the organization stays with claimed_by cleared',
      org.length === 1 && org[0].claimed_by === null,
      JSON.stringify(org),
    );
    const profile = await q(`select id from public.profiles where id = $1`, [U.A.id]);
    check('the profile is gone', profile.length === 0);
  },
);

await scenario(
  'anon joins the Featured waitlist and reads nothing back',
  'anon',
  null,
  async () => {
    const ins = await attempt(
      `insert into public.featured_waitlist (org_id, email, cause_area) values ($1, 'x@example.com', 'education')`,
      [O.G],
    );
    check('anon inserts a waitlist row', ins.ok, errText(ins));
    const rows = await q(`select id from public.featured_waitlist`);
    check('anon reads no waitlist rows', rows.length === 0);
    const pos = await q(`select slug from public.policy_positions`);
    check(
      'anon reads published positions only',
      sameSet(
        pos.map((r) => r.slug),
        ['published-position'],
      ),
      pos.map((r) => r.slug).join(', '),
    );
  },
);

await scenario(
  'auth triggers keep profiles in step with auth.users',
  'service_role',
  null,
  async () => {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claims', '', true)`);
    await q(`insert into auth.users (id, email) values ($1, 'new.person@example.com')`, [uid(50)]);
    const created = await q(`select role, email from public.profiles where id = $1`, [uid(50)]);
    check(
      'a new auth user gets a donor profile with the email',
      created.length === 1 &&
        created[0].role === 'donor' &&
        created[0].email === 'new.person@example.com',
      JSON.stringify(created),
    );
    await q(`update auth.users set email = 'director@ojaivalleylandtrust.org' where id = $1`, [
      U.A.id,
    ]);
    const changed = await q(`select email from public.profiles where id = $1`, [U.A.id]);
    check(
      'an email change reaches profiles.email',
      changed[0].email === 'director@ojaivalleylandtrust.org',
      JSON.stringify(changed),
    );
  },
);

// ---------------------------------------------------------------------------
// 20261028000200_search_cause_labels and 20261028000300_member_write_guards
// ---------------------------------------------------------------------------

/** Same keys and equal values, whatever the order jsonb keeps them in. */
function sameObject(actual, expected) {
  if (!actual || typeof actual !== 'object') return false;
  const a = Object.keys(actual).sort();
  const e = Object.keys(expected).sort();
  return (
    a.length === e.length &&
    a.every((k, i) => k === e[i] && Number(actual[k]) === Number(expected[k]))
  );
}

await scenario(
  'search_organizations finds a cause area by the words of its label',
  'anon',
  null,
  async () => {
    const labels = (
      await q(
        `select public.cause_area_labels(array['basic_needs', 'not_a_cause', 'arts_culture']) as l`,
      )
    )[0].l;
    check(
      'cause_area_labels gives the labels in order and skips an unknown key',
      labels === 'Food, housing and crisis Arts and culture',
      labels,
    );
    const none = (await q(`select public.cause_area_labels(array['not_a_cause']) as l`))[0].l;
    check('cause_area_labels gives null when no key is a cause area', none === null, String(none));
    const tsv = (
      await q(`select search_tsv::text as t from public.organizations where id = $1`, [O.A])
    )[0].t;
    check(
      'search_tsv holds the label words and still the key words',
      ["'food'", "'hous'", "'crisi'", "'basic'", "'need'"].every((w) => tsv.includes(w)),
      tsv,
    );
    const byCause = async (key) =>
      (await q(`select id from public.organizations where $1 = any (cause_areas)`, [key])).map(
        (r) => r.id,
      );
    const searchIds = async (text) =>
      (await q(`select id from public.search_organizations(q => $1, per_page => 100)`, [text])).map(
        (r) => r.id,
      );
    const basicNeeds = await byCause('basic_needs');
    for (const word of ['food', 'housing', 'crisis']) {
      const found = await searchIds(word);
      check(
        `"${word}" finds every public Food, housing and crisis organization`,
        basicNeeds.length > 0 && basicNeeds.every((id) => found.includes(id)),
        `cause ${basicNeeds.length}, found ${found.length}`,
      );
    }
    const housing = await searchIds('housing');
    check(
      '"housing" finds no organization outside the cause by its label',
      sameSet(housing, basicNeeds),
      `${housing.length} vs ${basicNeeds.length}`,
    );
    const arts = await byCause('arts_culture');
    const culture = await searchIds('culture');
    check(
      '"culture" finds the Arts and culture organizations',
      arts.length > 0 && arts.every((id) => culture.includes(id)),
      `${arts.length} vs ${culture.length}`,
    );
    const hidden = await searchIds('crisis');
    check(
      'a label search still leaves out revoked, hidden and merged organizations',
      ![O.R, O.H, O.M].some((id) => hidden.includes(id)),
    );
  },
);

await scenario(
  "membership standing and the posting count answer only about the caller's own organization",
  'authenticated',
  U.DONOR,
  async () => {
    const standing = (await q(`select public.membership_in_good_standing($1) as ok`, [O.A]))[0].ok;
    check(
      "a signed-in donor learns nothing about another organization's standing",
      standing === false,
      String(standing),
    );
    const used = Number((await q(`select public.news_quota_used($1) as n`, [O.A]))[0].n);
    check(
      "a signed-in donor reads 0 for another organization's posting count",
      used === 0,
      `used ${used}`,
    );
    const featured = await attempt(`select public.featured_membership_active($1)`, [O.F]);
    check(
      'a signed-in person cannot execute featured_membership_active(uuid)',
      !featured.ok && featured.error.code === '42501',
      errText(featured),
    );
    await setRequest('authenticated', U.C);
    const other = (
      await q(
        `select public.membership_in_good_standing($1) as ok, public.news_quota_used($1) as n`,
        [O.A],
      )
    )[0];
    check(
      "a member learns nothing about another organization's standing or count",
      other.ok === false && Number(other.n) === 0,
      JSON.stringify(other),
    );
    const ownC = (await q(`select public.membership_in_good_standing($1) as ok`, [O.U]))[0].ok;
    check('a member reads their own standing', ownC === true);
    await setRequest('authenticated', U.A);
    const own = (
      await q(
        `select public.membership_in_good_standing($1) as ok, public.news_quota_used($1) as n`,
        [O.A],
      )
    )[0];
    check(
      'a member reads their own standing and posting count',
      own.ok === true && Number(own.n) === 4,
      JSON.stringify(own),
    );
    const post = await attempt(
      `insert into public.news_items (org_id, slug, headline, ${STORY_COLUMNS}, source, status, published_at) values ($1, 'still-posts', 'Still', ${STORY_VALUES}, 'member', 'published', now()) returning id`,
      [O.A],
    );
    check('the news policies still let a member in good standing post', post.ok, errText(post));
    await setRequest('authenticated', U.ADMIN);
    const admin = (
      await q(
        `select public.membership_in_good_standing($1) as ok, public.news_quota_used($1) as n`,
        [O.A],
      )
    )[0];
    check(
      'an admin reads any organization',
      admin.ok === true && Number(admin.n) === 5,
      JSON.stringify(admin),
    );
    await setRequest('service_role');
    const service = (
      await q(
        `select public.membership_in_good_standing($1) as ok, public.news_quota_used($1) as n, public.featured_membership_active($2) as f`,
        [O.A, O.F],
      )
    )[0];
    check(
      'the service role reads any organization',
      service.ok === true && Number(service.n) === 5 && service.f === true,
      JSON.stringify(service),
    );
  },
);

await scenario(
  'a member write to match_vector keeps giving.money and size as seeded',
  'service_role',
  null,
  async () => {
    const seeded = {
      'cause.basic_needs': 1,
      'giving.money': 1,
      'giving.time': 0.5,
      'size.small': 0,
      'size.established': 1,
      'horizon.relief': 0.9,
    };
    await q(
      `update public.organizations set match_vector = $2::jsonb, revenue_amount = 2500000 where id = $1`,
      [O.A, JSON.stringify(seeded)],
    );
    await q(
      `update public.organizations set match_vector = null, revenue_amount = 120000 where id = $1`,
      [O.U],
    );
    await q(
      `update public.organizations set match_vector = '{"cause.arts_culture": 1}'::jsonb, revenue_amount = null where id = $1`,
      [O.D],
    );
    await setRequest('authenticated', U.A);
    const forged = {
      ...seeded,
      'giving.money': 0,
      'size.small': 1,
      'size.established': 1,
      'cause.health': 0.7,
    };
    const r = await attempt(
      `update public.organizations set match_vector = $2::jsonb where id = $1 returning match_vector`,
      [O.A, JSON.stringify(forged)],
    );
    check(
      'a direct write keeps giving.money at 1 and the stored size, and takes the other dimensions',
      r.ok && sameObject(r.rows[0].match_vector, { ...seeded, 'cause.health': 0.7 }),
      r.ok ? JSON.stringify(r.rows[0].match_vector) : errText(r),
    );
    const dashboard = { ...seeded, 'cause.health': 0.4, 'giving.events': 0.2 };
    const d = await attempt(
      `update public.organizations set match_vector = $2::jsonb where id = $1 returning match_vector`,
      [O.A, JSON.stringify(dashboard)],
    );
    check(
      'a dashboard save (money 1, size as stored) is kept as sent',
      d.ok && sameObject(d.rows[0].match_vector, dashboard),
      d.ok ? JSON.stringify(d.rows[0].match_vector) : errText(d),
    );
    const notObject = await attempt(
      `update public.organizations set match_vector = '[1, 2]'::jsonb where id = $1`,
      [O.A],
    );
    check(
      'a match_vector that is not an object is refused',
      !notObject.ok && notObject.error.code === '22023',
      errText(notObject),
    );
    const optIn = await attempt(
      `update public.organizations set donor_match_eligible = false where id = $1 returning id`,
      [O.A],
    );
    const backIn = await attempt(
      `update public.organizations set donor_match_eligible = true where id = $1`,
      [O.A],
    );
    check(
      'a member opts out of Donor Match and cannot opt back in',
      optIn.ok && !backIn.ok && backIn.error.code === '42501',
      `${errText(optIn)}; ${errText(backIn)}`,
    );
    await setRequest('authenticated', U.C);
    const small = await attempt(
      `update public.organizations set match_vector = $2::jsonb where id = $1 returning match_vector`,
      [
        O.U,
        JSON.stringify({
          'cause.youth': 1,
          'giving.money': 0.2,
          'size.small': 0,
          'size.established': 1,
        }),
      ],
    );
    check(
      'with no stored vector, size comes from revenue: under $1M is small',
      small.ok &&
        sameObject(small.rows[0].match_vector, {
          'cause.youth': 1,
          'giving.money': 1,
          'size.small': 1,
          'size.established': 0,
        }),
      small.ok ? JSON.stringify(small.rows[0].match_vector) : errText(small),
    );
    await setRequest('authenticated', U.D);
    const unknown = await attempt(
      `update public.organizations set match_vector = $2::jsonb where id = $1 returning match_vector`,
      [O.D, JSON.stringify({ 'cause.arts_culture': 1, 'size.small': 1 })],
    );
    check(
      'with no stored size and no revenue, both sizes are 0.5',
      unknown.ok &&
        sameObject(unknown.rows[0].match_vector, {
          'cause.arts_culture': 1,
          'giving.money': 1,
          'size.small': 0.5,
          'size.established': 0.5,
        }),
      unknown.ok ? JSON.stringify(unknown.rows[0].match_vector) : errText(unknown),
    );
    await setRequest('authenticated', U.ADMIN);
    const admin = await attempt(
      `update public.organizations set match_vector = $2::jsonb where id = $1 returning match_vector`,
      [O.A, JSON.stringify(forged)],
    );
    check(
      'an admin sets any value',
      admin.ok && sameObject(admin.rows[0].match_vector, forged),
      admin.ok ? JSON.stringify(admin.rows[0].match_vector) : errText(admin),
    );
  },
);

await scenario(
  'claims: an email domain claim needs the domain, a document claim the document',
  'service_role',
  null,
  async () => {
    await db.exec('reset role');
    await q(
      `update auth.users set email = 'director@mail.ojaivalleylandtrust.org', email_confirmed_at = now() where id = $1`,
      [U.OTHER.id],
    );
    await q(`update auth.users set email_confirmed_at = now() where id = $1`, [U.DONOR.id]);
    await q(
      `update public.organizations set website = 'https://www.OjaiValleyLandTrust.org/?x=1' where id = $1`,
      [O.B],
    );
    await q(`update public.organizations set website = 'moorparkseniors.org' where id = $1`, [O.G]);

    // The website forms the claim page reads (hostName in src/lib/claims/domain.ts).
    const websites = [
      ['https://www.OjaiValleyLandTrust.org/?x=1', true],
      ['ojaivalleylandtrust.org', true],
      ['http://ojaivalleylandtrust.org:8080/', true],
      ['//www.ojaivalleylandtrust.org/', true],
      ['HTTPS://OJAIVALLEYLANDTRUST.ORG.', true],
      // A home page by another name (isHomePath in src/lib/claims/domain.ts).
      ['https://ojaivalleylandtrust.org/index.html', true],
      ['https://ojaivalleylandtrust.org/Default.aspx', true],
      ['https://ojaivalleylandtrust.org/home', true],
      ['https://ojaivalleylandtrust.org/en/', true],
      ['https://ojaivalleylandtrust.org/es-mx/index.php', true],
      ['https://ojaivalleylandtrust.org\\', true],
      // Further in than the home page: one chapter on somebody else's site, for all we know.
      ['https://www.OjaiValleyLandTrust.org/about?x=1', false],
      ['http://ojaivalleylandtrust.org:8080/x', false],
      ['https://ojaivalleylandtrust.org/chapters/ventura', false],
      ['https://ojaivalleylandtrust.org\\chapters\\ventura', false],
      ['https://ojaivalleylandtrust.org/en/chapters', false],
      ['https://ojaivalleylandtrust.org//', false],
      ['https://ojaivalleylandtrust.org.example.com', false],
      ['https://landtrust.org', false],
      ['https://example.org', false],
      ['', false],
      [null, false],
    ];
    for (const [website, expected] of websites) {
      await setRequest('service_role');
      await q(`update public.organizations set website = $2 where id = $1`, [O.X, website]);
      await setRequest('authenticated', U.OTHER);
      const ok = (await q(`select public.claim_email_domain_matches($1) as ok`, [O.X]))[0].ok;
      check(
        `claim_email_domain_matches for director@mail.ojaivalleylandtrust.org and ${JSON.stringify(website)} is ${expected}`,
        ok === expected,
        String(ok),
      );
    }

    await setRequest('service_role');
    await q(
      `update public.organizations set website = 'https://www.ojaivalleylandtrust.org/chapters/ventura' where id = $1`,
      [O.C],
    );
    await setRequest('authenticated', U.OTHER);
    const chapter = await attempt(
      `insert into public.org_claims (org_id, user_id, status, method) values ($1, $2, 'pending', 'email_domain')`,
      [O.C, U.OTHER.id],
    );
    check(
      'an email domain claim on a website past the home page is refused',
      !chapter.ok && chapter.error.code === '42501',
      errText(chapter),
    );

    await setRequest('authenticated', U.OTHER);
    const domain = await attempt(
      `insert into public.org_claims (org_id, user_id, status, method) values ($1, $2, 'pending', 'email_domain') returning id`,
      [O.B, U.OTHER.id],
    );
    check(
      'an email domain claim from an address at the website domain goes in as pending',
      domain.ok,
      errText(domain),
    );
    const elsewhere = await attempt(
      `insert into public.org_claims (org_id, user_id, status, method) values ($1, $2, 'pending', 'email_domain')`,
      [O.U, U.OTHER.id],
    );
    check(
      'an email domain claim on an organization at another domain is refused',
      !elsewhere.ok && elsewhere.error.code === '42501',
      errText(elsewhere),
    );
    const withFile = await attempt(
      `insert into public.org_claims (org_id, user_id, status, method, evidence_path) values ($1, $2, 'pending', 'email_domain', $3)`,
      [O.G, U.OTHER.id, `${U.OTHER.id}/${O.G}/1761600000000-letter.pdf`],
    );
    check(
      'an email domain claim carries no document',
      !withFile.ok && withFile.error.code === '42501',
      errText(withFile),
    );

    await setRequest('authenticated', U.DONOR);
    const lookalike = await attempt(
      `insert into public.org_claims (org_id, user_id, status, method, note) values ($1, $2, 'pending', 'email_domain', 'I run it')`,
      [O.U, U.DONOR.id],
    );
    check(
      'a forged email domain claim (example.com against example.org) is refused',
      !lookalike.ok && lookalike.error.code === '42501',
      errText(lookalike),
    );
    const noFile = await attempt(
      `insert into public.org_claims (org_id, user_id, status, method) values ($1, $2, 'pending', 'document')`,
      [O.G, U.DONOR.id],
    );
    check(
      'a document claim with no document is refused',
      !noFile.ok && noFile.error.code === '42501',
      errText(noFile),
    );
    const wrongOrg = await attempt(
      `insert into public.org_claims (org_id, user_id, status, method, evidence_path) values ($1, $2, 'pending', 'document', $3)`,
      [O.G, U.DONOR.id, `${U.DONOR.id}/${O.B}/1761600000000-letter.pdf`],
    );
    check(
      "a document claim cannot use the claimant's upload for another organization",
      !wrongOrg.ok && wrongOrg.error.code === '42501',
      errText(wrongOrg),
    );
    const right = await attempt(
      `insert into public.org_claims (org_id, user_id, status, method, evidence_path) values ($1, $2, 'pending', 'document', $3) returning id`,
      [O.G, U.DONOR.id, `${U.DONOR.id}/${O.G}/1761600000003-letter.pdf`],
    );
    check(
      "a document claim with the claimant's own upload for the organization goes in",
      right.ok,
      errText(right),
    );

    // An address the person has not confirmed opens nothing, as on the claim page.
    await setRequest('authenticated', U.E);
    const unconfirmed = await attempt(
      `insert into public.org_claims (org_id, user_id, status, method) values ($1, $2, 'pending', 'email_domain')`,
      [O.G, U.E.id],
    );
    check(
      'an unconfirmed address cannot file an email domain claim',
      !unconfirmed.ok && unconfirmed.error.code === '42501',
      errText(unconfirmed),
    );
    await db.exec('reset role');
    await q(`update auth.users set email_confirmed_at = now() where id = $1`, [U.E.id]);
    await setRequest('authenticated', U.E);
    const confirmed = await attempt(
      `insert into public.org_claims (org_id, user_id, status, method) values ($1, $2, 'pending', 'email_domain') returning id`,
      [O.G, U.E.id],
    );
    check('once confirmed, the same address files it', confirmed.ok, errText(confirmed));

    await setRequest('anon');
    const anon = await attempt(`select public.claim_email_domain_matches($1)`, [O.B]);
    check(
      'anon cannot execute claim_email_domain_matches(uuid)',
      !anon.ok && anon.error.code === '42501',
      errText(anon),
    );
    const grants = await q(
      `select r.rolname, has_function_privilege(r.oid, 'public.claim_email_domain_matches(uuid)', 'execute') as can
       from pg_roles r
       where r.rolname in ('anon', 'authenticated', 'service_role')`,
    );
    const can = Object.fromEntries(grants.map((g) => [g.rolname, g.can]));
    check(
      'redefining claim_email_domain_matches left its grants as they were',
      can.anon === false && can.authenticated === true && can.service_role === true,
      JSON.stringify(can),
    );
  },
);

await scenario(
  'rss_feeds: one feed per organization, and the fetch columns stay with the import',
  'authenticated',
  U.A,
  async () => {
    const first = await attempt(
      `insert into public.rss_feeds (org_id, url) values ($1, 'https://oxnardfoodshare.org/feed') returning id`,
      [O.A],
    );
    check("a member adds their organization's feed", first.ok, errText(first));
    const id = first.ok ? first.rows[0].id : null;
    const second = await attempt(
      `insert into public.rss_feeds (org_id, url) values ($1, 'https://oxnardfoodshare.org/feed2')`,
      [O.A],
    );
    check(
      'a second feed for the same organization is refused',
      !second.ok && second.error.code === '23505',
      errText(second),
    );
    let flooded = 0;
    for (let i = 0; i < 20; i += 1) {
      const r = await attempt(`insert into public.rss_feeds (org_id, url) values ($1, $2)`, [
        O.A,
        `https://oxnardfoodshare.org/feed-${i}`,
      ]);
      if (r.ok) flooded += 1;
    }
    const count = Number(
      (await q(`select count(*) as n from public.rss_feeds where org_id = $1`, [O.A]))[0].n,
    );
    check(
      'twenty more inserts add nothing',
      flooded === 0 && count === 1,
      `${flooded} accepted, ${count} rows`,
    );

    // The hourly import records a fetch through the service role.
    await setRequest('service_role');
    await q(
      `update public.rss_feeds set last_fetched_at = now(), last_status = 'error: 500', etag = '"abc"', error_count = 3 where id = $1`,
      [id],
    );
    await setRequest('authenticated', U.A);
    const refused = [
      ['error_count to 7', `error_count = 7`],
      ['last_status to a value', `last_status = 'ok'`],
      ['last_fetched_at to a time', `last_fetched_at = now() - interval '1 day'`],
      ['etag to a value', `etag = '"forged"'`],
      ['etag cleared with the same address', `etag = null`],
      ['etag set with a new address', `url = 'https://oxnardfoodshare.org/other', etag = '"x"'`],
      ['created_at', `created_at = now() - interval '1 year'`],
      ['org_id to another organization', `org_id = '${O.B}'`],
      ['url to a javascript: address', `url = 'javascript:alert(1)'`],
    ];
    for (const [label, set] of refused) {
      const r = await attempt(`update public.rss_feeds set ${set} where id = $1 returning id`, [
        id,
      ]);
      check(`a member cannot set ${label}`, !r.ok && r.error.code === '42501', errText(r));
    }
    // saveFeed with the same address, then with a new one, and resumeFeed (src/app/dashboard/rss/actions.ts).
    const same = await attempt(
      `update public.rss_feeds set error_count = 0, last_status = null, last_fetched_at = null where id = $1 and org_id = $2 returning etag`,
      [id, O.A],
    );
    check(
      'Save with the same address starts the feed over and keeps the ETag',
      same.ok && same.rows.length === 1 && same.rows[0].etag === '"abc"',
      errText(same),
    );
    const moved = await attempt(
      `update public.rss_feeds set error_count = 0, last_status = null, last_fetched_at = null, url = 'https://oxnardfoodshare.org/rss', etag = null where id = $1 and org_id = $2 returning id`,
      [id, O.A],
    );
    check(
      'Save with a new address clears the ETag',
      moved.ok && moved.rows.length === 1,
      errText(moved),
    );
    await setRequest('service_role');
    await q(
      `update public.rss_feeds set error_count = 10, last_status = 'paused: 10 failures' where id = $1`,
      [id],
    );
    await setRequest('authenticated', U.A);
    const resume = await attempt(
      `update public.rss_feeds set error_count = 0, last_status = null where id = $1 and org_id = $2 returning id`,
      [id, O.A],
    );
    check(
      'Resume clears the failure streak',
      resume.ok && resume.rows.length === 1,
      errText(resume),
    );
    const removed = await attempt(`delete from public.rss_feeds where org_id = $1 returning id`, [
      O.A,
    ]);
    const again = await attempt(
      `insert into public.rss_feeds (org_id, url) values ($1, 'https://oxnardfoodshare.org/feed') returning id`,
      [O.A],
    );
    check(
      'after Remove feed the member adds one again',
      removed.ok && removed.rows.length === 1 && again.ok,
      `${errText(removed)}; ${errText(again)}`,
    );

    await setRequest('authenticated', U.C);
    const fetched = await attempt(
      `insert into public.rss_feeds (org_id, url, last_fetched_at, error_count) values ($1, 'https://simisoccer.org/feed', now(), 0)`,
      [O.U],
    );
    check(
      'a new feed cannot arrive with a fetch time',
      !fetched.ok && fetched.error.code === '42501',
      errText(fetched),
    );
    const ftp = await attempt(
      `insert into public.rss_feeds (org_id, url) values ($1, 'ftp://simisoccer.org/feed')`,
      [O.U],
    );
    check(
      'a new feed needs an http or https address',
      !ftp.ok && ftp.error.code === '42501',
      errText(ftp),
    );
    const plain = await attempt(
      `insert into public.rss_feeds (org_id, url) values ($1, 'https://simisoccer.org/feed') returning id`,
      [O.U],
    );
    check('another member adds their own first feed', plain.ok, errText(plain));

    // An admin merge moves feeds through the service role and may leave two on the target.
    await setRequest('service_role');
    const merge = await attempt(
      `insert into public.rss_feeds (org_id, url, last_fetched_at, error_count) values ($1, 'https://oxnardfoodshare.org/merged', now(), 2) returning id`,
      [O.A],
    );
    check('the service role still writes any feed row', merge.ok, errText(merge));
    await setRequest('authenticated', U.ADMIN);
    const admin = await attempt(
      `update public.rss_feeds set error_count = 4, last_status = 'admin' where org_id = $1 returning id`,
      [O.A],
    );
    check('an admin still writes any column', admin.ok && admin.rows.length === 2, errText(admin));
  },
);

await scenario(
  'rss_feeds.last_modified stays with the import, like etag (20261028000400)',
  'authenticated',
  U.A,
  async () => {
    const serverDate = 'Mon, 06 Sep 2021 12:00:00 GMT';
    const forgedAtInsert = await attempt(
      `insert into public.rss_feeds (org_id, url, last_modified) values ($1, 'https://oxnardfoodshare.org/feed', $2)`,
      [O.A, serverDate],
    );
    check(
      'a new feed cannot arrive with a Last-Modified',
      !forgedAtInsert.ok && forgedAtInsert.error.code === '42501',
      errText(forgedAtInsert),
    );
    const first = await attempt(
      `insert into public.rss_feeds (org_id, url) values ($1, 'https://oxnardfoodshare.org/feed') returning id, last_modified`,
      [O.A],
    );
    check(
      "a member adds their organization's feed with no Last-Modified",
      first.ok && first.rows[0].last_modified === null,
      errText(first),
    );
    const id = first.ok ? first.rows[0].id : null;

    // The hourly import stores the server's header after a full read, through the service role.
    await setRequest('service_role');
    const stored = await attempt(
      `update public.rss_feeds set last_fetched_at = now(), last_status = 'ok', etag = '"abc"', last_modified = $2 where id = $1 returning last_modified`,
      [id, serverDate],
    );
    check(
      'the service role writes last_modified',
      stored.ok && stored.rows.length === 1 && stored.rows[0].last_modified === serverDate,
      errText(stored),
    );
    const kept = await attempt(
      `update public.rss_feeds set last_fetched_at = now(), last_status = 'not modified' where id = $1 returning last_modified`,
      [id],
    );
    check(
      'a 304 run leaves last_modified as stored',
      kept.ok && kept.rows[0]?.last_modified === serverDate,
      errText(kept),
    );

    await setRequest('authenticated', U.A);
    const refused = [
      ['last_modified to another date', `last_modified = 'Tue, 07 Sep 2021 12:00:00 GMT'`],
      ['last_modified cleared with the same address', `last_modified = null`],
      [
        'last_modified set with a new address',
        `url = 'https://oxnardfoodshare.org/other', etag = null, last_modified = 'Tue, 07 Sep 2021 12:00:00 GMT'`,
      ],
      [
        'last_modified cleared beside a start-over on the same address',
        `error_count = 0, last_status = null, last_fetched_at = null, last_modified = null`,
      ],
    ];
    for (const [label, set] of refused) {
      const r = await attempt(`update public.rss_feeds set ${set} where id = $1 returning id`, [
        id,
      ]);
      check(`a member cannot set ${label}`, !r.ok && r.error.code === '42501', errText(r));
    }
    const unchanged = await q(`select last_modified from public.rss_feeds where id = $1`, [id]);
    check(
      'the stored Last-Modified is untouched by the refused writes',
      unchanged[0]?.last_modified === serverDate,
      JSON.stringify(unchanged),
    );

    // saveFeed (src/app/dashboard/rss/actions.ts): the same address keeps the validators, a new
    // address drops etag and last_modified with the start-over.
    const same = await attempt(
      `update public.rss_feeds set error_count = 0, last_status = null, last_fetched_at = null where id = $1 and org_id = $2 returning etag, last_modified`,
      [id, O.A],
    );
    check(
      'Save with the same address keeps the ETag and Last-Modified',
      same.ok &&
        same.rows.length === 1 &&
        same.rows[0].etag === '"abc"' &&
        same.rows[0].last_modified === serverDate,
      errText(same),
    );
    const moved = await attempt(
      `update public.rss_feeds set error_count = 0, last_status = null, last_fetched_at = null, url = 'https://oxnardfoodshare.org/rss', etag = null, last_modified = null where id = $1 and org_id = $2 returning etag, last_modified`,
      [id, O.A],
    );
    check(
      'Save with a new address clears the ETag and Last-Modified',
      moved.ok &&
        moved.rows.length === 1 &&
        moved.rows[0].etag === null &&
        moved.rows[0].last_modified === null,
      errText(moved),
    );

    // Another organization's feed is out of reach whatever the column.
    await setRequest('service_role');
    const other = await attempt(
      `insert into public.rss_feeds (org_id, url, last_modified) values ($1, 'https://simisoccer.org/feed', $2) returning id`,
      [O.U, serverDate],
    );
    check('the service role writes a feed row with last_modified', other.ok, errText(other));
    const otherId = other.ok ? other.rows[0].id : null;
    await setRequest('authenticated', U.A);
    const crossOrg = await attempt(
      `update public.rss_feeds set last_modified = null, url = 'https://oxnardfoodshare.org/x' where id = $1 returning id`,
      [otherId],
    );
    check(
      "a member cannot reach another organization's last_modified",
      crossOrg.ok && crossOrg.rows.length === 0,
      errText(crossOrg),
    );

    await setRequest('authenticated', U.ADMIN);
    const admin = await attempt(
      `update public.rss_feeds set last_modified = $2 where id = $1 returning last_modified`,
      [id, serverDate],
    );
    check(
      'an admin still writes last_modified',
      admin.ok && admin.rows[0]?.last_modified === serverDate,
      errText(admin),
    );
  },
);

await scenario(
  'a member story is held to what the compose form writes',
  'authenticated',
  U.A,
  async () => {
    const compose = (slug, fields = {}) => {
      const row = {
        body: 'Body.',
        excerpt: 'Body.',
        category: 'Food, housing and crisis',
        external: false,
        url: null,
        rss_guid: null,
        ...fields,
      };
      return attempt(
        `insert into public.news_items (org_id, slug, headline, body, excerpt, category, external, url, rss_guid, source, status)
       values ($1, $2, 'Headline', $3, $4, $5, $6, $7, $8, 'member', 'draft') returning id`,
        [O.A, slug, row.body, row.excerpt, row.category, row.external, row.url, row.rss_guid],
      );
    };
    // Excerpts as excerptFromMarkdown (src/lib/news/excerpt.ts) writes them.
    const words = Array.from({ length: 80 }, () => 'word').join(' ');
    const accepted = [
      [
        'a markdown body',
        {
          body: '# Second warehouse\n\nWe opened a **second** warehouse in [Oxnard](https://example.org/oxnard) on `Monday`.\n\nMore later.',
          excerpt: 'We opened a second warehouse in Oxnard on Monday.',
        },
      ],
      [
        'a long body cut with an ellipsis',
        { body: words, excerpt: `${Array.from({ length: 48 }, () => 'word').join(' ')}…` },
      ],
      [
        'a body with a no-break space and an em space',
        { body: 'Food bank opens today.\n\nSecond.', excerpt: 'Food bank opens today.' },
      ],
      ['each cause area label', null],
    ];
    for (const [label, fields] of accepted) {
      if (fields === null) {
        const labels = (await q(`select label from public.cause_areas()`)).map((r) => r.label);
        let ok = labels.length === 10;
        for (const [i, category] of labels.entries()) {
          const r = await compose(`label-${i}`, { category });
          ok = ok && r.ok;
        }
        check('a story under each of the ten cause area labels goes in', ok);
        continue;
      }
      const r = await compose(`ok-${label.replace(/\W+/g, '-')}`, fields);
      check(`a story with ${label} and its generated excerpt goes in`, r.ok, errText(r));
    }
    const refused = [
      ['the Coalition category', { category: 'Coalition' }],
      ['a cause key instead of its label', { category: 'basic_needs' }],
      ['a free text category', { category: 'Breaking' }],
      ['no category', { category: null }],
      ['external set', { external: true }],
      ['a link out', { url: 'https://example.org/elsewhere' }],
      ['an rss_guid', { rss_guid: 'guid-forged' }],
      [
        'an excerpt the body does not carry',
        { body: 'Our annual gala is on Friday.', excerpt: 'The county endorsed us.' },
      ],
      ['no excerpt', { excerpt: null }],
      ['a blank excerpt', { excerpt: ' ' }],
      ['an excerpt over 240 characters', { body: words, excerpt: `${words.slice(0, 241)}` }],
    ];
    for (const [label, fields] of refused) {
      const r = await compose(`no-${label.replace(/\W+/g, '-')}`, fields);
      check(
        `a member story with ${label} is refused`,
        !r.ok && r.error.code === '42501',
        errText(r),
      );
    }

    const story = await compose('locked-story');
    const id = story.ok ? story.rows[0].id : null;
    for (const [column, value] of [
      ['headline', `'Edited'`],
      ['body', `'Edited body.'`],
      ['excerpt', `'Body'`],
      ['category', `'Health'`],
      ['slug', `'edited-slug'`],
      ['external', 'true'],
      ['url', `'https://example.org/x'`],
    ]) {
      const r = await attempt(
        `update public.news_items set ${column} = ${value} where id = $1 returning id`,
        [id],
      );
      check(
        `a member cannot change a story's ${column} after it is written`,
        !r.ok && r.error.code === '42501',
        errText(r),
      );
    }
    const publish = await attempt(
      `update public.news_items set status = 'published', published_at = now()
      where id = $1 and org_id = $2 and source = 'member' and status = 'draft' and moderated = false returning id`,
      [id, O.A],
    );
    const hide = await attempt(
      `update public.news_items set status = 'hidden' where id = $1 and status = 'published' returning id`,
      [id],
    );
    check(
      'Publish now and Hide still work',
      publish.ok && publish.rows.length === 1 && hide.ok && hide.rows.length === 1,
      `${errText(publish)}; ${errText(hide)}`,
    );

    await setRequest('authenticated', U.ADMIN);
    const category = await attempt(
      `update public.news_items set category = 'Health' where id = $1 returning id`,
      [id],
    );
    check(
      'an admin still edits the category',
      category.ok && category.rows.length === 1,
      errText(category),
    );
    const coalition = await attempt(
      `insert into public.news_items (slug, headline, body, excerpt, category, source, status, featured, published_at)
     values ('coalition-note', 'Note', 'Note body.', 'A summary in other words.', 'Coalition', 'coalition', 'published', true, now()) returning id`,
    );
    check('an admin still posts a coalition announcement', coalition.ok, errText(coalition));
  },
);

// ---------------------------------------------------------------------------
// 20261110000100_filing_enrichment
// ---------------------------------------------------------------------------

const FORM_990_2023 = 'Form 990, tax year 2023';
const FORM_990_2024 = 'Form 990, tax year 2024';
const CHECKED_AT = '2026-11-10T08:00:00.000Z';
const SEED_VECTOR = JSON.parse(VECTOR);
const FILED_VECTOR = { 'cause.environment': 1, 'giving.money': 1, 'horizon.relief': 0.2 };
const FILED_CAUSES = ['environment'];
const VECTOR_PATCH = {
  match_vector: FILED_VECTOR,
  cause_areas: FILED_CAUSES,
  vector_source: 'filing_text',
};
const SOURCE_COLUMNS = [
  'mission_source',
  'description_source',
  'website_source',
  'donate_url_source',
  'vector_source',
];

/**
 * apply_filing_enrichment as the import calls it. The result is the field names it wrote and
 * cleared:<field> for each one it took back. The expected causes are the stored ones, as the import
 * would have read them, unless a scenario says otherwise; null means it read none.
 */
async function enrich(org, patch, expectedVector = null, { causes, clear = [] } = {}) {
  const expected =
    causes === undefined
      ? ((await q(`select cause_areas from public.organizations where id = $1`, [org]))[0]
          ?.cause_areas ?? null)
      : causes;
  const rows = await q(
    `select public.apply_filing_enrichment($1, $2::jsonb, $3::jsonb, $4::text[], $5::text[]) as written`,
    [
      org,
      JSON.stringify(patch),
      expectedVector === null ? null : JSON.stringify(expectedVector),
      expected,
      clear,
    ],
  );
  return rows[0].written;
}

/** True when written is a list of exactly these field names. */
function wrote(written, expected) {
  return Array.isArray(written) && sameSet(written, expected);
}

/** The columns the import can write, as one organization has them now. */
async function enrichable(org) {
  const rows = await q(
    `select mission, mission_source, description, description_source, website, website_source,
            donate_url, donate_url_source, match_vector, cause_areas, vector_source,
            filings_checked_at, filing_removed
     from public.organizations where id = $1`,
    [org],
  );
  return rows[0];
}

/** Put an organization in the state the import leaves it, every value beside its source. */
async function leaveAsFiled(org) {
  await setRequest('service_role');
  // Sources first, because a value that changes under an unchanged source reads as an edit.
  await q(
    `update public.organizations
     set mission_source = null, description_source = null, website_source = null,
         donate_url_source = null, vector_source = null
     where id = $1`,
    [org],
  );
  await q(
    `update public.organizations
     set mission = 'Filed mission.', mission_source = $2,
         description = 'Filed description.', description_source = $2,
         website = 'https://example.org/filed', website_source = $2,
         donate_url = 'https://example.org/filed/give',
         donate_url_source = 'https://example.org/filed',
         match_vector = $3::jsonb, cause_areas = $4, vector_source = 'filing_text'
     where id = $1`,
    [org, FORM_990_2024, JSON.stringify(FILED_VECTOR), FILED_CAUSES],
  );
}

await scenario(
  'only the service role runs apply_filing_enrichment (20261110000100)',
  'anon',
  null,
  async () => {
    const call = `select public.apply_filing_enrichment($1, $2::jsonb) as written`;
    const args = [O.B, JSON.stringify({ mission: 'Defaced.', mission_source: FORM_990_2024 })];
    const anon = await attempt(call, args);
    check('anon cannot execute it', !anon.ok && anon.error.code === '42501', errText(anon));
    for (const [who, user] of [
      ['a signed-in donor', U.DONOR],
      ['a member', U.A],
      ['an admin', U.ADMIN],
    ]) {
      await setRequest('authenticated', user);
      const r = await attempt(call, args);
      check(`${who} cannot execute it`, !r.ok && r.error.code === '42501', errText(r));
    }

    await setRequest('service_role');
    const untouched = await enrichable(O.B);
    check('the refused calls wrote nothing', untouched.mission === null, untouched.mission);
    const service = await attempt(call, args);
    check(
      'the service role can execute it',
      service.ok && wrote(service.rows[0].written, ['mission']),
      errText(service),
    );

    const signature = 'public.apply_filing_enrichment(uuid, jsonb, jsonb, text[], text[])';
    const grants = await q(
      `select r.rolname, has_function_privilege(r.oid, '${signature}', 'execute') as can
       from pg_roles r
       where r.rolname in ('anon', 'authenticated', 'service_role')`,
    );
    const can = Object.fromEntries(grants.map((g) => [g.rolname, g.can]));
    const [pub] = await q(
      `select has_function_privilege('public', '${signature}', 'execute') as c`,
    );
    check(
      'execute is granted to the service role and revoked from public, anon and authenticated',
      can.service_role === true && can.anon === false && can.authenticated === false && !pub.c,
      JSON.stringify({ ...can, public: pub.c }),
    );
  },
);

await scenario(
  'apply_filing_enrichment fills blanks and its own earlier values (20261110000100)',
  'service_role',
  null,
  async () => {
    const blank = await enrich(O.B, {
      mission: 'We protect open land.',
      mission_source: FORM_990_2023,
    });
    let row = await enrichable(O.B);
    check(
      'a blank mission is filled and gets its source',
      wrote(blank, ['mission']) &&
        row.mission === 'We protect open land.' &&
        row.mission_source === FORM_990_2023,
      JSON.stringify({ blank, row }),
    );

    const newer = await enrich(O.B, {
      mission: 'We protect and restore open land.',
      mission_source: FORM_990_2024,
    });
    row = await enrichable(O.B);
    check(
      'a mission with a source is replaced by a newer filing',
      wrote(newer, ['mission']) &&
        row.mission === 'We protect and restore open land.' &&
        row.mission_source === FORM_990_2024,
      JSON.stringify({ newer, row }),
    );

    // An amended return or better cleaning: new text under the label already stored.
    const kept = 'We protect, restore and care for open land.';
    const reread = await enrich(O.B, { mission: kept, mission_source: FORM_990_2024 });
    row = await enrichable(O.B);
    check(
      'new text from the same filing replaces the old and keeps its source',
      wrote(reread, ['mission']) && row.mission === kept && row.mission_source === FORM_990_2024,
      JSON.stringify({ reread, row }),
    );
    const repeat = await enrich(O.B, { mission: kept, mission_source: FORM_990_2024 });
    row = await enrichable(O.B);
    check(
      'the same text again keeps its source',
      wrote(repeat, ['mission']) && row.mission === kept && row.mission_source === FORM_990_2024,
      JSON.stringify({ repeat, row }),
    );

    for (const [label, patch] of [
      ['a null value', { mission: null, mission_source: null }],
      ['a blank value', { mission: '   ', mission_source: FORM_990_2024 }],
      ['a value with no source', { mission: 'No source.' }],
      ['a value with a null source', { mission: 'Null source.', mission_source: null }],
    ]) {
      const none = await enrich(O.B, patch);
      row = await enrichable(O.B);
      check(
        `${label} in the patch changes nothing`,
        wrote(none, []) && row.mission === kept && row.mission_source === FORM_990_2024,
        JSON.stringify({ none, row }),
      );
    }

    // A blank the import may fill, which a person blanking the seeded website would not leave.
    await q(`update public.organizations set website = null where id = $1`, [O.G]);
    await q(`update public.organizations set filing_removed = '{}' where id = $1`, [O.G]);
    const every = await enrich(O.G, {
      mission: 'Filed mission.',
      mission_source: FORM_990_2024,
      description: 'Filed description.',
      description_source: FORM_990_2024,
      website: 'https://example.org/filed',
      website_source: 'Form 990-N, tax year 2024',
      donate_url: 'https://example.org/filed/give',
      donate_url_source: 'https://example.org/filed',
    });
    row = await enrichable(O.G);
    check(
      'description, website and donate_url fill the same way, each with its own source',
      wrote(every, ['mission', 'description', 'website', 'donate_url']) &&
        row.description === 'Filed description.' &&
        row.description_source === FORM_990_2024 &&
        row.website === 'https://example.org/filed' &&
        row.website_source === 'Form 990-N, tax year 2024' &&
        row.donate_url === 'https://example.org/filed/give' &&
        row.donate_url_source === 'https://example.org/filed',
      JSON.stringify({ every, row }),
    );

    await q(`update public.organizations set mission = $2, description = $3 where id = $1`, [
      O.F,
      ' \t\n',
      '\u00a0\u3000',
    ]);
    const spaces = await enrich(O.F, {
      mission: 'Filed mission.',
      mission_source: FORM_990_2024,
      description: 'Filed description.',
      description_source: FORM_990_2024,
    });
    check(
      'a stored value of only whitespace counts as blank',
      wrote(spaces, ['mission', 'description']),
      JSON.stringify(spaces),
    );

    await q(`update public.organizations set mission = 'Typed by a person.' where id = $1`, [O.N]);
    const typed = await enrich(O.N, {
      mission: 'From the filing.',
      mission_source: FORM_990_2024,
      website: 'https://example.org/filed',
      website_source: FORM_990_2024,
      filings_checked_at: CHECKED_AT,
    });
    row = await enrichable(O.N);
    check(
      'a mission with no source is left alone',
      wrote(typed, []) && row.mission === 'Typed by a person.' && row.mission_source === null,
      JSON.stringify({ typed, row }),
    );
    check(
      'a website with no source is left alone',
      row.website === 'https://example.org' && row.website_source === null,
      JSON.stringify(row),
    );
    check(
      'filings_checked_at is written even when nothing else is',
      new Date(row.filings_checked_at).toISOString() === CHECKED_AT,
      String(row.filings_checked_at),
    );

    const stamp = await enrich(O.C, { filings_checked_at: CHECKED_AT });
    row = await enrichable(O.C);
    check(
      'filings_checked_at alone returns no field names',
      wrote(stamp, []) && new Date(row.filings_checked_at).toISOString() === CHECKED_AT,
      JSON.stringify({ stamp, row }),
    );
    await enrich(O.C, { mission: 'Filed mission.', mission_source: FORM_990_2024 });
    row = await enrichable(O.C);
    check(
      'a patch without filings_checked_at keeps the last one',
      new Date(row.filings_checked_at).toISOString() === CHECKED_AT,
      String(row.filings_checked_at),
    );

    const missing = await enrich(oid(999), {
      mission: 'Filed mission.',
      mission_source: FORM_990_2024,
      filings_checked_at: CHECKED_AT,
    });
    check(
      'an organization that does not exist returns no field names',
      wrote(missing, []),
      JSON.stringify(missing),
    );
  },
);

await scenario(
  'apply_filing_enrichment leaves a claimed organization to its member (20261110000100)',
  'service_role',
  null,
  async () => {
    const patch = {
      mission: 'From the filing.',
      mission_source: FORM_990_2024,
      description: 'From the filing.',
      description_source: FORM_990_2024,
      donate_url: 'https://example.org/give',
      donate_url_source: 'https://example.org',
      ...VECTOR_PATCH,
      filings_checked_at: CHECKED_AT,
    };
    const before = await enrichable(O.A);
    const claimed = await enrich(O.A, patch, SEED_VECTOR);
    const after = await enrichable(O.A);
    check('it returns no field names', wrote(claimed, []), JSON.stringify(claimed));
    check(
      'every column it could write is untouched',
      JSON.stringify(after) === JSON.stringify(before),
      JSON.stringify(after),
    );
    check(
      'it gets no filings_checked_at',
      after.filings_checked_at === null,
      String(after.filings_checked_at),
    );

    await leaveAsFiled(O.U);
    const filedBefore = await enrichable(O.U);
    const later = await enrich(O.U, patch, FILED_VECTOR);
    const filedAfter = await enrichable(O.U);
    check(
      "an organization claimed after an import keeps even the import's values",
      wrote(later, []) && JSON.stringify(filedAfter) === JSON.stringify(filedBefore),
      JSON.stringify({ later, filedAfter }),
    );
  },
);

await scenario(
  "apply_filing_enrichment writes the vector only over what it read or the import's own (20261110000100)",
  'service_role',
  null,
  async () => {
    const [partner] = await q(
      `select id, match_vector, cause_areas from public.organizations where ein = $1`,
      [NEW_WEST_EIN],
    );
    await q(`update public.organizations set mission = null where id = $1`, [partner.id]);
    const founding = await enrich(
      partner.id,
      { mission: 'Filed mission.', mission_source: FORM_990_2024, ...VECTOR_PATCH },
      partner.match_vector,
    );
    let row = await enrichable(partner.id);
    check(
      "a founding partner's blank mission fills",
      wrote(founding, ['mission']) &&
        row.mission === 'Filed mission.' &&
        row.mission_source === FORM_990_2024,
      JSON.stringify({ founding, row }),
    );
    check(
      "a founding partner's vector and cause areas are untouched",
      sameObject(row.match_vector, partner.match_vector) &&
        sameSet(row.cause_areas, partner.cause_areas) &&
        row.vector_source === null,
      JSON.stringify(row),
    );

    const seeded = await enrich(O.C, VECTOR_PATCH, SEED_VECTOR);
    row = await enrichable(O.C);
    check(
      'a vector still as it was read is replaced, with the cause areas and the source',
      wrote(seeded, ['match_vector', 'cause_areas']) &&
        sameObject(row.match_vector, FILED_VECTOR) &&
        sameSet(row.cause_areas, FILED_CAUSES) &&
        row.vector_source === 'filing_text',
      JSON.stringify({ seeded, row }),
    );

    const reversed = Object.fromEntries(Object.entries(SEED_VECTOR).reverse());
    const reordered = await enrich(O.F, VECTOR_PATCH, reversed);
    check(
      'the comparison ignores the order of the keys',
      wrote(reordered, ['match_vector', 'cause_areas']),
      JSON.stringify(reordered),
    );

    const edited = { ...SEED_VECTOR, 'cause.health': 0.4 };
    await q(`update public.organizations set match_vector = $2::jsonb where id = $1`, [
      O.N,
      JSON.stringify(edited),
    ]);
    const stale = await enrich(O.N, VECTOR_PATCH, SEED_VECTOR);
    row = await enrichable(O.N);
    check(
      'a vector edited since it was read is untouched',
      wrote(stale, []) &&
        sameObject(row.match_vector, edited) &&
        sameSet(row.cause_areas, ['education']) &&
        row.vector_source === null,
      JSON.stringify({ stale, row }),
    );

    const unread = await enrich(O.G, VECTOR_PATCH);
    row = await enrichable(O.G);
    check(
      'a stored vector is untouched when the import read none',
      wrote(unread, []) && sameObject(row.match_vector, SEED_VECTOR),
      JSON.stringify({ unread, row }),
    );

    const empty = await enrich(O.X, VECTOR_PATCH);
    row = await enrichable(O.X);
    check(
      'no stored vector and none read is written',
      wrote(empty, ['match_vector', 'cause_areas']) && sameObject(row.match_vector, FILED_VECTOR),
      JSON.stringify({ empty, row }),
    );

    // vector_source is always filing_text, so the source stays only because the function clears
    // it before writing.
    const next = { ...FILED_VECTOR, 'horizon.relief': 0.7 };
    const own = await enrich(O.C, { ...VECTOR_PATCH, match_vector: next }, { 'cause.other': 1 });
    row = await enrichable(O.C);
    check(
      "the import's own vector is replaced whatever was read, and keeps vector_source",
      wrote(own, ['match_vector', 'cause_areas']) &&
        sameObject(row.match_vector, next) &&
        row.vector_source === 'filing_text',
      JSON.stringify({ own, row }),
    );

    for (const [label, patch] of [
      ['a vector with no cause areas', { match_vector: next, vector_source: 'filing_text' }],
      ['cause areas with no vector', { cause_areas: ['youth'], vector_source: 'filing_text' }],
      ['a vector and cause areas with no source', { match_vector: next, cause_areas: ['youth'] }],
    ]) {
      const none = await enrich(O.B, patch, SEED_VECTOR);
      row = await enrichable(O.B);
      check(
        `${label} in the patch changes nothing`,
        wrote(none, []) &&
          sameObject(row.match_vector, SEED_VECTOR) &&
          sameSet(row.cause_areas, ['environment']),
        JSON.stringify({ none, row }),
      );
    }
  },
);

await scenario(
  'a source does not outlive an edit (20261110000100)',
  'service_role',
  null,
  async () => {
    const returning = `returning ${SOURCE_COLUMNS.join(', ')}`;
    for (const [column, set, source] of [
      ['mission', `mission = 'Typed by the member.'`, 'mission_source'],
      ['description', `description = 'Typed by the member.'`, 'description_source'],
      ['website', `website = 'https://example.org/typed'`, 'website_source'],
      ['donate_url', `donate_url = 'https://example.org/typed/give'`, 'donate_url_source'],
      ['match_vector', `match_vector = '{"cause.health": 1}'::jsonb`, 'vector_source'],
      ['cause_areas', `cause_areas = array['health']`, 'vector_source'],
    ]) {
      await leaveAsFiled(O.A);
      await setRequest('authenticated', U.A);
      const r = await attempt(`update public.organizations set ${set} where id = $1 ${returning}`, [
        O.A,
      ]);
      check(
        `a member's edit of ${column} clears ${source} and no other source`,
        r.ok &&
          r.rows.length === 1 &&
          SOURCE_COLUMNS.every((name) => (r.rows[0][name] === null) === (name === source)),
        r.ok ? JSON.stringify(r.rows[0]) : errText(r),
      );
    }

    await leaveAsFiled(O.A);
    await setRequest('authenticated', U.A);
    const resaved = await attempt(
      `update public.organizations
     set mission = 'Filed mission.', website = 'https://example.org/filed', phone = '805-555-0100'
     where id = $1 ${returning}`,
      [O.A],
    );
    check(
      'a member saving the same text with another field changed keeps the sources',
      resaved.ok &&
        resaved.rows.length === 1 &&
        SOURCE_COLUMNS.every((name) => resaved.rows[0][name] !== null),
      resaved.ok ? JSON.stringify(resaved.rows[0]) : errText(resaved),
    );

    for (const column of [...SOURCE_COLUMNS, 'filings_checked_at']) {
      const value = column === 'filings_checked_at' ? 'now()' : `'Form 990, tax year 2020'`;
      const r = await attempt(
        `update public.organizations set ${column} = ${value} where id = $1`,
        [O.A],
      );
      check(`a member cannot write ${column}`, !r.ok && r.error.code === '42501', errText(r));
    }
    const both = await attempt(
      `update public.organizations set mission = 'Mine.', mission_source = $2 where id = $1`,
      [O.A, FORM_990_2023],
    );
    check(
      'a member cannot write a value and call it filed',
      !both.ok && both.error.code === '42501',
      errText(both),
    );

    await leaveAsFiled(O.B);
    await setRequest('authenticated', U.ADMIN);
    const admin = await attempt(
      `update public.organizations set mission = 'Typed by an admin.' where id = $1 ${returning}`,
      [O.B],
    );
    check(
      'an admin edit clears the source',
      admin.ok && admin.rows.length === 1 && admin.rows[0].mission_source === null,
      errText(admin),
    );

    // saveOrganizationChanges in src/lib/admin/organizations.ts writes through the service role.
    await leaveAsFiled(O.B);
    const screen = await attempt(
      `update public.organizations set description = 'Typed in the admin screen.' where id = $1 ${returning}`,
      [O.B],
    );
    check(
      'an edit through the service role clears the source too',
      screen.ok && screen.rows.length === 1 && screen.rows[0].description_source === null,
      errText(screen),
    );

    await leaveAsFiled(O.B);
    const together = await attempt(
      `update public.organizations set mission = 'A newer filing.', mission_source = $2
     where id = $1 ${returning}`,
      [O.B, FORM_990_2023],
    );
    check(
      'the import writing a value and a new source together keeps the source',
      together.ok &&
        together.rows.length === 1 &&
        together.rows[0].mission_source === FORM_990_2023,
      errText(together),
    );
    const first = await attempt(
      `update public.organizations
     set match_vector = $2::jsonb, cause_areas = $3, vector_source = 'filing_text'
     where id = $1 ${returning}`,
      [O.C, JSON.stringify(FILED_VECTOR), FILED_CAUSES],
    );
    check(
      'the import writing a first vector and its source together keeps the source',
      first.ok && first.rows.length === 1 && first.rows[0].vector_source === 'filing_text',
      errText(first),
    );

    // The refresh writes through INSERT ... ON CONFLICT (ein) DO UPDATE, with only the IRS columns.
    await leaveAsFiled(O.F);
    const refresh = await attempt(
      `insert into public.organizations (ein, slug, name, city_normalized, irs_status, source)
     values ('100000009', 'port-hueneme-harbor-cleanup-port-hueneme', 'Port Hueneme Harbor Cleanup Inc', 'Port Hueneme', 'active', 'irs_bmf')
     on conflict (ein) do update
       set name = excluded.name, city_normalized = excluded.city_normalized,
           irs_status = excluded.irs_status, source = excluded.source
     ${returning}`,
    );
    check(
      'the monthly IRS refresh leaves every source in place',
      refresh.ok &&
        refresh.rows.length === 1 &&
        SOURCE_COLUMNS.every((name) => refresh.rows[0][name] !== null),
      refresh.ok ? JSON.stringify(refresh.rows[0]) : errText(refresh),
    );

    await leaveAsFiled(O.B);
    await setRequest('anon');
    const profile = await q(
      `select mission_source, description_source, donate_url_source
     from public.organization_by_slug('ojai-valley-land-trust-ojai')`,
    );
    check(
      'the public profile read carries the sources',
      profile.length === 1 &&
        profile[0].mission_source === FORM_990_2024 &&
        profile[0].description_source === FORM_990_2024 &&
        profile[0].donate_url_source === 'https://example.org/filed',
      JSON.stringify(profile),
    );
  },
);

const REMOVABLE_FIELDS = ['mission', 'description', 'website', 'donate_url'];
const FILED_PATCHES = {
  mission: { mission: 'From the filing.', mission_source: FORM_990_2024 },
  description: { description: 'From the filing.', description_source: FORM_990_2024 },
  website: { website: 'https://example.org/filed', website_source: FORM_990_2024 },
  donate_url: {
    donate_url: 'https://example.org/filed/give',
    donate_url_source: 'https://example.org/filed',
  },
};

await scenario(
  'a field a person removed stays removed (20261110000100)',
  'service_role',
  null,
  async () => {
    for (const field of REMOVABLE_FIELDS) {
      await leaveAsFiled(O.A);
      await setRequest('authenticated', U.A);
      const r = await attempt(
        `update public.organizations set ${field} = null where id = $1
         returning ${field}_source as source, filing_removed`,
        [O.A],
      );
      check(
        `a member blanking ${field} clears its source and records the removal`,
        r.ok &&
          r.rows.length === 1 &&
          r.rows[0].source === null &&
          wrote(r.rows[0].filing_removed, [field]),
        r.ok ? JSON.stringify(r.rows[0]) : errText(r),
      );
      await setRequest('service_role');
      await q(`update public.organizations set filing_removed = '{}' where id = $1`, [O.A]);
    }

    // saveOrganizationChanges in src/lib/admin/organizations.ts writes through the service role.
    for (const field of REMOVABLE_FIELDS) {
      await leaveAsFiled(O.B);
      await q(`update public.organizations set ${field} = null where id = $1`, [O.B]);
      const others = REMOVABLE_FIELDS.filter((other) => other !== field);
      const written = await enrich(O.B, {
        ...Object.assign({}, ...REMOVABLE_FIELDS.map((f) => FILED_PATCHES[f])),
        filings_checked_at: CHECKED_AT,
      });
      const row = await enrichable(O.B);
      check(
        `the import leaves a removed ${field} blank and still writes the other fields`,
        wrote(written, others) &&
          row[field] === null &&
          row[`${field}_source`] === null &&
          wrote(row.filing_removed, [field]) &&
          others.every((other) => row[other] !== null),
        JSON.stringify({ written, row }),
      );
      await q(`update public.organizations set filing_removed = '{}' where id = $1`, [O.B]);
    }

    await leaveAsFiled(O.B);
    for (const [label, column, blank] of [
      ['spaces', 'mission', '   '],
      ['an empty string', 'description', ''],
      ['a no-break space', 'website', '\u00a0'],
    ]) {
      await q(`update public.organizations set ${column} = $2 where id = $1`, [O.B, blank]);
      const row = await enrichable(O.B);
      check(
        `a value replaced by ${label} counts as removed`,
        row.filing_removed.includes(column),
        JSON.stringify(row.filing_removed),
      );
    }

    await q(`update public.organizations set mission = null where id = $1`, [O.C]);
    await q(`update public.organizations set mission = '' where id = $1`, [O.C]);
    let row = await enrichable(O.C);
    check(
      'a blank that stays blank is not a removal',
      row.filing_removed.length === 0,
      JSON.stringify(row.filing_removed),
    );

    await q(`update public.organizations set website = null where id = $1`, [O.N]);
    row = await enrichable(O.N);
    check(
      'blanking a value someone typed is a removal too',
      wrote(row.filing_removed, ['website']),
      JSON.stringify(row.filing_removed),
    );
    const typedBack = await enrich(O.N, FILED_PATCHES.website);
    row = await enrichable(O.N);
    check(
      'so the import does not fill that one either',
      wrote(typedBack, []) && row.website === null,
      JSON.stringify({ typedBack, row }),
    );

    await q(`update public.organizations set website = 'https://example.org/typed' where id = $1`, [
      O.N,
    ]);
    await q(`update public.organizations set website = null where id = $1`, [O.N]);
    row = await enrichable(O.N);
    check(
      'removing the same field twice lists it once',
      row.filing_removed.length === 1,
      JSON.stringify(row.filing_removed),
    );

    await leaveAsFiled(O.F);
    await q(`update public.organizations set mission = null, mission_source = null where id = $1`, [
      O.F,
    ]);
    row = await enrichable(O.F);
    check(
      'a statement that writes the source with the blank is not a person removing it',
      row.filing_removed.length === 0 && row.mission === null,
      JSON.stringify(row),
    );

    await leaveAsFiled(O.A);
    await setRequest('authenticated', U.A);
    const direct = await attempt(
      `update public.organizations set filing_removed = array['mission'] where id = $1`,
      [O.A],
    );
    check(
      'a member cannot write filing_removed',
      !direct.ok && direct.error.code === '42501',
      errText(direct),
    );
    await attempt(`update public.organizations set donate_url = null where id = $1`, [O.A]);
    const lift = await attempt(
      `update public.organizations set filing_removed = '{}' where id = $1`,
      [O.A],
    );
    check(
      'a member cannot lift a removal either',
      !lift.ok && lift.error.code === '42501',
      errText(lift),
    );

    await setRequest('anon');
    const anon = await attempt(
      `update public.organizations set filing_removed = array['mission'] where id = $1 returning id`,
      [O.B],
    );
    check(
      'anon cannot write filing_removed',
      !anon.ok || anon.rows.length === 0,
      anon.ok ? `${anon.rows.length} rows` : errText(anon),
    );

    await setRequest('authenticated', U.ADMIN);
    const admin = await attempt(
      `update public.organizations set filing_removed = '{}' where id = $1 returning filing_removed`,
      [O.N],
    );
    check(
      'an admin can lift a removal',
      admin.ok && admin.rows.length === 1 && admin.rows[0].filing_removed.length === 0,
      errText(admin),
    );
    await setRequest('service_role');
    const filled = await enrich(O.N, FILED_PATCHES.website);
    row = await enrichable(O.N);
    check(
      'and then the import fills it',
      wrote(filled, ['website']) && row.website === 'https://example.org/filed',
      JSON.stringify({ filled, row }),
    );
  },
);

await scenario(
  'apply_filing_enrichment takes back only what it wrote (20261110000100)',
  'service_role',
  null,
  async () => {
    await leaveAsFiled(O.B);
    let written = await enrich(O.B, { filings_checked_at: CHECKED_AT }, null, {
      clear: ['donate_url'],
    });
    let row = await enrichable(O.B);
    check(
      'a Donate link the import wrote is cleared with its source, and said so',
      wrote(written, ['cleared:donate_url']) &&
        row.donate_url === null &&
        row.donate_url_source === null &&
        row.website === 'https://example.org/filed' &&
        row.website_source === FORM_990_2024,
      JSON.stringify({ written, row }),
    );
    check(
      "the import's own clearing does not mark the field removed",
      row.filing_removed.length === 0,
      JSON.stringify(row.filing_removed),
    );

    await leaveAsFiled(O.B);
    written = await enrich(O.B, {}, null, { clear: ['website', 'donate_url'] });
    row = await enrichable(O.B);
    check(
      'the website and the Donate link can go together',
      wrote(written, ['cleared:website', 'cleared:donate_url']) &&
        row.website === null &&
        row.website_source === null &&
        row.donate_url === null &&
        row.donate_url_source === null &&
        row.filing_removed.length === 0,
      JSON.stringify({ written, row }),
    );
    const refilled = await enrich(O.B, { ...FILED_PATCHES.website, ...FILED_PATCHES.donate_url });
    row = await enrichable(O.B);
    check(
      'a site that comes back can be written again',
      wrote(refilled, ['website', 'donate_url']) && row.website === 'https://example.org/filed',
      JSON.stringify({ refilled, row }),
    );

    await leaveAsFiled(O.F);
    await q(
      `update public.organizations set donate_url = 'https://example.org/typed/give' where id = $1`,
      [O.F],
    );
    written = await enrich(O.F, {}, null, { clear: ['website', 'donate_url'] });
    row = await enrichable(O.F);
    check(
      'a Donate link with no source stays, beside a website that goes',
      wrote(written, ['cleared:website']) &&
        row.donate_url === 'https://example.org/typed/give' &&
        row.website === null,
      JSON.stringify({ written, row }),
    );

    written = await enrich(O.N, {}, null, { clear: ['website'] });
    row = await enrichable(O.N);
    check(
      'a website someone typed is not cleared',
      wrote(written, []) && row.website === 'https://example.org',
      JSON.stringify({ written, row }),
    );

    await leaveAsFiled(O.A);
    const claimedBefore = await enrichable(O.A);
    written = await enrich(O.A, {}, null, { clear: ['website', 'donate_url'] });
    const claimedAfter = await enrichable(O.A);
    check(
      'a claimed organization loses nothing',
      wrote(written, []) && JSON.stringify(claimedAfter) === JSON.stringify(claimedBefore),
      JSON.stringify({ written, claimedAfter }),
    );

    const [partner] = await q(`select id from public.organizations where ein = $1`, [NEW_WEST_EIN]);
    await leaveAsFiled(partner.id);
    const partnerBefore = await enrichable(partner.id);
    written = await enrich(partner.id, {}, null, { clear: ['website', 'donate_url'] });
    const partnerAfter = await enrichable(partner.id);
    check(
      "a founding partner's website and Donate link stay",
      wrote(written, []) && JSON.stringify(partnerAfter) === JSON.stringify(partnerBefore),
      JSON.stringify({ written, partnerAfter }),
    );

    await leaveAsFiled(O.C);
    const otherBefore = await enrichable(O.C);
    written = await enrich(O.C, {}, null, {
      clear: ['mission', 'description', 'match_vector', 'nonsense'],
    });
    const otherAfter = await enrichable(O.C);
    check(
      'only a website or a Donate link can be taken back',
      wrote(written, []) && JSON.stringify(otherAfter) === JSON.stringify(otherBefore),
      JSON.stringify({ written, otherAfter }),
    );

    await leaveAsFiled(O.G);
    written = await enrich(
      O.G,
      { website: 'https://example.org/newer', website_source: FORM_990_2024 },
      null,
      { clear: ['donate_url'] },
    );
    row = await enrichable(O.G);
    check(
      'a new website and the old link going happen in one call',
      wrote(written, ['website', 'cleared:donate_url']) &&
        row.website === 'https://example.org/newer' &&
        row.website_source === FORM_990_2024 &&
        row.donate_url === null &&
        row.filing_removed.length === 0,
      JSON.stringify({ written, row }),
    );

    written = await enrich(
      O.G,
      { website: 'https://example.org/newest', website_source: FORM_990_2024 },
      null,
      {
        clear: ['website'],
      },
    );
    row = await enrichable(O.G);
    check(
      'a field written in the call is not also cleared',
      wrote(written, ['website']) && row.website === 'https://example.org/newest',
      JSON.stringify({ written, row }),
    );
  },
);

await scenario(
  'apply_filing_enrichment leaves hand-picked cause areas alone (20261110000100)',
  'service_role',
  null,
  async () => {
    const [before] = await q(`select cause_areas from public.organizations where id = $1`, [O.C]);
    let written = await enrich(O.C, VECTOR_PATCH, SEED_VECTOR, { causes: ['animals'] });
    let row = await enrichable(O.C);
    check(
      'cause areas that are not what the import read stay, with the vector',
      wrote(written, []) &&
        sameSet(row.cause_areas, before.cause_areas) &&
        sameObject(row.match_vector, SEED_VECTOR) &&
        row.vector_source === null,
      JSON.stringify({ written, row }),
    );

    written = await enrich(O.C, VECTOR_PATCH, SEED_VECTOR, { causes: null });
    check('a run that read no causes writes none', wrote(written, []), JSON.stringify(written));

    await q(
      `update public.organizations set cause_areas = array['education', 'youth'] where id = $1`,
      [O.F],
    );
    written = await enrich(O.F, VECTOR_PATCH, SEED_VECTOR, { causes: ['youth', 'education'] });
    check(
      'the comparison ignores order',
      wrote(written, ['match_vector', 'cause_areas']),
      JSON.stringify(written),
    );

    await q(
      `update public.organizations set cause_areas = array['education', 'youth'] where id = $1`,
      [O.G],
    );
    written = await enrich(O.G, VECTOR_PATCH, SEED_VECTOR, { causes: ['education'] });
    check(
      'a set that is only part of what is stored fails',
      wrote(written, []),
      JSON.stringify(written),
    );
    written = await enrich(O.G, VECTOR_PATCH, SEED_VECTOR, {
      causes: ['education', 'youth', 'health'],
    });
    check(
      'so does one that is more than what is stored',
      wrote(written, []),
      JSON.stringify(written),
    );

    await leaveAsFiled(O.B);
    written = await enrich(O.B, VECTOR_PATCH, { 'cause.other': 1 }, { causes: ['nonsense'] });
    row = await enrichable(O.B);
    check(
      "the import's own vector and causes are replaced whatever was read",
      wrote(written, ['match_vector', 'cause_areas']) && row.vector_source === 'filing_text',
      JSON.stringify({ written, row }),
    );
  },
);

await scenario(
  'the same causes in another order are not an edit (20261110000100)',
  'service_role',
  null,
  async () => {
    const filedCauses = ['environment', 'animals'];
    const setUp = async () => {
      await leaveAsFiled(O.A);
      await q(`update public.organizations set vector_source = null where id = $1`, [O.A]);
      await q(
        `update public.organizations set cause_areas = $2, vector_source = 'filing_text' where id = $1`,
        [O.A, filedCauses],
      );
    };

    await setUp();
    await setRequest('authenticated', U.A);
    const same = await attempt(
      `update public.organizations set cause_areas = $2 where id = $1 returning vector_source, cause_areas`,
      [O.A, ['animals', 'environment']],
    );
    check(
      'a form sending the same causes in its own order keeps vector_source',
      same.ok && same.rows.length === 1 && same.rows[0].vector_source === 'filing_text',
      same.ok ? JSON.stringify(same.rows[0]) : errText(same),
    );

    for (const [label, causes] of [
      ['one fewer', ['environment']],
      ['one more', ['environment', 'animals', 'health']],
      ['a swap', ['environment', 'health']],
    ]) {
      await setRequest('service_role');
      await setUp();
      await setRequest('authenticated', U.A);
      const edited = await attempt(
        `update public.organizations set cause_areas = $2 where id = $1 returning vector_source`,
        [O.A, causes],
      );
      check(
        `${label} is an edit and clears vector_source`,
        edited.ok && edited.rows.length === 1 && edited.rows[0].vector_source === null,
        edited.ok ? JSON.stringify(edited.rows[0]) : errText(edited),
      );
    }
  },
);

await scenario(
  'a look at the filings that changes nothing moves no dates (20261110000100)',
  'service_role',
  null,
  async () => {
    const LONG_AGO = '2020-01-01T00:00:00.000Z';
    const ageUpdatedAt = async (org) => {
      await db.exec('reset role');
      await q(`alter table public.organizations disable trigger organizations_set_updated_at`);
      await q(`update public.organizations set updated_at = $2 where id = $1`, [org, LONG_AGO]);
      await q(`alter table public.organizations enable trigger organizations_set_updated_at`);
      await setRequest('service_role');
    };
    const updatedAt = async (org) => {
      const [row] = await q(`select updated_at from public.organizations where id = $1`, [org]);
      return new Date(row.updated_at).toISOString();
    };

    await ageUpdatedAt(O.C);
    await enrich(O.C, { filings_checked_at: CHECKED_AT });
    let row = await enrichable(O.C);
    check(
      'filings_checked_at alone leaves updated_at',
      (await updatedAt(O.C)) === LONG_AGO &&
        new Date(row.filings_checked_at).toISOString() === CHECKED_AT,
      await updatedAt(O.C),
    );

    await leaveAsFiled(O.F);
    await ageUpdatedAt(O.F);
    await enrich(O.F, { filings_checked_at: CHECKED_AT });
    check(
      "the same on a row holding the import's values and sources",
      (await updatedAt(O.F)) === LONG_AGO,
      await updatedAt(O.F),
    );

    await ageUpdatedAt(O.G);
    await q(`update public.organizations set filings_checked_at = $2 where id = $1`, [
      O.G,
      CHECKED_AT,
    ]);
    check(
      'the same for a plain update of that column',
      (await updatedAt(O.G)) === LONG_AGO,
      await updatedAt(O.G),
    );

    await ageUpdatedAt(O.N);
    await enrich(O.N, { ...FILED_PATCHES.description, filings_checked_at: CHECKED_AT });
    check(
      'a run that writes something moves updated_at',
      (await updatedAt(O.N)) !== LONG_AGO,
      await updatedAt(O.N),
    );

    await leaveAsFiled(O.B);
    await ageUpdatedAt(O.B);
    await enrich(O.B, { filings_checked_at: CHECKED_AT }, null, { clear: ['donate_url'] });
    check(
      'taking a link back moves updated_at',
      (await updatedAt(O.B)) !== LONG_AGO,
      await updatedAt(O.B),
    );

    await ageUpdatedAt(O.X);
    await q(
      `update public.organizations set phone = '805-555-0100', filings_checked_at = $2 where id = $1`,
      [O.X, CHECKED_AT],
    );
    check(
      'another column changing in the same statement moves updated_at',
      (await updatedAt(O.X)) !== LONG_AGO,
      await updatedAt(O.X),
    );

    await ageUpdatedAt(O.X);
    await q(`update public.organizations set phone = '805-555-0199' where id = $1`, [O.X]);
    check(
      'an ordinary edit still moves updated_at',
      (await updatedAt(O.X)) !== LONG_AGO,
      await updatedAt(O.X),
    );
  },
);

await scenario(
  'apply_filing_enrichment never swaps a label for an older tax year (20261110000100)',
  'service_role',
  null,
  async () => {
    await leaveAsFiled(O.B);
    let written = await enrich(O.B, {
      mission: 'From an older return.',
      mission_source: FORM_990_2023,
      description: 'From an older return.',
      description_source: FORM_990_2023,
      website: 'https://example.org/older',
      website_source: 'Form 990-N, tax year 2023',
    });
    let row = await enrichable(O.B);
    check(
      'an older label replaces nothing',
      wrote(written, []) &&
        row.mission === 'Filed mission.' &&
        row.mission_source === FORM_990_2024 &&
        row.website === 'https://example.org/filed',
      JSON.stringify({ written, row }),
    );

    written = await enrich(O.B, {
      mission: 'From an amended return.',
      mission_source: FORM_990_2024,
    });
    row = await enrichable(O.B);
    check(
      'the same tax year still replaces',
      wrote(written, ['mission']) && row.mission === 'From an amended return.',
      JSON.stringify({ written, row }),
    );

    written = await enrich(O.B, {
      donate_url: 'https://example.org/filed/give2',
      donate_url_source: 'https://example.org/somewhere-else',
    });
    row = await enrichable(O.B);
    check(
      'a Donate link has a page and no tax year, so it is not compared',
      wrote(written, ['donate_url']) && row.donate_url === 'https://example.org/filed/give2',
      JSON.stringify({ written, row }),
    );
  },
);

await scenario(
  'a filing label names a form and a tax year (20261110000100)',
  'service_role',
  null,
  async () => {
    const setLabel = (column, label) =>
      attempt(`update public.organizations set ${column} = $2 where id = $1 returning id`, [
        O.B,
        label,
      ]);
    for (const label of [
      'Form 990, tax year 2024',
      'Form 990-EZ, tax year 2023',
      'Form 990-PF, tax year 2022',
      'Form 990-N, tax year 2021',
    ]) {
      const r = await setLabel('mission_source', label);
      check(`mission_source takes ${JSON.stringify(label)}`, r.ok, errText(r));
    }
    for (const label of [
      'form 990, tax year 2024',
      'Form 990 tax year 2024',
      'Form 990-T, tax year 2024',
      'Form 990, tax year 24',
      'Form 990, tax year 2024 ',
      'Form 990, tax year 2024\n',
      'IRS Form 990, tax year 2024',
      'filing_text',
      '',
    ]) {
      const r = await setLabel('mission_source', label);
      check(
        `mission_source refuses ${JSON.stringify(label)}`,
        !r.ok && r.error.code === '23514',
        errText(r),
      );
    }
    for (const column of ['description_source', 'website_source']) {
      const good = await setLabel(column, 'Form 990-EZ, tax year 2024');
      const bad = await setLabel(column, 'Form 990EZ, tax year 2024');
      check(
        `${column} takes a label and refuses a malformed one`,
        good.ok && !bad.ok && bad.error.code === '23514',
        `${errText(good)}; ${errText(bad)}`,
      );
    }
    const page = await setLabel('donate_url_source', 'https://example.org/support');
    const vector = await setLabel('vector_source', 'filing_text');
    check(
      'donate_url_source takes a page and vector_source takes filing_text',
      page.ok && vector.ok,
      `${errText(page)}; ${errText(vector)}`,
    );

    const before = await enrichable(O.C);
    const malformed = await attempt(`select public.apply_filing_enrichment($1, $2::jsonb)`, [
      O.C,
      JSON.stringify({ mission: 'Filed mission.', mission_source: 'Form 990, 2024' }),
    ]);
    const after = await enrichable(O.C);
    check(
      'apply_filing_enrichment refuses a malformed label and writes nothing',
      !malformed.ok &&
        malformed.error.code === '23514' &&
        JSON.stringify(after) === JSON.stringify(before),
      errText(malformed),
    );
  },
);

await scenario(
  'match_candidates says whether a donor can act on a candidate (20261110000100)',
  'service_role',
  null,
  async () => {
    const site = 'https://example.org/site';
    const give = 'https://example.org/give';
    for (const [label, website, donateUrl, expected] of [
      ['a website only', site, null, true],
      ['a Donate link only', null, give, true],
      ['both', site, give, true],
      ['neither', null, null, false],
      ['empty strings', '', '', false],
      ['spaces only', '   ', ' ', false],
      ['tabs and line breaks only', '\t\n', '\r\n', false],
      ['a no-break space and an ideographic space only', '\u00a0', '\u3000', false],
      ['a blank website beside a Donate link', '   ', give, true],
      ['a website beside a blank Donate link', site, '   ', true],
    ]) {
      await q(`update public.organizations set website = $2, donate_url = $3 where id = $1`, [
        O.F,
        website,
        donateUrl,
      ]);
      const rows = await q(`select can_act from public.match_candidates() where id = $1`, [O.F]);
      check(
        `can_act is ${expected} with ${label}`,
        rows.length === 1 && rows[0].can_act === expected,
        JSON.stringify(rows),
      );
    }
    const every = await q(`select can_act from public.match_candidates()`);
    check(
      'can_act is true or false on every row, never null',
      every.length > 0 && every.every((r) => typeof r.can_act === 'boolean'),
      `${every.length} rows`,
    );

    const definition = await q(
      `select p.proargnames[array_upper(p.proargnames, 1)] as last_column, p.prosecdef, p.proconfig
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'match_candidates'`,
    );
    check(
      'can_act is the last column of the one match_candidates(), security definer with search_path public',
      definition.length === 1 &&
        definition[0].last_column === 'can_act' &&
        definition[0].prosecdef === true &&
        (definition[0].proconfig ?? []).includes('search_path=public'),
      JSON.stringify(definition),
    );
    const grants = await q(
      `select r.rolname, has_function_privilege(r.oid, 'public.match_candidates()', 'execute') as can
       from pg_roles r
       where r.rolname in ('anon', 'authenticated', 'service_role')`,
    );
    const can = Object.fromEntries(grants.map((g) => [g.rolname, g.can]));
    check(
      'only the service role may execute the recreated match_candidates()',
      can.service_role === true && can.anon === false && can.authenticated === false,
      JSON.stringify(can),
    );
    await setRequest('anon');
    const anon = await attempt(`select count(*) from public.match_candidates()`);
    check('anon cannot execute it', !anon.ok && anon.error.code === '42501', errText(anon));
    await setRequest('authenticated', U.A);
    const member = await attempt(`select count(*) from public.match_candidates()`);
    check(
      'a member cannot execute it',
      !member.ok && member.error.code === '42501',
      errText(member),
    );
  },
);

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

let lastScenario = '';
for (const r of results) {
  if (r.scenario !== lastScenario) {
    console.log(`\n${r.scenario}`);
    lastScenario = r.scenario;
  }
  const show = !r.ok || VERBOSE;
  console.log(
    `  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${show && r.detail ? `\n          ${r.detail.replace(/\n/g, '\n          ')}` : ''}`,
  );
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
await db.close();
process.exit(failed.length === 0 ? 0 : 1);
