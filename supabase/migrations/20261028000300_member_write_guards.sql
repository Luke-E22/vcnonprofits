-- What a signed-in person can do with the anon key and their own session, kept to what the
-- dashboard, the claim page and the policies mean them to do. The browser holds that session
-- (src/lib/supabase/client.ts), so every rule here holds for a request sent straight to PostgREST,
-- not only for the server actions. As in every guard, the service role and a direct database
-- connection have no auth.uid() and pass through, and an admin passes through.
--
-- 1. membership_in_good_standing() and news_quota_used() answer only about the caller's own
--    organization; featured_membership_active() runs for the service role only.
-- 2. A member's write to match_vector keeps giving.money at 1 and the size keys as seeded.
-- 3. An email domain claim needs a signed-in email at the organization's website domain, and a
--    document claim needs the claimant's own upload for that organization.
-- 4. A member keeps one RSS feed and cannot write the columns the hourly import records.
-- 5. A member story is posted on the site under a cause area with an excerpt from its body, and
--    after it is written only its status and publication date change.

-- ---------------------------------------------------------------------------
-- 1. Membership standing and the posting count, for the caller's own organization only
-- ---------------------------------------------------------------------------

-- SPEC 4 keeps memberships to "own org; admin all". Both helpers are security definer, so without
-- this a signed-in donor could ask about every organization and learn which ones pay, which lapsed
-- past the grace, and how many stories, scheduled ones included, each has posted. They now answer
-- false and 0 for any organization but the caller's own. The news_items policies, the posting
-- quota trigger and the dashboard only ever ask about the caller's own organization, and the
-- service role callers (reconcile_featured, match_candidates, the Stripe and cron routes) have no
-- auth.uid(), so none of them change. Same signatures, so the 0300 and 0400 grants carry over:
-- authenticated keeps execute, which the policies need, since a policy runs as the querying role.
create or replace function public.membership_in_good_standing(org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    (
      auth.uid() is null
      or coalesce(membership_in_good_standing.org_id = public.my_org_id(), false)
      or public.is_admin()
    )
    and exists (
      select 1
      from public.memberships m
      where m.org_id = membership_in_good_standing.org_id
        and (
          m.status in ('active', 'trialing', 'comped')
          or (m.status = 'past_due' and m.status_changed_at >= now() - interval '14 days')
        )
    );
$$;

create or replace function public.news_quota_used(org_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  with caller as (
    select (
      auth.uid() is null
      or coalesce(news_quota_used.org_id = public.my_org_id(), false)
      or public.is_admin()
    ) as allowed
  ),
  window_bounds as (
    select
      coalesce(m.current_period_end - interval '1 year', date_trunc('year', now())) as starts_at
    from (select 1) as one
    left join public.memberships m on m.org_id = news_quota_used.org_id
  )
  select count(*)
  from public.news_items n, window_bounds w, caller c
  where c.allowed
    and n.org_id = news_quota_used.org_id
    and n.source = 'member'
    and n.status <> 'draft'
    and n.published_at >= w.starts_at;
$$;

-- Only match_candidates and reconcile_featured call it, and both are security definer and granted
-- to the service role alone, so no signed-in caller needs it.
revoke execute on function public.featured_membership_active(uuid) from authenticated;

-- ---------------------------------------------------------------------------
-- 2. match_vector: giving.money and size stay as seeded
-- ---------------------------------------------------------------------------

-- The 0300 guard, with one addition at the end. SPEC 6.4 sets giving.money to 1 for every
-- organization and size from IRS revenue; the dashboard's "What you do" sliders edit every other
-- dimension and keep those three (vectorFromSliders in src/app/dashboard/_lib/vector.ts). The
-- trigger now does the same for any member write, so a request sent straight to the table cannot
-- claim both sizes or step around the giving weight: giving.money becomes 1, and size.small and
-- size.established are copied from the stored vector, or, when it has no size, set by the seed
-- rule from revenue_amount (under $1M small, $1M or more established, both 0.5 when unknown).
-- The dashboard sends those same values, so its saves are unchanged.
create or replace function public.organizations_guard_member_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  editable text[] := array[
    'mission', 'description', 'website', 'phone', 'donate_url', 'logo_path', 'cause_areas',
    'cities_served', 'countywide', 'match_vector', 'donor_match_eligible',
    -- maintained by triggers and generation, never by the caller
    'updated_at', 'search_tsv'
  ];
  v_small jsonb;
  v_established jsonb;
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if (to_jsonb(new) - editable) is distinct from (to_jsonb(old) - editable) then
    raise exception 'Members may update only the member-editable columns of their organization'
      using errcode = '42501';
  end if;
  -- A member may take their organization out of Donor Match (SPEC 4: orgs that opt out) but not
  -- put it in. false is also how the import and an admin keep private foundations, grantmakers
  -- and 501(c)(4) and 501(c)(6) organizations out (SPEC 6.4, 7.3), so only an admin turns it on.
  if new.donor_match_eligible and not old.donor_match_eligible then
    raise exception 'Only an admin can add an organization to Donor Match'
      using errcode = '42501';
  end if;
  -- giving.money and the size keys stay as seeded (SPEC 6.4).
  if new.match_vector is distinct from old.match_vector and new.match_vector is not null then
    if jsonb_typeof(new.match_vector) <> 'object' then
      raise exception 'match_vector is an object of Donor Match weights'
        using errcode = '22023';
    end if;
    if jsonb_typeof(old.match_vector -> 'size.small') = 'number'
      and jsonb_typeof(old.match_vector -> 'size.established') = 'number'
    then
      v_small := old.match_vector -> 'size.small';
      v_established := old.match_vector -> 'size.established';
    elsif old.revenue_amount is null then
      v_small := to_jsonb(0.5);
      v_established := to_jsonb(0.5);
    elsif old.revenue_amount < 1000000 then
      v_small := to_jsonb(1);
      v_established := to_jsonb(0);
    else
      v_small := to_jsonb(0);
      v_established := to_jsonb(1);
    end if;
    new.match_vector := new.match_vector || jsonb_build_object(
      'giving.money', 1,
      'size.small', v_small,
      'size.established', v_established
    );
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Claims: an email domain claim needs the domain, a document claim the document
-- ---------------------------------------------------------------------------

-- True when the caller's confirmed sign-in email is at the organization's website host or a
-- subdomain of it. The claim page opens the email domain path only when domainsMatch in
-- src/lib/claims/domain.ts says the email's registrable domain is the website's own domain, which
-- always meets this test, so every claim that path writes passes. A person who signs in with any
-- other address cannot write a claim the admin queue labels Email domain. The email is read from
-- auth.users, never from profiles.email or the request. Security definer because only it may read
-- auth.users; it answers only about the caller's own address.
create or replace function public.claim_email_domain_matches(org_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_email text;
  v_mail text;
  v_site text;
begin
  select lower(btrim(u.email)) into v_email
  from auth.users u
  where u.id = auth.uid()
    and u.email_confirmed_at is not null;
  if v_email is null or position('@' in v_email) = 0 then
    return false;
  end if;
  v_mail := rtrim(regexp_replace(v_email, '^.*@', ''), '.');

  select lower(btrim(coalesce(o.website, ''))) into v_site
  from public.organizations o
  where o.id = claim_email_domain_matches.org_id;
  -- The website's host as hostName reads it: no scheme, leading slashes, path, query, fragment,
  -- user name, port or trailing dot, and no www. in front.
  v_site := regexp_replace(coalesce(v_site, ''), '^[a-z][a-z0-9+.-]*://', '');
  v_site := regexp_replace(v_site, '^[/\\]+', '');
  v_site := regexp_replace(v_site, '[/?#\\].*$', '');
  v_site := regexp_replace(v_site, '^.*@', '');
  v_site := regexp_replace(v_site, ':[0-9]*$', '');
  v_site := rtrim(v_site, '.');
  if v_site like 'www.%' then
    v_site := substr(v_site, 5);
  end if;
  if v_site !~ '^[^.]+(\.[^.]+)+$' then
    return false;
  end if;
  return v_mail = v_site or right(v_mail, char_length(v_site) + 1) = '.' || v_site;
end;
$$;

revoke execute on function public.claim_email_domain_matches(uuid) from public;
revoke execute on function public.claim_email_domain_matches(uuid) from anon;
grant execute on function public.claim_email_domain_matches(uuid) to authenticated, service_role;

-- A person files their own pending claim (SPEC 5.10). The 0300 policy did not look at method, so
-- anyone signed in could write a pending email_domain row for any organization, with no domain
-- match, and the admin queue would show it as an email domain claim. Now:
-- - a document claim points at the claimant's own upload for this organization
--   (<user id>/<org id>/<file>, the folder the storage policy lets them write);
-- - an email domain claim carries no document and needs claim_email_domain_matches.
-- Approval stays with an admin or the service role; this policy only lets the row in as pending.
drop policy org_claims_own_insert on public.org_claims;

create policy org_claims_own_insert on public.org_claims
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
    and (
      (
        method = 'document'
        and evidence_path is not null
        and split_part(evidence_path, '/', 1) = auth.uid()::text
        and lower(split_part(evidence_path, '/', 2)) = org_id::text
      )
      or (
        method = 'email_domain'
        and evidence_path is null
        and public.claim_email_domain_matches(org_id)
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 4. RSS feeds: one per organization, and the import's columns stay the import's
-- ---------------------------------------------------------------------------

-- rss_feeds_member_all lets a member write their own organization's rows, and the hourly import
-- takes never-fetched feeds first, 60 a run. Without a guard one member could add hundreds of
-- feeds, or keep resetting last_fetched_at and error_count between runs, and take every slot. A
-- member now:
-- - adds a feed only when the organization has none (the RSS tab of SPEC 5.11 takes one feed
--   address), with the fetch columns at their defaults and an http or https address;
-- - changes the address, and starts the feed over the way the dashboard's Save and Resume do:
--   error_count back to 0, last_status and last_fetched_at cleared, and the ETag cleared only
--   with a new address.
-- Every other write to last_fetched_at, last_status, etag and error_count belongs to the import.
-- An admin merge moves feeds through the service role and may leave a target with two; the
-- dashboard shows the oldest, and a member still cannot add another.
create or replace function public.rss_feeds_guard_member_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_member_columns constant text[] := array[
    'url', 'error_count', 'last_status', 'last_fetched_at', 'etag', 'updated_at'
  ];
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if new.url !~* '^https?://' then
    raise exception 'An RSS feed address starts with http:// or https://'
      using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if new.last_fetched_at is not null
      or new.last_status is not null
      or new.etag is not null
      or new.error_count <> 0
    then
      raise exception 'Only the hourly import records how a feed was fetched'
        using errcode = '42501';
    end if;
    -- Two saves at once for one organization take turns here, so the second sees the first.
    perform pg_advisory_xact_lock(hashtextextended('public.rss_feeds:' || new.org_id::text, 0));
    if exists (select 1 from public.rss_feeds f where f.org_id = new.org_id) then
      raise exception 'An organization has one RSS feed. Change its address instead.'
        using errcode = '23505';
    end if;
    return new;
  end if;

  if (to_jsonb(new) - v_member_columns) is distinct from (to_jsonb(old) - v_member_columns) then
    raise exception 'Members may change only the address of their RSS feed'
      using errcode = '42501';
  end if;
  if (new.error_count is distinct from old.error_count and new.error_count <> 0)
    or (new.last_status is distinct from old.last_status and new.last_status is not null)
    or (new.last_fetched_at is distinct from old.last_fetched_at and new.last_fetched_at is not null)
    or (
      new.etag is distinct from old.etag
      and (new.etag is not null or new.url is not distinct from old.url)
    )
  then
    raise exception 'Only the hourly import records how a feed was fetched; a member can only start it over'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger rss_feeds_guard_member_write
  before insert or update on public.rss_feeds
  for each row execute function public.rss_feeds_guard_member_write();

-- ---------------------------------------------------------------------------
-- 5. Member stories: what the compose form writes, and nothing after but status and date
-- ---------------------------------------------------------------------------

-- The News tab writes a member story with a cause area label as its category, no link out, and an
-- excerpt generated from the body (SPEC 9: the excerpt is not editable, so it stays factual).
-- After that it changes only status (publish, hide, unhide, back to draft) and published_at. A
-- request sent straight to the table is held to the same:
-- - category is one of the ten cause area labels (public.cause_areas()), never Coalition, which
--   is the coalition's own, and never free text;
-- - external is false and url and rss_guid are empty: links out come from RSS imports;
-- - the excerpt is 240 characters or fewer and drawn from the body. excerptFromMarkdown in
--   src/lib/news/excerpt.ts only removes characters from the body (markdown markers, link
--   targets, tags, skipped lines) and collapses whitespace, then may add one closing ellipsis, so
--   its excerpt's characters, whitespace and that ellipsis aside, appear in the body in order.
--   Text the body does not carry cannot be put in the excerpt;
-- - an update leaves every column but status and published_at as it was (moderated has its own
--   guard, and updated_at is the trigger's).
-- The posting quota (news_items_guard_member_quota) and moderation (news_items_guard_moderation)
-- guards are unchanged; this one fires first.
create or replace function public.news_items_guard_member_columns()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_member_columns constant text[] := array['status', 'published_at', 'moderated', 'updated_at'];
  -- What JavaScript's \s matches, the whitespace excerptFromMarkdown collapses: tab to carriage
  -- return, space, no-break space, ogham space mark, en quad to hair space, line separator,
  -- paragraph separator, narrow no-break space, medium mathematical space, ideographic space and
  -- the byte order mark.
  v_space constant text := '['
    || chr(9) || '-' || chr(13) || chr(32) || chr(160) || chr(5760)
    || chr(8192) || '-' || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287)
    || chr(12288) || chr(65279) || ']';
  v_ellipsis constant text := chr(8230);
  v_excerpt text;
  v_body text;
  v_at int := 1;
  v_found int;
  v_index int;
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - v_member_columns) is distinct from (to_jsonb(old) - v_member_columns) then
      raise exception 'Members may change only the status and publication date of a story'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if new.external or new.url is not null or new.rss_guid is not null then
    raise exception 'A member story is posted on the site, not linked out or imported'
      using errcode = '42501';
  end if;
  if new.category is null
    or not exists (select 1 from public.cause_areas() c where c.label = new.category)
  then
    raise exception 'A member story takes a cause area as its category'
      using errcode = '42501';
  end if;

  v_excerpt := regexp_replace(coalesce(new.excerpt, ''), v_space, '', 'g');
  if v_excerpt = '' or char_length(new.excerpt) > 240 then
    raise exception 'A member story needs an excerpt of 240 characters or fewer from its body'
      using errcode = '42501';
  end if;
  if right(v_excerpt, 1) = v_ellipsis then
    v_excerpt := left(v_excerpt, -1);
  end if;
  v_body := regexp_replace(coalesce(new.body, ''), v_space, '', 'g');
  for v_index in 1 .. char_length(v_excerpt) loop
    v_found := strpos(substr(v_body, v_at), substr(v_excerpt, v_index, 1));
    if v_found = 0 then
      raise exception 'A member story''s excerpt comes from its body'
        using errcode = '42501';
    end if;
    v_at := v_at + v_found;
  end loop;
  return new;
end;
$$;

create trigger news_items_guard_member_columns
  before insert or update on public.news_items
  for each row execute function public.news_items_guard_member_columns();
