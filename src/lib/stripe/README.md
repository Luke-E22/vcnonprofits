# Stripe setup checklist

What has to exist in the Stripe Dashboard, in Netlify and in Supabase before Phase 5 can be
accepted (SPEC 13: a test-mode purchase of each tier and the add-on updates `memberships` and
`organizations.featured`, and cancellation removes Featured). The code reads everything from the
environment and never holds a price, so each step is a Dashboard or env task. `docs/LAUNCH.md`
step 6 has the same steps in launch order.

Every Stripe variable is set in Netlify under Site configuration, Environment variables, with All
scopes left on (the server reads them at runtime, which needs the Functions scope) and a value for
the Production deploy context. Deploy again after changing one.

## 1. Products and Prices (SPEC 8.1, SPEC 14 item 1)

Open until Luke answers: the prices for the three member tiers and the Featured add-on, and
whether the tiers are posting cadences billed annually or billing frequencies.

- Create four Products with one recurring Price each: Member quarterly, Member monthly, Member
  weekly, Featured add-on.
- Put the Price ids in `STRIPE_PRICE_MEMBER_QUARTERLY`, `STRIPE_PRICE_MEMBER_MONTHLY`,
  `STRIPE_PRICE_MEMBER_WEEKLY` and `STRIPE_PRICE_FEATURED` (SPEC 11). Until they are set the
  join page shows "Pricing to be confirmed" and checkout refuses with `price_not_configured`.
- Payment methods in Checkout: cards only. The webhook treats `checkout.session.completed` as
  the moment a membership starts; a delayed payment method would need handlers for
  `checkout.session.async_payment_succeeded` and `async_payment_failed` first.

## 2. Keys

- `STRIPE_SECRET_KEY`: the restricted or secret key for the account (test mode first).
- `STRIPE_WEBHOOK_SECRET`: the signing secret of the endpoint in step 3.
- The code pins `STRIPE_API_VERSION` in `client.ts` to the version the installed `stripe`
  package was built against. Upgrading the package is the moment to bump it on purpose.

## 3. Webhook endpoint (SPEC 8.2)

- URL: `https://vcnonprofits.org/api/webhooks/stripe`. Until the domain is live, use the Netlify
  production address, `https://<site-name>.netlify.app/api/webhooks/stripe`, and edit the
  endpoint when the domain moves. Netlify deploy previews run in preview mode without Supabase
  and answer 503, so they get no endpoint.
- Events to send: `checkout.session.completed`, `customer.subscription.created`,
  `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`.
  Any other event is acknowledged and ignored.
- Responses: 200 handled or already handled, 409 while another delivery of the same event is in
  flight (Stripe retries), 500 when a handler failed (Stripe retries), 400 bad signature, 503 not
  configured.
- The route runs in a Netlify synchronous function, which has 60 seconds per request.

## 4. Customer Portal (SPEC 8.2)

Configure the portal in the Dashboard: which Prices members may switch between (the three tier
Prices), cancellation at period end, payment method updates and invoice history. The Membership
tab opens it through `createPortalSession`. The Featured add-on is not bought in the portal;
`addFeaturedToMembership` adds it to the existing subscription from the dashboard after the
price is shown and confirmed.

## 5. Nightly reconcile (SPEC 8.2)

The nightly job runs `reconcile_featured()` and prunes processed event ids older than seven days
(`runReconcileJob` in `src/lib/jobs/reconcile.ts`). On Netlify it is already scheduled: the
scheduled function `netlify/functions-src/cron-reconcile.ts` runs at 10:15 UTC every day on the
published production deploy and starts the background function `reconcile-background`, which
runs the job. Scheduled functions do not run on deploy previews. To run it by hand, use Run now on
`cron-reconcile` in the Netlify function logs, or call
`GET /api/cron/reconcile` with `Authorization: Bearer <CRON_SECRET>`.

Do not also schedule `reconcile_featured()` with pg_cron (`supabase/README.md`): one nightly run
is enough, and only the Netlify job prunes the event ids.

## 6. Featured cap (SPEC 8.1, SPEC 14 item 2)

`settings.featured.cap_per_cause` stays null until Luke decides whether to cap and at what
number. With a cap, `featuredCausesFull` reports the cause areas that are full and checkout
refuses with `featured_cap_reached`; the join page collects the waitlist email into
`featured_waitlist` itself.

## 7. Live mode (SPEC 13 Phase 9)

Only after the test-mode purchases pass. Test mode objects stay in test mode, so in live mode
create the same four Products and Prices, a live webhook endpoint with the same five events (it
has its own signing secret) and the live Customer Portal configuration. Then replace
`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and the four `STRIPE_PRICE_*` values in Netlify with
the live ones and deploy again. The first live purchase should show a 200 delivery under the live
endpoint.
