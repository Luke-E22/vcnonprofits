-- Integration of the page units (SPEC 5.12, 9, 12): an admin hide or merge of an organization and an
-- admin moderation of a News story that survive the monthly IRS refresh and that a member cannot
-- undo, the number of results a saved quiz showed, real unique keys for the RSS upsert and the
-- Featured waitlist, and the public reads that leave hidden rows out.
--
-- Admin moderation, in one place:
-- - An admin hides an organization by setting organizations.admin_hidden. A merge sets admin_hidden
--   and merged_into (the organization it was merged into) on the source. Neither touches
--   irs_status, which stays the IRS's word on the exemption.
-- - An admin hides a News story by setting news_items.moderated and unhides it by clearing it; the
--   story's status is not touched. A member hides and unhides their own story through status
--   ('published' and 'hidden'), and only while moderated is false.
-- - The IRS refresh (src/lib/irs, IRS_REFRESH_COLUMNS) never writes admin_hidden, merged_into or
--   moderated, so a hide or a merge outlives every refresh. The absent-from-file check may still
--   set irs_status 'unknown' on a hidden row, which changes nothing the public sees.

-- ---------------------------------------------------------------------------
-- New columns
-- ---------------------------------------------------------------------------

alter table public.organizations
  add column admin_hidden boolean not null default false,
  add column merged_into uuid references public.organizations (id) on delete set null;

alter table public.organizations
  add constraint organizations_merged_into_not_self check (merged_into is null or merged_into <> id);

comment on column public.organizations.admin_hidden is
  'Set by an admin (a hide, or the source of a merge) or the service role, never by a member. Hidden rows are left out of every public read whatever irs_status says. The IRS refresh never writes it.';
comment on column public.organizations.merged_into is
  'The organization this one was merged into (SPEC 5.12 merge duplicates). Set with admin_hidden on the merge source; null otherwise. The IRS refresh never writes it.';

create index organizations_merged_into_idx on public.organizations
  using btree (merged_into) where merged_into is not null;

alter table public.news_items
  add column moderated boolean not null default false;

comment on column public.news_items.moderated is
  'Admin moderation (SPEC 9): true hides the story from the public whatever its status. Set and cleared by an admin or the service role only; a member cannot edit, hide, unhide or delete a moderated story.';

-- How many of result_org_ids the results page shows above See five more matches, recorded when the
-- quiz is scored so a later change to match.results_count never reshuffles a saved result. Null on
-- rows written before this migration.
alter table public.quiz_results
  add column shown_count int,
  add constraint quiz_results_shown_count_check check (shown_count is null or shown_count >= 0);

-- ---------------------------------------------------------------------------
-- Unique keys
-- ---------------------------------------------------------------------------

-- The RSS import upserts with onConflict 'org_id,rss_guid'. PostgREST sends that as
-- on conflict (org_id, rss_guid) with no predicate, which a partial unique index cannot answer, so
-- the partial index from the 0200 migration becomes a real constraint. Nulls stay distinct, so
-- member and coalition stories, which carry no rss_guid, never collide; the partial index already
-- kept every non-null pair unique, so existing rows satisfy it.
drop index public.news_items_org_rss_guid_key;

alter table public.news_items
  add constraint news_items_org_rss_guid_key unique (org_id, rss_guid);

-- One waitlist row per organization, cause area and email address, whatever its case, so a
-- double submit cannot queue the same request twice. Earlier duplicates are folded into the oldest
-- row first; rows with no organization or no cause area can never collide and are left alone.
delete from public.featured_waitlist w
using (
  select
    id,
    row_number() over (
      partition by org_id, cause_area, lower(email)
      order by created_at, id
    ) as copy_number
  from public.featured_waitlist
  where org_id is not null and cause_area is not null
) d
where w.id = d.id
  and d.copy_number > 1;

create unique index featured_waitlist_org_cause_email_key on public.featured_waitlist
  using btree (org_id, cause_area, lower(email));

-- ---------------------------------------------------------------------------
-- Guard triggers: the admin-only columns
-- ---------------------------------------------------------------------------

-- admin_hidden and merged_into belong to an admin. They were never in the member-editable list of
-- organizations_guard_member_update (the 0300 migration), so a member write was already refused;
-- this trigger names them and says why. The service role and direct database connections have no
-- auth.uid() and pass through, as in every guard.
create or replace function public.organizations_guard_admin_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if new.admin_hidden is distinct from old.admin_hidden
    or new.merged_into is distinct from old.merged_into
  then
    raise exception 'Only an admin can hide or merge an organization'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger organizations_guard_admin_columns
  before update on public.organizations
  for each row execute function public.organizations_guard_admin_columns();

-- moderated belongs to an admin. A member can neither set it on a new story nor change it on an
-- existing one; the news_items policies below also keep a member's update and delete away from a
-- moderated story.
create or replace function public.news_items_guard_moderation()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_changed boolean;
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    v_changed := new.moderated;
  else
    v_changed := new.moderated is distinct from old.moderated;
  end if;
  if v_changed then
    raise exception 'Only an admin can moderate a News story'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger news_items_guard_moderation
  before insert or update on public.news_items
  for each row execute function public.news_items_guard_moderation();

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------

-- The public sees an organization while the IRS lists it as active and no admin has hidden it. A
-- member still reads their own organization through organizations_member_select.
drop policy organizations_public_select on public.organizations;

create policy organizations_public_select on public.organizations
  for select to anon, authenticated
  using (irs_status = 'active' and not admin_hidden);

-- The public sees a published story that is due, that no admin has moderated and whose
-- organization the public can see (SPEC 12: a hidden profile takes its stories with it). Coalition
-- announcements carry no organization. A member still reads their own stories, moderated ones and
-- those of a hidden profile included, through news_items_member_select.
drop policy news_items_public_select on public.news_items;

create policy news_items_public_select on public.news_items
  for select to anon, authenticated
  using (
    status = 'published'
    and not moderated
    and (published_at is null or published_at <= now())
    and (
      org_id is null
      or exists (
        select 1
        from public.organizations o
        where o.id = news_items.org_id
          and o.irs_status = 'active'
          and not o.admin_hidden
      )
    )
  );

-- A member edits, hides and unhides their own story only while no admin has moderated it;
-- otherwise the 0300 policy stands.
drop policy news_items_member_update on public.news_items;

create policy news_items_member_update on public.news_items
  for update to authenticated
  using (org_id = public.my_org_id() and source = 'member' and not moderated)
  with check (
    org_id = public.my_org_id()
    and source = 'member'
    and featured = false
    and not moderated
    and public.membership_in_good_standing(org_id)
  );

-- A member deletes their own story only while no admin has moderated it, so a moderated story
-- stays on record for the admin.
drop policy news_items_member_delete on public.news_items;

create policy news_items_member_delete on public.news_items
  for delete to authenticated
  using (org_id = public.my_org_id() and not moderated);

-- ---------------------------------------------------------------------------
-- search_organizations: the Directory list (SPEC 5.4), now with cities and updated_at
-- A Directory city option can cover several places (placesForCityOption in src/data/cities.ts),
-- so cities takes the whole list and the result is one ranked, paged list. city still works for
-- one place; a row in city or in any of cities matches. updated_at feeds the sitemap.
-- Admin-hidden rows are left out for every caller, admins included. The return type changes, so
-- the 0400 function is dropped and created again; cities comes last so a positional call that
-- worked before still works.
-- ---------------------------------------------------------------------------

drop function public.search_organizations(text, text[], text, boolean, text, int, int);

create function public.search_organizations(
  q text default '',
  causes text[] default null,
  city text default null,
  verified_only boolean default false,
  size text default null,
  page int default 1,
  per_page int default 24,
  cities text[] default null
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
  updated_at timestamptz,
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
  v_places text[] := array_remove(
    coalesce(cities, '{}'::text[]) || nullif(btrim(coalesce(city, '')), ''),
    null
  );
  v_size text := nullif(btrim(coalesce(size, '')), '');
  v_page int := greatest(coalesce(page, 1), 1);
  v_per_page int := least(greatest(coalesce(per_page, 24), 1), 100);
begin
  if cardinality(v_places) = 0 then
    v_places := null;
  end if;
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
      o.updated_at,
      case
        when v_q is null then 0::real
        when v_ein is not null and o.ein = v_ein then 2::real
        when v_query is not null and o.search_tsv @@ v_query then 1::real + ts_rank(o.search_tsv, v_query)
        else similarity(o.name, v_q)
      end as score
    from public.organizations o
    where o.irs_status = 'active'
      and not o.admin_hidden
      and (v_causes is null or o.cause_areas && v_causes)
      and (v_places is null or o.city_normalized = any (v_places))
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
    f.updated_at,
    count(*) over () as total_count
  from filtered f
  order by f.verified desc, f.score desc, f.name asc, f.id asc
  limit v_per_page
  offset (v_page - 1) * v_per_page;
end;
$$;

revoke execute on function public.search_organizations(text, text[], text, boolean, text, int, int, text[])
  from public;
grant execute on function public.search_organizations(text, text[], text, boolean, text, int, int, text[])
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- organization_by_slug: one profile page (SPEC 5.5). Same signature and return type as the 0400
-- function, so its grants carry over. An admin-hidden organization is a 404 for everyone,
-- its own member included; the admin screens read the table directly.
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
    and not o.admin_hidden
  limit 1;
$$;

-- ---------------------------------------------------------------------------
-- match_candidates: every organization Donor Match may score (SPEC 6.6). Same signature and
-- return type as the 0400 function, so its service-role-only grant carries over. An admin-hidden
-- organization is never scored, so a hidden or merged profile cannot appear in results.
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
    and not o.admin_hidden
    and o.donor_match_eligible
    and o.match_vector is not null;
$$;
