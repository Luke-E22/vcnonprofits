-- Follow-ups from the final review: the feed server's own Last-Modified for the hourly RSS import,
-- and verified on every Donor Match candidate.
--
-- 1. rss_feeds.last_modified keeps the Last-Modified header the feed server sent with the last
--    full read, which the hourly import (src/app/api/cron/rss/import-feeds.ts) sends back as
--    If-Modified-Since (SPEC 9: conditional requests with ETag and Last-Modified). Until now the
--    import could only send the time of its own last fetch, a date from our clock that the feed
--    server compares with its own. The column belongs to the import, like last_fetched_at,
--    last_status, etag and error_count, and rss_feeds_guard_member_write gives it the etag rule: a
--    member never sets it, and clears it only beside a new address, as the RSS tab's Save does.
-- 2. match_candidates also returns verified, which breaks ties in the Donor Match ranking, so the
--    server reads it with the candidates instead of in a second paged read of the verified
--    organizations. Same filters and the same service-role-only grant.

-- ---------------------------------------------------------------------------
-- 1. rss_feeds.last_modified, written by the hourly import only
-- ---------------------------------------------------------------------------

alter table public.rss_feeds
  add column last_modified text;

comment on column public.rss_feeds.last_modified is
  'The Last-Modified header the feed server sent with the last full read of the feed, as sent, or null when it sent none. The hourly RSS import writes it through the service role, sends it back as If-Modified-Since and keeps it through a 304 or a failure. A member never sets it and clears it only beside a new feed address, as with etag.';

-- The 0300 guard (20261028000300_member_write_guards.sql) with last_modified added in the three
-- places etag appears: a member's update may name it, a new feed arrives without it, and a member
-- may change it only to null and only beside a new address. Every other rule is unchanged, and
-- the trigger rss_feeds_guard_member_write already calls this function.
create or replace function public.rss_feeds_guard_member_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_member_columns constant text[] := array[
    'url', 'error_count', 'last_status', 'last_fetched_at', 'etag', 'last_modified', 'updated_at'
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
      or new.last_modified is not null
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
    or (
      new.last_modified is distinct from old.last_modified
      and (new.last_modified is not null or new.url is not distinct from old.url)
    )
  then
    raise exception 'Only the hourly import records how a feed was fetched; a member can only start it over'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. match_candidates with verified
-- ---------------------------------------------------------------------------

-- A function's result columns cannot change in place, so it is dropped and created again. The
-- filters are the 0100 integration file's: active, not hidden or merged by an admin, in Donor
-- Match, and with a vector. Dropping it drops its grants, and Supabase's default privileges give
-- the new function to anon, authenticated and service_role by name, so the 0400 revokes and the
-- service-role-only grant are repeated below.
drop function public.match_candidates();

create function public.match_candidates()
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
  featured_active boolean,
  verified boolean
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
    (o.founding_partner or o.featured_comped or public.featured_membership_active(o.id)) as featured_active,
    o.verified
  from public.organizations o
  where o.irs_status = 'active'
    and not o.admin_hidden
    and o.donor_match_eligible
    and o.match_vector is not null;
$$;

-- Reads memberships through featured_membership_active, so the server alone runs it (/api/match
-- and the admin Donor Match preview use the service role).
revoke execute on function public.match_candidates() from public;
revoke execute on function public.match_candidates() from anon, authenticated;
grant execute on function public.match_candidates() to service_role;
