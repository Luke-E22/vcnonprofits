# Launch checklist

The steps that need an account, in the order to do them. Each step says where to click or what to
run, and how to know it worked. Tick the boxes as you go. Where a step waits on an answer that is
still open (SPEC.md section 14 or the open questions in CHANGELOG.md), it says so and points to
step 9.

Keys, the cron secret and the database password go into Netlify, Supabase, Stripe, Resend, your
password manager or your local `.env.local`. Never into a commit, a chat or an email.

Placeholders used below: `<site-name>` is the name Netlify gives the site in step 4, so the
Netlify address is `https://<site-name>.netlify.app`. `<your CRON_SECRET>` is the value you make
in step 4.

## Before you start

- [ ] Accounts: GitHub, Supabase, Netlify, Stripe and Resend, plus Plausible if you choose it in
      step 8.
- [ ] The domain vcnonprofits.org, with access to its DNS settings.
- [ ] On this Mac: Node 22 (`node --version`), pnpm 12.15.0 (`pnpm --version`; `corepack enable`
      sets it up from the `packageManager` field of `package.json`) and GitHub Desktop.
- [ ] Run the local checks once from `/Users/lukemac/vcnonprofits`:

  ```
  pnpm install
  pnpm typecheck
  pnpm lint
  pnpm test
  pnpm build
  pnpm db:check
  ```

  Worked when: every command ends without an error. `pnpm db:check` applies every migration to an
  in-process Postgres and runs the row level security checks (`scripts/db-check/README.md`).

## How Netlify runs this site

Read this once. The steps below rely on it.

- **60 seconds per request.** Every page, route handler and server action runs in a synchronous
  function with a 60 second limit. Sign-in, the quiz, checkout and the Stripe webhook fit. The
  routes under `/api/cron` are for a manual run and for local development, and on Netlify they
  are bound by the same 60 seconds: `/api/cron/rss` stops starting feeds after 50 seconds and
  leaves the rest for the next run, and `/api/cron/irs-refresh` cannot finish a refresh. On
  Netlify, start the IRS refresh with Run now on `cron-irs-refresh` or with Run the IRS refresh
  now on `/admin/data`.
- **Background functions do the long jobs.** `rss-import-background`, `irs-refresh-background`,
  `reconcile-background` and `admin-digest-background` (in `netlify/functions-src`) run for up to
  15 minutes. Netlify answers the caller 202 at once and the job runs after that. Each one refuses
  a request without `Authorization: Bearer <CRON_SECRET>`, and each logs its result instead of
  throwing, so Netlify does not retry a failed job a minute later. The RSS import runs again the
  next hour, and the IRS refresh can be run again from `/admin/data`.
- **Scheduled functions only start them.** A scheduled function has a 30 second limit and runs
  only on the published production deploy, never on a deploy preview or a branch deploy. Each one
  POSTs to its background function with the cron secret and answers 202.

  | Scheduled function  | Schedule (UTC) | When, Pacific time                  | Starts                    |
  | ------------------- | -------------- | ----------------------------------- | ------------------------- |
  | `cron-rss`          | `17 * * * *`   | Every hour at 17 minutes past       | `rss-import-background`   |
  | `cron-reconcile`    | `15 10 * * *`  | Daily, 3:15 AM PDT or 2:15 AM PST   | `reconcile-background`    |
  | `cron-irs-refresh`  | `30 11 2 * *`  | The 2nd, 4:30 AM PDT or 3:30 AM PST | `irs-refresh-background`  |
  | `cron-admin-digest` | `0 15 * * 1`   | Mondays, 8 AM PDT or 7 AM PST       | `admin-digest-background` |

- **Environment variables.** A variable reaches the functions at runtime only with the Functions
  scope. `NEXT_PUBLIC_` values are written into the site when it builds, so after changing one,
  deploy again.
- **Deploy previews run in preview mode.** A deploy preview or branch deploy reads the sample data
  in `data/fixtures` unless the Supabase variables have a value for that deploy context. With the
  setup in step 4 (values for Production only), a preview never touches the production database,
  sends no email and takes no payment. The production deploy refuses preview mode.
- **Size limits.** Request and response bodies are capped at 6 MB (binary uploads at about
  4.5 MB), and a request to a background function at 256 KB. Claim documents (up to 10 MB) and
  logos go from the browser straight to Supabase Storage, so the cap does not reach them.
- **Generated functions.** `pnpm build:functions` bundles `netlify/functions-src` into
  `netlify/functions`, which is gitignored and rebuilt on every deploy. Do not put files there by
  hand, and do not add a Next.js plugin to `netlify.toml`: Netlify deploys Next.js 16 on its own.

## 1. GitHub

- [ ] Open GitHub Desktop. Choose File, Add local repository, and pick
      `/Users/lukemac/vcnonprofits`.
- [ ] Click Publish repository. Keep it private if you like; Netlify can read a private
      repository once you grant it access in step 4.

  Worked when: the repository page on GitHub lists the files and the latest commit, and shows no
  `.env.local`, `.cache` or `netlify/functions` (all three are gitignored).

- [ ] Confirm the CI workflow runs green. On GitHub, open the Actions tab: the push starts the
      workflow defined under `.github/workflows/`. Wait for the green check. If the tab says there
      are no workflows, the repository has none yet; run the local checks above before each push
      until one is added.

## 2. Supabase

- [ ] **Create the project.** In Supabase, create a new project and pick the US West region,
      the one nearest Ventura County. Save the database password in your password manager.

  Worked when: the project dashboard opens and shows the project as running.

- [ ] **Confirm New West Symphony's EIN and website first** (SPEC 14 item 5). `supabase/seed.sql`
      has EIN 77-0406042 (`770406042`) and website `https://newwestsymphony.org`, read from the
      October 2026 IRS file and the orchestra's own site. If either is wrong, change it in
      `supabase/seed.sql` and in the matching constants (`NEW_WEST_SYMPHONY_EIN` in
      `src/lib/match/vectors.ts`, `FOUNDING_PARTNER_WEBSITES` in `src/lib/irs/run-import.ts`),
      run `pnpm test`, and commit before you run the seed. Startup Ventura's website,
      `https://startupventura.com`, was confirmed on October 28, 2026 and is in the seed.

- [ ] **Apply the migrations in order.** Either path in `supabase/README.md` works.
  - SQL editor (nothing to install): open SQL editor, then paste and run each file in
    `supabase/migrations` in filename order, all twelve, from `20261027000100_extensions.sql` to
    `20261110000100_filing_enrichment.sql`. Each depends on the one before it.
  - Supabase CLI: `supabase link --project-ref <project-ref>`, then `supabase db push`.

  Worked when: Table editor lists organizations, profiles, org_claims, memberships, news_items,
  rss_feeds, quiz_results, policy_positions, sign_ons, settings, import_review, import_logs and
  featured_waitlist, and Storage lists the `logos` and `claim-evidence` buckets. This query
  returns 0 (no table without row level security):

  ```sql
  select count(*) from pg_tables where schemaname = 'public' and not rowsecurity;
  ```

- [ ] **Run the seed.** Paste and run `supabase/seed.sql` in the SQL editor (or
      `psql "$DATABASE_URL" -f supabase/seed.sql`). It is safe to run again.

  Worked when: this returns the three founding partners, New West Symphony Association, Serra
  Cross Conservancy and Startup Ventura, with founding_partner, featured and verified true on
  each. New West Symphony Association and Startup Ventura are countywide true with all ten
  cities; Serra Cross Conservancy is countywide false with cities_served {Ventura}, so Donor Match
  features it only for donors in Ventura:

  ```sql
  select name, founding_partner, featured, verified, countywide, cities_served
  from public.organizations
  order by name;
  ```

- [ ] **Set the auth URLs.** Under Authentication, URL configuration:
  - Site URL: `https://<site-name>.netlify.app` until the domain is live, then
    `https://vcnonprofits.org` (step 7). If the Netlify site does not exist yet, come back to this
    after step 4.
  - Redirect URLs: add `https://vcnonprofits.org/**`, `https://<site-name>.netlify.app/**` and
    `http://localhost:3300/**`. Add the deploy preview pattern
    `https://deploy-preview-*--<site-name>.netlify.app/**` only if you give deploy previews their
    own Supabase variables (step 4); with production values only, previews never sign anyone in.

  The magic link returns to `/auth/callback` on the address that asked for it, so each address
  needs its `/**` entry.

  Worked when: the list shows those entries. The real test is the sign-in in step 10.

- [ ] **Providers.** Under Authentication, Providers: Email on, Confirm email off, Secure email
      change on, no social providers (`supabase/README.md`).

- [ ] **Paste the email templates.** Under Authentication, Email templates, paste the subject and
      body of each template in `src/lib/email/supabase-auth-templates.md`: Magic link, Confirm
      signup, Change email address and Reset password.

  Worked when: each template's preview shows the Ventura County Nonprofits wording.

- [ ] **Turn on custom SMTP through Resend.** Do this after step 3, once the domain is verified in
      Resend. Under Authentication, SMTP settings, enter the Resend values listed in
      `src/lib/email/supabase-auth-templates.md` (host, port, username `resend`, the Resend API
      key as the password, the `EMAIL_FROM` address as the sender, Ventura County Nonprofits as
      the sender name).

  Worked when: a sign-in email arrives from your own address instead of Supabase's sender, and
  shows in Resend's email log.

- [ ] **Make yourself an admin.** Your profile row appears the first time you sign in on the site
      (after step 4); before that, you can add your address under Authentication, Users. Then run
      this in the SQL editor with your sign-in address in place of the placeholder:

  ```sql
  update public.profiles
  set role = 'admin'
  where lower(email) = lower('you@example.com')
  returning id, email, role;
  ```

  Worked when: one row comes back with role `admin`, and after a reload the site header shows
  Admin and `/admin` opens. No row means the profile does not exist yet: sign in once, then run
  it again.

## 3. Resend

- [ ] **Verify the sending domain.** In Resend, under Domains, add `vcnonprofits.org`. Add the TXT
      and MX records Resend lists at the DNS host for vcnonprofits.org, with the names and values
      exactly as Resend shows them. If you will move DNS to Netlify in step 7, add the same
      records in Netlify DNS before you switch nameservers.

  Worked when: Resend shows the domain as verified.

- [ ] **Create an API key** with sending access. It is `RESEND_API_KEY` in step 4 and the SMTP
      password in step 2.

- [ ] **Choose `EMAIL_FROM`**: an address at the verified domain, written the way `.env.example`
      shows it, `Ventura County Nonprofits <hello@vcnonprofits.org>`, or with the address you
      choose. The emails say "reply to this email", so pick an inbox someone reads.

  Worked when: the emails in step 10 arrive from that address and appear in Resend's email log.

## 4. Netlify

Netlify's interface calls a site a project in some places. These steps say site.

- [ ] **Create the site from GitHub.** In Netlify, add a new site, import an existing project
      from GitHub, and pick the repository. Grant Netlify access to it if asked.

- [ ] **Confirm the build settings come from `netlify.toml`.** Netlify should show build command
      `pnpm build:functions && pnpm build`, publish directory `.next` and functions directory
      `netlify/functions`. Leave those fields as they are; there is no Next.js plugin to add.
      Netlify installs pnpm 12.15.0 through Corepack from `package.json` and uses Node 22 from
      `netlify.toml`.

- [ ] **Set the environment variables** under Site configuration, Environment variables, from
      `.env.example`. Leave All scopes selected on every variable (Netlify's default), so the
      build and the functions both see it. Give each one a value for the Production deploy
      context only, so deploy previews and branch deploys stay in preview mode (see How Netlify
      runs this site). If one starts a deploy before the variables are in, set them and deploy
      again.

  | Variable                        | Where the value comes from                             | Read when                                      |
  | ------------------------------- | ------------------------------------------------------ | ---------------------------------------------- |
  | `NEXT_PUBLIC_SUPABASE_URL`      | Supabase, Project settings, API: the project URL       | Build (written into the site) and functions    |
  | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase, Project settings, API: the anon public key   | Build (written into the site)                  |
  | `SUPABASE_SERVICE_ROLE_KEY`     | Supabase, Project settings, API: the service role key  | Functions (needs the Functions scope)          |
  | `STRIPE_SECRET_KEY`             | Stripe, Developers, API keys (test mode first, step 6) | Functions                                      |
  | `STRIPE_WEBHOOK_SECRET`         | The signing secret of the webhook endpoint (step 6)    | Functions                                      |
  | `STRIPE_PRICE_MEMBER_QUARTERLY` | The Price id of Member quarterly (step 6)              | Functions                                      |
  | `STRIPE_PRICE_MEMBER_MONTHLY`   | The Price id of Member monthly (step 6)                | Functions                                      |
  | `STRIPE_PRICE_MEMBER_WEEKLY`    | The Price id of Member weekly (step 6)                 | Functions                                      |
  | `STRIPE_PRICE_FEATURED`         | The Price id of the Featured add-on (step 6)           | Functions                                      |
  | `RESEND_API_KEY`                | Resend, API keys (step 3)                              | Functions                                      |
  | `EMAIL_FROM`                    | The sender you chose in step 3                         | Functions                                      |
  | `CRON_SECRET`                   | Make one with the command below                        | Functions (the eight functions, `/admin/data`) |
  | `NEXT_PUBLIC_SITE_URL`          | Leave unset at first; see below                        | Build (written into the site)                  |
  | `NEXT_PUBLIC_PLAUSIBLE_DOMAIN`  | Only if you choose Plausible in step 8                 | Build (written into the site)                  |

  Make the cron secret on this Mac and paste it straight into Netlify (keep a copy in your
  password manager only):

  ```
  node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
  ```

  Do not set `CONTEXT`, `URL`, `DEPLOY_PRIME_URL` or `VCN_DEPLOY_CONTEXT`: Netlify sets the first
  three itself at build time, and `next.config.ts` and `scripts/build-functions.mjs` turn them
  into the deploy context and the site address. `SUPABASE_PROJECT_ID` and
  `PROPUBLICA_USER_AGENT` are for scripts on this Mac; Netlify does not need them.

  `NEXT_PUBLIC_SITE_URL` can stay unset: a production build then uses Netlify's `URL`, which is
  the netlify.app address now and your primary custom domain after step 7. If you set it, set it
  for the Production context only, or every deploy preview links to the live site.

  Without the Functions scope on the server values, the background jobs answer 503, no email goes
  out, `/join` shows "Pricing to be confirmed" and checkout refuses.

- [ ] **Deploy.** Under Deploys, trigger a deploy of the main branch.

  Worked when: the deploy is published and its log shows:
  - the build command `pnpm build:functions && pnpm build`;
  - `Built 8 Netlify functions.`, after one line for each `netlify/functions/*.mjs` file;
  - `VCN_DEPLOY_CONTEXT set at build time: production`;
  - `NEXT_PUBLIC_SITE_URL set at build time: https://<site-name>.netlify.app`.

- [ ] **Check the eight functions.** Under Logs, Functions (or the deploy summary), find the four
      scheduled functions, `cron-rss`, `cron-reconcile`, `cron-irs-refresh` and
      `cron-admin-digest`, each with its schedule from the table above, and the four background
      functions, `rss-import-background`, `irs-refresh-background`, `reconcile-background` and
      `admin-digest-background`. Netlify also lists the function it makes for the Next.js server.

- [ ] **Check the site reads the database.** Open `https://<site-name>.netlify.app/directory`.

  Worked when: it lists the three founding partners and nothing else (the IRS seed is step 5).

- [ ] **Check the functions see the secrets.** Run the manual reconcile route, with your secret in
      place of the placeholder:

  ```
  curl -s -H "Authorization: Bearer <your CRON_SECRET>" https://<site-name>.netlify.app/api/cron/reconcile
  ```

  Worked when: the answer starts `{"ok":true,"featuredChanged":`. A 401 means the secret does not
  match `CRON_SECRET`; a 503 that names Supabase variables means they lack the Functions scope or
  a Production value.

- [ ] Go back to step 2 and set the Supabase Site URL and redirect URLs with the real
      `<site-name>`, then make yourself an admin.

## 5. First data

- [ ] **Sign off the import first.** `docs/PHASE1-SIGNOFF.md` lists what to sign off: the count
      by city, the ZIP list in `src/data/ventura-county-zips.ts` (SPEC 14 item 4) and whether
      501(c)(4) and 501(c)(6) organizations are listed (SPEC 14 item 3). The seed (step 2) must
      already be in.

- [ ] **Put the production keys in `.env.local`** on this Mac (the file is gitignored). The import
      needs only these two:

  ```
  NEXT_PUBLIC_SUPABASE_URL=<the project URL>
  SUPABASE_SERVICE_ROLE_KEY=<the service role key>
  ```

  Leave `NEXT_PUBLIC_SUPABASE_ANON_KEY` out and `pnpm dev` stays in preview mode on this Mac.

- [ ] **Run the IRS seed** against the production database:

  ```
  pnpm seed:irs
  ```

  It downloads the IRS Exempt Organizations Business Master File for California (or reuses a
  copy in `.cache/irs` that is under a week old; `--fresh` downloads again), keeps the Ventura
  County rows and prints a summary with the file's date.

  Worked when: the summary matches `docs/PHASE1-SIGNOFF.md` for the October 2026 file: 3,855
  organizations (501(c)(3) 3,642, 501(c)(4) 117, 501(c)(6) 96), the count by city in its table and
  1,200 rows for review. A newer IRS file moves these a little; the summary names the file's
  month. Then `/admin/data` shows the import with its counts, the home page shows its Stats with
  their source lines, and `/directory` lists the county's organizations.

- [ ] **Apply the filing import's migration, if this database was set up before it existed.** A
      project that ran all twelve migrations in step 2 already has it. Otherwise open SQL editor,
      then paste and run `supabase/migrations/20261110000100_filing_enrichment.sql`. The code and
      this migration can ship in either order: until it is applied the site shows no filing source
      lines and Donor Match ranks by score alone.

  Worked when: this returns 7:

  ```sql
  select count(*)
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'organizations'
    and column_name in ('mission_source', 'description_source', 'website_source',
                        'donate_url_source', 'vector_source', 'filings_checked_at',
                        'filing_removed');
  ```

- [ ] **Rehearse the filing import.** It fills blank profiles from public IRS filings: mission,
      description, website, Donate link and Donor Match data (SPEC 7.6). This run writes nothing
      to the database:

  ```
  pnpm seed:filings --dry-run
  ```

  It downloads the IRS e-file index and the Form 990-N file into `.cache/irs-filings`, reads each
  organization's latest return and checks each filed website, at most four page fetches per site.
  All of that stays on disk, so the real run does not repeat it. A saved site check lasts 30 days,
  and only until the check's own rules change.

  Worked when: the last lines start with `Dry run: nothing was written.` and count what a real
  run would write. `Missions` should be near 1,289, what the county's 1,550 returns gave in
  November 2026; newer IRS files move it a little. Any failure names the organization in the
  lines above.

- [ ] **Run the filing import** against the production database. It stops before doing any work if
      the migration is not in, and names the file to apply.

  ```
  pnpm seed:filings
  ```

  Worked when: the last lines start with `Done.`, `/admin/data` lists a run with the source
  `irs_filings` and its counts, and a profile that was blank shows a mission with a line under it
  such as `Source: IRS Form 990, tax year 2024, as filed by this organization.` A claimed
  organization and any field someone has edited or removed are left as they were.

- [ ] **Run `pnpm seed:filings` again once a month,** after the IRS refresh on the 2nd, with the
      same two keys in `.env.local`. No scheduled function runs it. The IRS adds returns through
      the year and the refresh adds organizations. A re-run fills what is still blank and updates
      only what the import wrote itself, so member and admin edits stay. A field someone removed
      stays removed: the import will not refill it. A website or Donate link the import wrote is
      taken back when the site is parked, resold or no longer names the organization, or when the
      link is gone. A temporary failure takes nothing back. The last lines count what was taken
      back, and `/admin/data` notes it on the run.

  To let the import fill a removed field again, run this in SQL editor with the field and the
  organization's EIN:

  ```sql
  update public.organizations
  set filing_removed = array_remove(filing_removed, 'donate_url')
  where ein = '123456789';
  ```

- [ ] **Take the service role key out of `.env.local`** when the seed is done, or keep the file
      only as long as you need it.

- [ ] **Do not run `pnpm seed:propublica` yet.** It waits until ProPublica's terms are confirmed to
      allow this use (SPEC 7.1 and 12). When they are, set `PROPUBLICA_USER_AGENT` in
      `.env.local` and run `pnpm seed:propublica --terms-confirmed` (it makes one request a
      second; `--dry-run`, `--limit` and `--offset` are there for a trial).

## 6. Stripe

Everything here is in the Stripe Dashboard; the code holds no price. `src/lib/stripe/README.md`
has the detail. Do all of it in test mode first.

- [ ] **Products and Prices** (SPEC 8.1, still open as SPEC 14 item 1). Create four Products with
      one recurring Price each: Member quarterly, Member monthly, Member weekly and Featured
      add-on. Use the prices you decide; SPEC 8.1 reads the three tiers as posting cadences, all
      billed annually, until you say otherwise.
- [ ] Copy each Price id into `STRIPE_PRICE_MEMBER_QUARTERLY`, `STRIPE_PRICE_MEMBER_MONTHLY`,
      `STRIPE_PRICE_MEMBER_WEEKLY` and `STRIPE_PRICE_FEATURED` in Netlify, and the test secret key
      into `STRIPE_SECRET_KEY`.
- [ ] **Webhook endpoint.** Under Developers, Webhooks, add an endpoint at
      `https://<site-name>.netlify.app/api/webhooks/stripe` (the domain comes in step 7) with
      these five events: `checkout.session.completed`, `customer.subscription.created`,
      `customer.subscription.updated`, `customer.subscription.deleted` and
      `invoice.payment_failed`. Copy its signing secret into `STRIPE_WEBHOOK_SECRET`. Deploy
      previews run without Supabase and would answer 503, so they get no endpoint.
- [ ] **Customer Portal.** Configure it: switching between the three tier Prices, cancellation
      at the end of the period, payment method updates and invoice history.
- [ ] Checkout already allows promotion codes and leaves Stripe Tax off. Tax stays off unless your
      CPA says otherwise (SPEC 8.2, still to confirm).
- [ ] Deploy again in Netlify so the new values are in use.

  Worked when: `/join` shows the four prices instead of "Pricing to be confirmed", and the test
  purchases in step 10 show 200 for each delivery under the endpoint in Stripe.

- [ ] **Live mode, after the step 10 purchases pass.** Switch the Dashboard to live mode and
      create the same four Products and Prices (test mode objects stay in test mode), a live
      webhook endpoint with the same five events, and the live Customer Portal configuration.
      Replace `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and the four `STRIPE_PRICE_*` values in
      Netlify with the live ones, then deploy again.

  Worked when: `/join` shows the live prices, and the first real purchase shows a 200 delivery
  under the live endpoint.

## 7. Domain

- [ ] **Add the domain.** In Netlify, under Domain management, add `vcnonprofits.org` and
      `www.vcnonprofits.org`, and make `vcnonprofits.org` the primary domain.
- [ ] **DNS.** Use one of the two ways Netlify offers, with the values Netlify shows:
  - Netlify DNS: at your registrar, replace the nameservers with the NS records Netlify lists.
    Add Resend's TXT and MX records (step 3) in Netlify DNS first.
  - Your current DNS host: for the bare domain, the A record Netlify shows (or an ALIAS, ANAME or
    flattened CNAME, if your DNS host offers one and Netlify suggests it); for `www`, a CNAME to
    the site's netlify.app name.

  Worked when: Netlify shows both names as set up, with no DNS warning.

- [ ] **HTTPS.** Netlify provisions the certificate once DNS points at it; check it under Domain
      management, HTTPS.

  Worked when: `https://vcnonprofits.org` opens with no browser warning, `http://` goes to
  `https://`, and `www` goes to the bare domain.

- [ ] **Move every address that used the netlify.app name:**
  - Site address: if `NEXT_PUBLIC_SITE_URL` is unset, trigger a deploy; the log should now show
    `NEXT_PUBLIC_SITE_URL set at build time: https://vcnonprofits.org`. If you set it to the
    netlify.app address, change it to `https://vcnonprofits.org` (Production only) and deploy.
  - Supabase: Site URL to `https://vcnonprofits.org`; keep the netlify.app entry in Redirect URLs.
  - Stripe: change the webhook endpoint URL to `https://vcnonprofits.org/api/webhooks/stripe`, in
    test mode and in live mode if you made it. If you add a new endpoint instead of editing, its
    signing secret replaces `STRIPE_WEBHOOK_SECRET`.
  - Plausible, if you chose it: the site domain is `vcnonprofits.org`.

  Worked when: a sign-in link opens `https://vcnonprofits.org/auth/callback`,
  `https://vcnonprofits.org/sitemap.xml` lists vcnonprofits.org addresses, and the next Stripe
  delivery answers 200 at the new address.

## 8. Analytics

SPEC 12 allows no third-party analytics that set cross-site cookies. Choose one of these.

- [ ] **Plausible.** Add the site in Plausible as `vcnonprofits.org`, set
      `NEXT_PUBLIC_PLAUSIBLE_DOMAIN=vcnonprofits.org` in Netlify (Production only) and deploy.

  Worked when: the page source has a script from `https://plausible.io/js/script.js` with
  `data-domain="vcnonprofits.org"`, and Plausible shows your visit. With the variable unset,
  nothing loads.

- [ ] **Or Netlify Analytics.** Turn it on in Netlify. It counts visits on the server with no
      script; leave `NEXT_PUBLIC_PLAUSIBLE_DOMAIN` empty.

- [ ] Either way, say which one in the privacy text (part of SPEC 14 item 10).

## 9. Content you still owe

The site runs without these, with each gap visibly marked or left out. Each line says where the
answer goes.

From SPEC.md section 14:

- [ ] **1. Prices and cadence.** The four Prices in Stripe (step 6) and their ids in Netlify.
      Whether the tiers are posting cadences or billing frequencies: the cadence copy is in
      [src/lib/stripe/tiers.ts](../src/lib/stripe/tiers.ts) and
      [src/components/join/PlanCard.tsx](../src/components/join/PlanCard.tsx).
- [ ] **2. Featured cap per cause area.** `featured.cap_per_cause` on the Donor Match screen at
      `/admin/match`; empty means no cap.
- [ ] **3. 501(c)(4) and 501(c)(6) organizations in the Directory.** `INCLUDE_SUBSECTIONS` in
      [src/lib/irs/run-import.ts](../src/lib/irs/run-import.ts); today 117 and 96 of them are
      listed with a Not a charity note and kept out of Donor Match.
- [ ] **4. ZIP list and place names.**
      [src/data/ventura-county-zips.ts](../src/data/ventura-county-zips.ts) and
      [src/data/cities.ts](../src/data/cities.ts), signed off through
      [docs/PHASE1-SIGNOFF.md](PHASE1-SIGNOFF.md) before step 5.
- [ ] **5. New West Symphony's EIN and website.** [supabase/seed.sql](../supabase/seed.sql), before
      step 2's seed. Startup Ventura's website is set (confirmed October 28, 2026).
- [ ] **6. The first policy position.** Evidence paragraphs, service lines and the report date:
      edit the position at `/admin/policy`. It cannot be published while a section still holds
      `[PLACEHOLDER` or `[CONFIRM`. Its one-sentence summary was written for structure; replace
      it there too.
- [ ] **7. Entity type, lobbying and deductibility.** Membership fees and lobbying on
      [src/app/terms/page.tsx](../src/app/terms/page.tsx), and who runs the coalition on
      [src/app/about/page.tsx](../src/app/about/page.tsx).
- [ ] **8. Mailing address, contact and press email.** `contactEmail`, `mailingAddress` and
      `pressEmail` in [src/config/site.ts](../src/config/site.ts) (About and the footer). The
      address that receives claim notices and the weekly admin digest has no field yet
      ([src/lib/claims/notify.ts](../src/lib/claims/notify.ts) reads `adminEmail`); until it has
      one, the digest runs and is skipped.
- [ ] **9. Photos of county places, with credits.** Nothing places photos yet; pages use navy
      bands and sand panels until they come (SPEC 10).
- [ ] **10. Final privacy and terms text.** [src/app/privacy/page.tsx](../src/app/privacy/page.tsx)
      and [src/app/terms/page.tsx](../src/app/terms/page.tsx), both noindex drafts today.

From the open questions in [CHANGELOG.md](../CHANGELOG.md):

- [ ] **Featured threshold.** Keep `match.featured_min_score` at 0.30 or change it at
      `/admin/match`. At 0.30 New West Symphony clears in 92.5% of 200 random quizzes and Startup
      Ventura in 95.5%, and Startup Ventura took the top slot for an Oxnard food and housing donor
      with no shared cause area. Raise the threshold, or ask for a cause overlap rule in
      [src/lib/match/assemble.ts](../src/lib/match/assemble.ts).
- [ ] **Who may sign a position.** Today a verified profile signs; if a paid membership should
      too, `can_sign_on` in
      [supabase/migrations/20261027000300_rls.sql](../supabase/migrations/20261027000300_rls.sql)
      changes in a new migration. Also decide whether counts include only public profiles.
- [ ] **PO Box ZIPs, 91377 and 93067.** The twenty PO Box ZIPs in
      [src/data/ventura-county-zips.ts](../src/data/ventura-county-zips.ts) came from a
      non-authoritative site; confirm them against USPS or HUD, and decide on 91377 (Oak Park)
      and 93067 (Summerland).
- [ ] **County-line rows.** About 820 rows on shared ZIPs go to review and are not imported.
      Keep the review or drop them silently
      ([src/lib/irs/county-filter.ts](../src/lib/irs/county-filter.ts)).
- [ ] **Santa Rosa Valley and Point Mugu.** Now in the place names in
      [src/data/cities.ts](../src/data/cities.ts); confirm or remove.
- [ ] **Westlake Village.** All of its rows go to review, as SPEC 7.2 says. Narrow that if it is
      noise ([src/lib/irs/county-filter.ts](../src/lib/irs/county-filter.ts)).
- [ ] **IRS STATUS 12.** Treated as revoked; choose other words for the member email if that reads
      wrong ([src/lib/email/templates/organization-revoked.ts](../src/lib/email/templates/organization-revoked.ts)).
- [ ] **A monitored `EMAIL_FROM`.** The emails say "reply to this email" (step 3).
- [ ] **ProPublica terms.** Confirm before `pnpm seed:propublica --terms-confirmed` (step 5).
- [ ] **Refresh safety floor.** A monthly file that keeps fewer than 90 percent of the previous
      organizations is refused: `MIN_KEPT_SHARE` in
      [src/lib/irs/run-import.ts](../src/lib/irs/run-import.ts).
- [ ] **Founding partners and the refresh.** The refresh updates their IRS columns (address,
      revenue, status) but never their flags, website or vector. Say if they should be left
      entirely to the seed and the dashboard.
- [ ] **Scheduling.** The schedules are the four scheduled functions in
      [netlify/functions-src](../netlify/functions-src). Do not also create the pg_cron job in
      [supabase/README.md](../supabase/README.md).
- [ ] **Stripe setup** is the manual checklist in step 6 and
      [src/lib/stripe/README.md](../src/lib/stripe/README.md).
- [ ] **Featured add-on purchase.** The dashboard charges the saved card after a confirmation on
      the site. Say if you want Stripe's own confirmation screen instead
      ([src/lib/stripe/checkout.ts](../src/lib/stripe/checkout.ts)).
- [ ] **Paying for an organization you do not manage.** Any signed-in person can start checkout
      for any active organization. Decide whether checkout should require an approved or pending
      claim by the payer ([src/app/join/actions.ts](../src/app/join/actions.ts)).
- [ ] **Disputed claims and billing.** When a dispute is approved, the membership and its Stripe
      customer stay with the organization. Decide whether approval should detach the customer,
      cancel the subscription or require a new checkout, and whether the displaced claimant is
      emailed ([src/lib/claims/review.ts](../src/lib/claims/review.ts)).
- [ ] **Admin hide email.** An admin hide of a claimed profile sends no email; the IRS revocation
      does. Decide whether a manual hide should notify the member
      ([src/lib/admin/organizations.ts](../src/lib/admin/organizations.ts)).
- [ ] **Recommended plan.** Member monthly carries the Recommended tag: `RECOMMENDED_TIER` in
      [src/components/join/PlanCards.tsx](../src/components/join/PlanCards.tsx).
- [ ] **Cities Stat source.** The caption names no publisher; name one or drop the date
      ([src/lib/irs/summary.ts](../src/lib/irs/summary.ts)).
- [ ] **Headline and tagline.** "One voice for every nonprofit in Ventura County." stays, or
      changes in [src/config/site.ts](../src/config/site.ts) and
      [src/app/page.tsx](../src/app/page.tsx).
- [ ] **Featured cap and cause areas.** Once a cap is set, it is checked against the cause areas
      the organization lists at purchase. Decide whether it should use a cause fixed at purchase
      ([src/lib/stripe/featured.ts](../src/lib/stripe/featured.ts)).

## 10. Go-live checks

Do these on the production deploy, with Stripe in test mode, before switching Stripe to live.

- [ ] **Run each scheduled function once.** In Netlify, under Logs, Functions, open `cron-rss`,
      `cron-reconcile`, `cron-irs-refresh` and `cron-admin-digest` in turn and click Run now.

  Worked when: each scheduled function's log names the background function it started, for
  example `[rss-import-background] started (202)`, and that background function's log then shows
  `[rss-import-background] production deploy: 200 {"ok":true,...}`. The RSS import reports zero
  feeds until a member adds one. The IRS refresh takes a few minutes;
  `/admin/data` shows a running row until a row with the counts replaces it. The admin digest
  answers 200 with `"status":"skipped"` until the admin address exists (step 9, item 8).

- [ ] **Buy each tier in Stripe test mode.** Use three different test organizations, since checkout
      refuses a second membership for one organization. On `/join`, choose a plan, sign in, pick
      the organization and pay with one of Stripe's published test cards.

  Worked when: `/join/success` welcomes you, each webhook delivery in Stripe shows 200, the
  dashboard Membership tab shows the plan with 4, 12 or 52 posts a year, and `/admin/organizations`
  shows the tier.

- [ ] **Add the Featured add-on** to one of them, from the dashboard Membership tab or the
      Featured box at checkout.

  Worked when: the profile shows the gold Featured tag, and a Donor Match result that includes it
  shows the tag and the disclosure line under the results.

- [ ] **Cancel one.** Manage billing on the Membership tab opens the Customer Portal, where
      cancellation takes effect at the end of the period. To see the effect now, cancel the test
      subscription immediately in the Stripe Dashboard.

  Worked when: after the `customer.subscription.deleted` delivery, the Featured tag is gone and
  the Membership tab shows the membership as Ended.

- [ ] **Claim a test organization both ways.** By email domain: sign in with an address at the
      organization's website domain and claim it. Its website has to be the home page of its own
      domain, because a page further in does not open this path. By document: claim another one
      with a PDF, then approve it at `/admin/claims`.

  Worked when: the domain claim is approved at once and the profile shows Verified; the document
  claim waits in the queue, the approval verifies it, and both decision emails arrive.

- [ ] **Post a story** from a member account: the dashboard News tab, publish now.

  Worked when: it appears on `/news`, on its own page under `/news/`, and in `/news/feed.xml`, and
  the quota line counts it.

- [ ] **Import an RSS feed.** On the dashboard RSS tab, add a feed address and click Test fetch,
      then Run now on `cron-rss`.

  Worked when: the RSS tab shows the last import, the stories appear on `/news` and open the
  source in a new tab, and a second Run now adds no duplicates.

- [ ] **Take the quiz** at `/match` and ask for the results by email.

  Worked when: the results page shows three organizations with the disclosure line, and the
  email arrives.

- [ ] **Look at the admin import log** at `/admin/data`.

  Worked when: it lists the step 5 import and the refresh from the first check, each with its
  counts, and the review rows below them.

- [ ] **Optional: Lighthouse.** In Chrome's developer tools, run Lighthouse on the home page,
      `/directory`, one profile, `/match`, one results page and `/join`. SPEC 13 asks for 90 or
      more on performance and accessibility.

When every box above is ticked and Stripe is live, the site is launched.
