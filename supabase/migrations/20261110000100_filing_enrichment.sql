-- The IRS profile import (Luke, November 10, 2026; it changes SPEC 4, where mission was seeded
-- empty and match_vector seeded from NTEE). Mission, programs and website come from the latest
-- public filing, and cause areas and the match vector from that text.
--
-- 1. organizations records where each imported value came from, and when the filings were last
--    checked. A source that is not null means the value is still exactly what the import wrote.
-- 2. organizations_sources_follow_edits removes the source when the value changes any other way.
-- 3. apply_filing_enrichment is the import's only write: blanks and its own earlier values, never
--    a claimed organization or anything a person typed or removed. It can also take back a website
--    or Donate link it wrote. Service role only.
-- 4. match_candidates also returns can_act, so ties in Donor Match go to organizations a donor can
--    act on.
-- 5. claim_email_domain_matches takes the claim page's home page rule.

-- ---------------------------------------------------------------------------
-- 1. Where each imported value came from
-- ---------------------------------------------------------------------------

alter table public.organizations
  add column mission_source text,
  add column description_source text,
  add column website_source text,
  add column donate_url_source text,
  add column vector_source text,
  add column filings_checked_at timestamptz,
  add column filing_removed text[] not null default '{}';

-- The profile prints these three labels as the source line, so a value that is not a form and a
-- tax year never reaches the page. None of the seven columns is in the member-editable list of
-- organizations_guard_member_update, so a member's write to one is refused.
alter table public.organizations
  add constraint organizations_mission_source_format check (
    mission_source is null or mission_source ~ '^Form 990(-EZ|-PF|-N)?, tax year [0-9]{4}$'
  ),
  add constraint organizations_description_source_format check (
    description_source is null or description_source ~ '^Form 990(-EZ|-PF|-N)?, tax year [0-9]{4}$'
  ),
  add constraint organizations_website_source_format check (
    website_source is null or website_source ~ '^Form 990(-EZ|-PF|-N)?, tax year [0-9]{4}$'
  );

comment on column public.organizations.mission_source is
  'The filing the mission came from, such as Form 990, tax year 2024. Not null means the mission is still exactly what the import wrote.';
comment on column public.organizations.description_source is
  'The filing the description came from, such as Form 990, tax year 2024. Not null means the description is still exactly what the import wrote.';
comment on column public.organizations.website_source is
  'The filing the website came from, such as Form 990-N, tax year 2024. Not null means the website is still exactly what the import wrote.';
comment on column public.organizations.donate_url_source is
  'The page the import found the Donate link on, a URL. Not null means donate_url is still exactly what the import wrote.';
comment on column public.organizations.vector_source is
  'filing_text when the import set match_vector and cause_areas from filed text. Not null means both are still exactly what the import wrote.';
comment on column public.organizations.filings_checked_at is
  'When the import last looked at this organization''s filings, whether or not that look changed anything. Null until the first look.';
comment on column public.organizations.filing_removed is
  'Which of mission, description, website and donate_url a person blanked. The import never fills these again.';

-- ---------------------------------------------------------------------------
-- 2. A source does not outlive an edit
-- ---------------------------------------------------------------------------

-- The source says the value is as filed, so an edit by a member, an admin or a script removes it.
-- A row trigger sees values, not the columns a statement named, so a source counts as set in the
-- same statement when it changed with the value. apply_filing_enrichment below handles the one
-- write that changes a value and keeps its label.
--
-- A person who blanks a value has decided the profile should not say it, so the field goes in
-- filing_removed and the import leaves it blank from then on. The import's own clearing writes the
-- source in the same statement, which is how this tells the two apart.
--
-- cause_areas is compared as a set, because the forms send the boxes in their own order. A save
-- that changes nothing is not an edit.
--
-- A look at the filings that changed nothing is not a change to the profile, so updated_at, which
-- dates the sitemap, stays where it was. organizations_set_updated_at sorts before this trigger,
-- so the value it set is the one replaced here.
--
-- Triggers for one event fire in name order, and this name sorts after
-- organizations_guard_member_update on purpose. The guard refuses a change to any column outside
-- the member-editable list, and these source columns and filing_removed are outside it, so if they
-- changed first the guard would refuse the member's own edit.
create or replace function public.organizations_sources_follow_edits()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  -- A character that is not whitespace, by what JavaScript's trim() removes, so blank means the
  -- same here as in the import.
  v_has_text constant text := '[^[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]';
  v_not_edits constant text[] := array['filings_checked_at', 'updated_at', 'search_tsv'];
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_field text;
begin
  foreach v_field in array array['mission', 'description', 'website', 'donate_url'] loop
    if coalesce(v_old ->> v_field, '') ~ v_has_text
      and coalesce(v_new ->> v_field, '') !~ v_has_text
      and v_new -> (v_field || '_source') is not distinct from v_old -> (v_field || '_source')
      and not v_field = any(new.filing_removed)
    then
      new.filing_removed := array_append(new.filing_removed, v_field);
    end if;
  end loop;

  if new.mission is distinct from old.mission
    and new.mission_source is not distinct from old.mission_source
  then
    new.mission_source := null;
  end if;
  if new.description is distinct from old.description
    and new.description_source is not distinct from old.description_source
  then
    new.description_source := null;
  end if;
  if new.website is distinct from old.website
    and new.website_source is not distinct from old.website_source
  then
    new.website_source := null;
  end if;
  if new.donate_url is distinct from old.donate_url
    and new.donate_url_source is not distinct from old.donate_url_source
  then
    new.donate_url_source := null;
  end if;
  if (new.match_vector is distinct from old.match_vector
      or not (new.cause_areas @> old.cause_areas and new.cause_areas <@ old.cause_areas))
    and new.vector_source is not distinct from old.vector_source
  then
    new.vector_source := null;
  end if;

  if new.filings_checked_at is distinct from old.filings_checked_at
    and (to_jsonb(new) - v_not_edits) is not distinct from (v_old - v_not_edits)
  then
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;

create trigger organizations_sources_follow_edits
  before update on public.organizations
  for each row execute function public.organizations_sources_follow_edits();

-- ---------------------------------------------------------------------------
-- 3. The import's write
-- ---------------------------------------------------------------------------

-- p_patch is keyed by column: mission, description, website and donate_url each beside its
-- <column>_source, match_vector and cause_areas beside vector_source, and filings_checked_at.
-- p_expected_vector and p_expected_cause_areas are what the import read, so a vector or a pick of
-- causes changed since then is left alone. p_clear names the website or Donate link to take back.
-- The import applies the same fill rules before it calls this. Holding them here too, under the
-- row lock, means an edit that lands during a run cannot be overwritten. A claimed organization is
-- the member's, so it gets nothing, not even filings_checked_at. Nothing is written to a field a
-- person removed, and a label naming an older tax year does not replace a newer one.
--
-- A value with no text or no source counts as absent. That keeps a patch from erasing a field, and
-- a value written without its source would read as a person's edit and never refresh. Taking a
-- value back is p_clear's job alone, and it needs a source, which says the value is still what the
-- import wrote. A founding partner's website and Donate link stay whatever the import finds.
--
-- The result lists the fields written and cleared:<field> for each one taken back.
--
-- Security invoker, the default: the service role is the only caller and already writes this table.
create or replace function public.apply_filing_enrichment(
  p_org_id uuid,
  p_patch jsonb,
  p_expected_vector jsonb default null,
  p_expected_cause_areas text[] default null,
  p_clear text[] default '{}'
)
returns text[]
language plpgsql
set search_path = public
as $$
declare
  -- A character that is not whitespace, by what JavaScript's trim() removes, so blank means the
  -- same here as in the import.
  v_has_text constant text := '[^[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]';
  v_org public.organizations%rowtype;
  v_next public.organizations%rowtype;
  v_stored jsonb;
  v_field text;
  v_source text;
  v_changes jsonb := '{}';
  v_written text[] := '{}';
begin
  select * into v_org from public.organizations where id = p_org_id for update;
  if not found or v_org.claimed_by is not null then
    return '{}';
  end if;
  v_stored := to_jsonb(v_org);

  foreach v_field in array array['mission', 'description', 'website', 'donate_url'] loop
    v_source := v_field || '_source';
    if (p_patch ->> v_field) ~ v_has_text
      and (p_patch ->> v_source) ~ v_has_text
      and not v_field = any(v_org.filing_removed)
      and (coalesce(v_stored ->> v_field, '') !~ v_has_text or v_stored ->> v_source is not null)
      -- A donate_url_source is a page and not a label, so it names no year and this passes.
      and coalesce(
        substring(p_patch ->> v_source from 'tax year ([0-9]{4})$')::int
          >= substring(v_stored ->> v_source from 'tax year ([0-9]{4})$')::int,
        true
      )
    then
      v_changes := v_changes
        || jsonb_build_object(v_field, p_patch -> v_field, v_source, p_patch -> v_source);
      v_written := v_written || v_field;
    end if;
  end loop;

  foreach v_field in array array['website', 'donate_url'] loop
    v_source := v_field || '_source';
    if v_field = any(p_clear)
      and not v_field = any(v_written)
      and not v_org.founding_partner
      and v_stored ->> v_source is not null
    then
      v_changes := v_changes || jsonb_build_object(v_field, null, v_source, null);
      v_written := v_written || ('cleared:' || v_field);
    end if;
  end loop;

  if jsonb_typeof(p_patch -> 'match_vector') = 'object'
    and jsonb_typeof(p_patch -> 'cause_areas') = 'array'
    and (p_patch ->> 'vector_source') ~ v_has_text
    and not v_org.founding_partner
    and (
      v_org.vector_source is not null
      or (
        v_org.match_vector is not distinct from p_expected_vector
        and v_org.cause_areas @> p_expected_cause_areas
        and v_org.cause_areas <@ p_expected_cause_areas
      )
    )
  then
    v_changes := v_changes || jsonb_build_object(
      'match_vector', p_patch -> 'match_vector',
      'cause_areas', p_patch -> 'cause_areas',
      'vector_source', p_patch -> 'vector_source'
    );
    v_written := v_written || array['match_vector', 'cause_areas'];
  end if;

  if (p_patch ->> 'filings_checked_at') is not null then
    v_changes := v_changes
      || jsonb_build_object('filings_checked_at', p_patch -> 'filings_checked_at');
  end if;

  if v_changes = '{}' then
    return '{}';
  end if;

  -- organizations_sources_follow_edits reads a changed value under an unchanged source as an edit.
  -- The import does write that: an amended return or better cleaning under the same label, and
  -- vector_source is always filing_text. Clearing an unchanged source first means the write below
  -- sets value and source together, and the source stays. A field being taken back has no text
  -- here, so its source is left for the write below to clear with the value, which is what marks
  -- it as the import's doing and not a person's. With no source to clear this touches no row, so a
  -- run that changed nothing does not move updated_at.
  update public.organizations
  set
    mission_source = nullif(mission_source, v_changes ->> 'mission_source'),
    description_source = nullif(description_source, v_changes ->> 'description_source'),
    website_source = nullif(website_source, v_changes ->> 'website_source'),
    donate_url_source = nullif(donate_url_source, v_changes ->> 'donate_url_source'),
    vector_source = nullif(vector_source, v_changes ->> 'vector_source')
  where id = p_org_id
    and (
      mission_source = v_changes ->> 'mission_source'
      or description_source = v_changes ->> 'description_source'
      or website_source = v_changes ->> 'website_source'
      or donate_url_source = v_changes ->> 'donate_url_source'
      or vector_source = v_changes ->> 'vector_source'
    );

  v_next := jsonb_populate_record(v_org, v_changes);
  update public.organizations
  set
    mission = v_next.mission,
    mission_source = v_next.mission_source,
    description = v_next.description,
    description_source = v_next.description_source,
    website = v_next.website,
    website_source = v_next.website_source,
    donate_url = v_next.donate_url,
    donate_url_source = v_next.donate_url_source,
    match_vector = v_next.match_vector,
    cause_areas = v_next.cause_areas,
    vector_source = v_next.vector_source,
    filings_checked_at = v_next.filings_checked_at
  where id = p_org_id;

  return v_written;
end;
$$;

revoke execute on function public.apply_filing_enrichment(uuid, jsonb, jsonb, text[], text[]) from public;
revoke execute on function public.apply_filing_enrichment(uuid, jsonb, jsonb, text[], text[]) from anon, authenticated;
grant execute on function public.apply_filing_enrichment(uuid, jsonb, jsonb, text[], text[]) to service_role;

-- ---------------------------------------------------------------------------
-- 4. match_candidates with can_act
-- ---------------------------------------------------------------------------

-- A function's result columns cannot change in place, so it is dropped and created again, with the
-- filters and the definer settings of the 0400 follow-ups file. Dropping it drops its grants, and
-- Supabase's default privileges give the new function to anon, authenticated and service_role by
-- name, so the revokes and the service-role-only grant are repeated below. can_act is true when
-- the website or the Donate link holds any text; concat treats a null as empty, so it is never null.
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
  verified boolean,
  can_act boolean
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
    o.verified,
    concat(o.website, o.donate_url) ~ '[^[:space:]\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]' as can_act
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

-- ---------------------------------------------------------------------------
-- 5. An email domain claim needs the website to be a home page
-- ---------------------------------------------------------------------------

-- The 20261028000300 function with one addition. websiteDomain in src/lib/claims/domain.ts no
-- longer takes a website past the home page, because example.org/chapters/ventura is one chapter on
-- somebody else's site and an address at that domain proves nothing. The test below is isHomePath
-- from that file, on a value already in lower case. create or replace keeps the owner and the
-- grants, so anon still cannot run it and signed-in callers and the service role still can.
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
  v_path text;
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
  -- A web address reads a backslash as a slash, in a browser and on the claim page alike.
  v_path := replace(coalesce(substring(v_site from '^[^/?#\\]*([/\\][^?#]*)'), '/'), '\', '/');
  if v_path !~ '^/(?:(?:en|es|fr|de|it|pt|zh|ko|ja|vi|tl)(?:-[a-z]{2})?/?)?(?:(?:index|default|home)(?:\.[a-z]+)?/?)?$' then
    return false;
  end if;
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
