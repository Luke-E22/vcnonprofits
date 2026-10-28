# Stripe setup checklist

What has to exist in the Stripe Dashboard, in Vercel and in Supabase before Phase 5 can be
accepted (SPEC 13: a test-mode purchase of each tier and the add-on updates `memberships` and
`organizations.featured`, and cancellation removes Featured). The code reads everything from the
environment and never holds a price, so each step is a Dashboard or env task.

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

- URL: `https://vcnonprofits.com/api/webhooks/stripe` (and the preview URL for staging).
- Events to send: `checkout.session.completed`, `customer.subscription.created`,
  `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`.
  Any other event is acknowledged and ignored.
- Responses: 200 handled or already handled, 409 while another delivery of the same event is in
  flight (Stripe retries), 500 when a handler failed (Stripe retries), 400 bad signature, 503 not
  configured.

## 4. Customer Portal (SPEC 8.2)

Configure the portal in the Dashboard: which Prices members may switch between (the three tier
Prices), cancellation at period end, payment method updates and invoice history. The Membership
tab opens it through `createPortalSession`. The Featured add-on is not bought in the portal;
`addFeaturedToMembership` adds it to the existing subscription from the dashboard after the
price is shown and confirmed.

## 5. Nightly reconcile (SPEC 8.2)

`GET /api/cron/reconcile` with `Authorization: Bearer CRON_SECRET` runs `reconcile_featured()`
and prunes processed event ids older than seven days. Schedule it once, nightly, either as a
Vercel Cron entry in `vercel.json` or with pg_cron as `supabase/README.md` describes. Not both.

## 6. Featured cap (SPEC 8.1, SPEC 14 item 2)

`settings.featured.cap_per_cause` stays null until Luke decides whether to cap and at what
number. With a cap, `featuredCausesFull` reports the cause areas that are full and checkout
refuses with `featured_cap_reached`; the join page collects the waitlist email into
`featured_waitlist` itself.
