-- Query functions the app calls through supabase.rpc(), plus the news quota guard trigger, which
-- lives here because it calls news_quota_used. Functions that read rows RLS hides from the caller
-- are security definer; the rest run as the caller. Execute is granted only to the roles whose
-- pages need each function.

-- ---------------------------------------------------------------------------
-- featured_membership_active: does org_id hold a Featured add-on that still counts?
-- The membership must be in good standing (membership_in_good_standing in the 0300 migration:
-- active, trialing, comped, or past_due for fewer than 14 days), then Featured is removed.
-- ---------------------------------------------------------------------------

create or replace function public.featured_membership_active(org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.memberships m
    where m.org_id = featured_membership_active.org_id
      and m.featured_addon
  )
  and public.membership_in_good_standing(featured_membership_active.org_id);
$$;

-- ---------------------------------------------------------------------------
-- search_organizations: the Directory list (SPEC 5.4)
-- Full text on search_tsv, trigram similarity on name as a fallback, and an exact EIN match
-- when q holds nine digits once dashes and spaces are stripped. Empty q lists everything.
-- Order: verified first, then rank or similarity, then name. total_count is the filtered total.
-- ---------------------------------------------------------------------------

create or replace function public.search_organizations(
  q text default '',
  causes text[] default null,
  city text default null,
  verified_only boolean default false,
  size text default null,
  page int default 1,
  per_page int default 24
)
returns table (
  id uuid,
  slug text,
  name text,
  city_normalized text,
  revenue_band text,
  cause_areas text[],
  mission text,
  verified boolean,
  featured boolean,
  total_count bigint
)
language plpgsql
stable
security invoker
set search_path = public, extensions
as $$
declare
  v_q text := nullif(btrim(coalesce(q, '')), '');
  v_ein text;
  v_query tsquery;
  v_causes text[] := case when causes is null or cardinality(causes) = 0 then null else causes end;
  v_city text := nullif(btrim(coalesce(city, '')), '');
  v_size text := nullif(btrim(coalesce(size, '')), '');
  v_page int := greatest(coalesce(page, 1), 1);
  v_per_page int := least(greatest(coalesce(per_page, 24), 1), 100);
begin
  if v_q is not null then
    v_ein := regexp_replace(v_q, '[^0-9]', '', 'g');
    if length(v_ein) <> 9 then
      v_ein := null;
    end if;
    v_query := websearch_to_tsquery('english', v_q);
  end if;

  return query
  with filtered as (
    select
      o.id,
      o.slug,
      o.name,
      o.city_normalized,
      o.revenue_band,
      o.cause_areas,
      o.mission,
      o.verified,
      o.featured,
      case
        when v_q is null then 0::real
        when v_ein is not null and o.ein = v_ein then 2::real
        when v_query is not null and o.search_tsv @@ v_query then 1::real + ts_rank(o.search_tsv, v_query)
        else similarity(o.name, v_q)
      end as score
    from public.organizations o
    where o.irs_status = 'active'
      and (v_causes is null or o.cause_areas && v_causes)
      and (v_city is null or o.city_normalized = v_city)
      and (not coalesce(verified_only, false) or o.verified)
      and (v_size is null or o.revenue_band = v_size)
      and (
        v_q is null
        or (v_ein is not null and o.ein = v_ein)
        or (v_query is not null and o.search_tsv @@ v_query)
        or o.name % v_q
      )
  )
  select
    f.id,
    f.slug,
    f.name,
    f.city_normalized,
    f.revenue_band,
    f.cause_areas,
    f.mission,
    f.verified,
    f.featured,
    count(*) over () as total_count
  from filtered f
  order by f.verified desc, f.score desc, f.name asc
  limit v_per_page
  offset (v_page - 1) * v_per_page;
end;
$$;

-- ---------------------------------------------------------------------------
-- organization_by_slug: one profile page (SPEC 5.5). Runs as the caller, so the public sees
-- active organizations only and a member also sees their own.
-- ---------------------------------------------------------------------------

create or replace function public.organization_by_slug(slug text)
returns setof public.organizations
language sql
stable
security invoker
set search_path = public
as $$
  select o.*
  from public.organizations o
  where o.slug = organization_by_slug.slug
  limit 1;
$$;

-- ---------------------------------------------------------------------------
-- match_candidates: every organization Donor Match may score (SPEC 6.6), with whether its
-- Featured placement is live. Reads memberships, so it is security definer and granted only to
-- the server (/api/match runs through the service role).
-- ---------------------------------------------------------------------------

create or replace function public.match_candidates()
returns table (
  id uuid,
  slug text,
  name text,
  city_normalized text,
  cities_served text[],
  countywide boolean,
  featured boolean,
  founding_partner boolean,
  donor_match_eligible boolean,
  irs_status text,
  match_vector jsonb,
  featured_active boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    o.id,
    o.slug,
    o.name,
    o.city_normalized,
    o.cities_served,
    o.countywide,
    o.featured,
    o.founding_partner,
    o.donor_match_eligible,
    o.irs_status,
    o.match_vector,
    (o.founding_partner or o.featured_comped or public.featured_membership_active(o.id)) as featured_active
  from public.organizations o
  where o.irs_status = 'active'
    and o.donor_match_eligible
    and o.match_vector is not null;
$$;

-- ---------------------------------------------------------------------------
-- sign_on_count: the number shown on a position page and the About cards (SPEC 5.8, 5.9)
-- ---------------------------------------------------------------------------

create or replace function public.sign_on_count(position_id uuid)
returns bigint
language sql
stable
security invoker
set search_path = public
as $$
  select count(*)
  from public.sign_ons s
  where s.position_id = sign_on_count.position_id;
$$;

-- ---------------------------------------------------------------------------
-- news_quota_used: member-posted items published in the current membership year (SPEC 5.11).
-- The membership year ends at memberships.current_period_end; without one, the calendar year.
-- A story scheduled past the end of the year counts in the year it was posted, so a schedule
-- cannot step around the quota. RSS imports and coalition items never count.
-- ---------------------------------------------------------------------------

create or replace function public.news_quota_used(org_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  with window_bounds as (
    select
      coalesce(m.current_period_end - interval '1 year', date_trunc('year', now())) as starts_at
    from (select 1) as one
    left join public.memberships m on m.org_id = news_quota_used.org_id
  )
  select count(*)
  from public.news_items n, window_bounds w
  where n.org_id = news_quota_used.org_id
    and n.source = 'member'
    and n.status <> 'draft'
    and n.published_at >= w.starts_at;
$$;

-- ---------------------------------------------------------------------------
-- news_items_guard_member_quota: the posting quota (SPEC 5.11), enforced where the row is written.
-- A member publishing a story (an insert, or an update that takes a draft out of draft) must hold
-- a membership whose posts_per_year is null (unlimited) or above news_quota_used. The story is
-- dated now or later, never left undated or backdated, so it always lands where news_quota_used
-- counts it, and a story already out of draft keeps its date, so it cannot be moved out of the
-- count to free a post. Drafts, other edits to an already published story, RSS and coalition
-- items, admins and the service role pass through. Membership standing itself is checked by the
-- news_items policies in the 0300 migration.
-- ---------------------------------------------------------------------------

create or replace function public.news_items_guard_member_quota()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit int;
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if new.source <> 'member' or new.status = 'draft' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status <> 'draft' then
    if new.published_at is distinct from old.published_at then
      raise exception 'A published story keeps its publication date' using errcode = '42501';
    end if;
    return new;
  end if;
  new.published_at := greatest(coalesce(new.published_at, now()), now());
  select m.posts_per_year into v_limit
  from public.memberships m
  where m.org_id = new.org_id;
  if not found then
    raise exception 'Posting news requires a membership' using errcode = '42501';
  end if;
  if v_limit is not null and public.news_quota_used(new.org_id) >= v_limit then
    raise exception 'This organization has used its % posts for the membership year', v_limit
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger news_items_guard_member_quota
  before insert or update on public.news_items
  for each row execute function public.news_items_guard_member_quota();

-- ---------------------------------------------------------------------------
-- reconcile_featured: derive organizations.featured for every row (SPEC 8.2) and return how
-- many rows changed. Run nightly; the Stripe webhook sets the flag immediately as well.
-- ---------------------------------------------------------------------------

create or replace function public.reconcile_featured()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  changed integer;
begin
  with derived as (
    select
      o.id,
      (o.founding_partner or o.featured_comped or public.featured_membership_active(o.id)) as should_be
    from public.organizations o
  )
  update public.organizations o
  set featured = d.should_be
  from derived d
  where d.id = o.id
    and o.featured is distinct from d.should_be;
  get diagnostics changed = row_count;
  return changed;
end;
$$;

-- ---------------------------------------------------------------------------
-- settings_get: read tunables by key (SPEC 4 settings). Only the match.*, stats.* and featured.*
-- keys come back, whatever the caller asks for: they hold tunables and generated stats, never a
-- secret. Every other key stays admin only through the settings table policy.
-- ---------------------------------------------------------------------------

create or replace function public.settings_get(keys text[])
returns table (key text, value jsonb)
language sql
stable
security definer
set search_path = public
as $$
  select s.key, s.value
  from public.settings s
  where s.key = any (settings_get.keys)
    and (s.key like 'match.%' or s.key like 'stats.%' or s.key like 'featured.%');
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke execute on function public.featured_membership_active(uuid) from public;
revoke execute on function public.search_organizations(text, text[], text, boolean, text, int, int) from public;
revoke execute on function public.organization_by_slug(text) from public;
revoke execute on function public.match_candidates() from public;
revoke execute on function public.sign_on_count(uuid) from public;
revoke execute on function public.news_quota_used(uuid) from public;
revoke execute on function public.reconcile_featured() from public;
revoke execute on function public.settings_get(text[]) from public;

-- Supabase's default privileges also grant execute to anon, authenticated and service_role by
-- name, which the revokes from public above leave in place. The functions those roles must not
-- call are revoked from them by name: without this anyone with the anon key could run
-- reconcile_featured() or read every organization's Featured standing through match_candidates().
revoke execute on function public.featured_membership_active(uuid) from anon;
revoke execute on function public.match_candidates() from anon, authenticated;
revoke execute on function public.news_quota_used(uuid) from anon;
revoke execute on function public.reconcile_featured() from anon, authenticated;

grant execute on function public.featured_membership_active(uuid) to authenticated, service_role;
grant execute on function public.search_organizations(text, text[], text, boolean, text, int, int)
  to anon, authenticated, service_role;
grant execute on function public.organization_by_slug(text) to anon, authenticated, service_role;
grant execute on function public.match_candidates() to service_role;
grant execute on function public.sign_on_count(uuid) to anon, authenticated, service_role;
grant execute on function public.news_quota_used(uuid) to authenticated, service_role;
grant execute on function public.reconcile_featured() to service_role;
grant execute on function public.settings_get(text[]) to anon, authenticated, service_role;
