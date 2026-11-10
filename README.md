# vcnonprofits.org

The site of Ventura County Nonprofits, a coalition for the nonprofits of Ventura County,
California. It has four parts: a Policy Agenda that organizations sign, a Directory of nonprofits
across the county drawn from public IRS records, a News feed of what members publish, and Donor
Match, a twelve-question quiz that matches donors to organizations. It is also a membership
business: nonprofits pay an annual membership to claim and verify their profile and post News,
and more to be Featured in Donor Match, where every Featured placement is labeled.

## Stack

- Next.js 16.4 (App Router, TypeScript, Turbopack) with React 19.3
- Tailwind 4, with the VCN design tokens from `design/tokens.json`
- Supabase: Postgres with row level security on every table, Auth (magic link only), Storage
- Stripe: Checkout, Billing and the Customer Portal; webhooks drive membership state
- Resend for email
- Vitest 5 for tests, and PGlite for the database checks
- Netlify for hosting: Next.js through Netlify's own adapter, plus scheduled and background
  functions for the jobs
- pnpm 12.15 and Node 22

## Run it locally

```
pnpm install
pnpm dev
```

Then open http://localhost:3300.

With no `.env.local` the site runs in preview mode: pages read the sample data in `data/fixtures`
(the October 2026 IRS import and a few sample stories), Donor Match results are kept in
`.cache/quiz-results`, and sign-in, claims, the dashboard, the admin and checkout show a notice
that they need a Supabase project. To work against a real project, copy `.env.example` to
`.env.local` and fill it in; `.env.example` says what each variable is for.

The scheduled jobs also run locally through their routes under `/api/cron` (`rss`,
`irs-refresh`, `reconcile`, `admin-digest`) once `CRON_SECRET` is set in `.env.local`:

```
curl -H "Authorization: Bearer <your CRON_SECRET>" http://localhost:3300/api/cron/reconcile
```

Without the secret they answer 401; without Supabase, 503 with the missing variables named.

## Scripts

| Script                 | What it does                                                                                             |
| ---------------------- | -------------------------------------------------------------------------------------------------------- |
| `pnpm dev`             | Next.js dev server on port 3300                                                                          |
| `pnpm build`           | Production build (`next build`); must pass before a phase is marked done                                 |
| `pnpm build:functions` | Bundles `netlify/functions-src` into `netlify/functions/*.mjs` (`scripts/build-functions.mjs`)           |
| `pnpm start`           | Serves the last build on port 3300                                                                       |
| `pnpm lint`            | ESLint, then Prettier in check mode                                                                      |
| `pnpm lint:fix`        | ESLint with fixes, then Prettier writes                                                                  |
| `pnpm typecheck`       | TypeScript with no output (`tsc --noEmit`)                                                               |
| `pnpm test`            | Every Vitest test once, with the Donor Match founding partner clearance report                           |
| `pnpm test:watch`      | Vitest in watch mode                                                                                     |
| `pnpm db:types`        | Regenerates `src/lib/supabase/database.types.ts` from a project (Supabase CLI, `SUPABASE_PROJECT_ID`)    |
| `pnpm db:check`        | Applies every migration and the seed to PGlite and runs the row level security checks                    |
| `pnpm seed:irs`        | Downloads the IRS EO BMF and imports Ventura County (`--dry-run`, `--refresh`, `--fresh`, `--cache-dir`) |
| `pnpm seed:propublica` | ProPublica revenue enrichment; refuses to run without `--terms-confirmed`                                |
| `pnpm seed:filings`    | Fills profiles from IRS filings (`--dry-run`, `--limit`, `--report`, `--skip-sites`, `--refresh-sites`)  |
| `pnpm tokens`          | Regenerates `src/design/tokens.css` from `src/design/tokens.json`                                        |

To rehearse a production build on a laptop, set `CONTEXT=production` and a real https
`NEXT_PUBLIC_SITE_URL` for `pnpm build`; without them the build is a development build.

## Repo layout

```
CLAUDE.md                 repo conventions
SPEC.md                   the product brief
CHANGELOG.md              one line per shipped change, assumptions, open questions
design/                   the VCN design kit, unchanged: BRAND.md, tokens, fonts, logos, components
docs/                     LAUNCH.md and PHASE1-SIGNOFF.md
netlify.toml              Netlify build settings
netlify/functions-src/    the four scheduled and four background functions (TypeScript)
netlify/functions/        their bundles, generated by pnpm build:functions and gitignored
public/                   fonts and logos only
scripts/                  seed-irs.ts, enrich-filings.ts, enrich-propublica.ts, tokens.ts,
                          build-functions.mjs, db-check/
src/app/                  routes (SPEC section 3), route handlers under api/
src/components/           ui/ (the seven kit components), form/, content/ and page composites
src/config/site.ts        site name, address, navigation, contact fields
src/data/                 cities, cause areas, NTEE map, IRS codes, the county ZIP list
src/design/               tokens.json and the generated tokens.css
src/lib/                  admin, auth, claims, cron, data, email, env, irs, jobs, match, news,
                          rss, stripe, supabase
src/proxy.ts              refreshes the Supabase session cookie (the Next.js 16 proxy)
supabase/                 migrations, seed.sql and the database README
data/                     generated fixtures for preview mode, and the reference list
```

## Docs

- [SPEC.md](SPEC.md): what to build, the phases and the open items for Luke (section 14)
- [CLAUDE.md](CLAUDE.md): the hard rules and working style for this repo
- [design/BRAND.md](design/BRAND.md): voice, color, type, layout and accessibility rules
- [CHANGELOG.md](CHANGELOG.md): every shipped change, the assumptions made and the open questions
- [docs/LAUNCH.md](docs/LAUNCH.md): the launch checklist, step by step
- [docs/PHASE1-SIGNOFF.md](docs/PHASE1-SIGNOFF.md): the IRS seed numbers to sign off
- [supabase/README.md](supabase/README.md): migrations, auth, the service role rule and storage
- [src/lib/stripe/README.md](src/lib/stripe/README.md): the Stripe setup checklist
- [src/lib/email/supabase-auth-templates.md](src/lib/email/supabase-auth-templates.md): the
  Supabase auth emails and SMTP settings
- [data/README.md](data/README.md): the fixtures and how they are generated

## Hosting

The site is hosted on Netlify. `netlify.toml` builds the functions and then the site
(`pnpm build:functions && pnpm build`, publish `.next`, Node 22), and Netlify deploys Next.js 16
with its own adapter, so there is no plugin to add. Every page, route handler and server action
has 60 seconds. The long jobs (the hourly RSS import, the monthly IRS refresh, the nightly Featured
reconcile and the weekly admin digest) run as background functions with up to 15 minutes, started
by scheduled functions that run only on the published production deploy. A deploy preview without
Supabase variables runs in preview mode. [docs/LAUNCH.md](docs/LAUNCH.md) has the setup.
