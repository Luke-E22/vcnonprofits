-- Row level security on every table (CLAUDE.md hard rule), the helper functions the policies use,
-- and the triggers that keep members inside the member-editable columns.
--
-- Roles: anon (signed out), authenticated (signed in), service_role (server code and scripts only;
-- bypasses RLS). A direct database connection such as the SQL editor or psql has no JWT, so
-- auth.uid() is null there and the guard triggers let it through.

-- ---------------------------------------------------------------------------
-- Helper functions
-- ---------------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.role = 'admin' from public.profiles p where p.id = auth.uid()),
    false
  );
$$;

create or replace function public.my_org_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select p.org_id from public.profiles p where p.id = auth.uid();
$$;

-- True when org_id holds a membership that still counts: active, trialing or comped, or past_due
-- for fewer than 14 days (the SPEC 8.2 grace). Posting news and the Featured add-on both hang on
-- it. Reads memberships, which the public cannot, so it is security definer.
create or replace function public.membership_in_good_standing(org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.memberships m
    where m.org_id = membership_in_good_standing.org_id
      and (
        m.status in ('active', 'trialing', 'comped')
        or (m.status = 'past_due' and m.status_changed_at >= now() - interval '14 days')
      )
  );
$$;

-- True when the caller belongs to org_id, holds the member or admin role, and the organization
-- is verified (SPEC 4: only orgs with verified = true can sign).
create or replace function public.can_sign_on(org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    join public.organizations o on o.id = p.org_id
    where p.id = auth.uid()
      and p.org_id = can_sign_on.org_id
      and p.role in ('member', 'admin')
      and o.verified
  );
$$;

-- Supabase's default privileges grant execute on every new function in public to anon,
-- authenticated and service_role by name, so a revoke from public leaves those grants in place. A
-- function a role must not call is revoked from that role by name as well.
revoke execute on function public.is_admin() from public;
revoke execute on function public.my_org_id() from public;
revoke execute on function public.membership_in_good_standing(uuid) from public;
revoke execute on function public.membership_in_good_standing(uuid) from anon;
revoke execute on function public.can_sign_on(uuid) from public;
grant execute on function public.is_admin() to anon, authenticated, service_role;
grant execute on function public.my_org_id() to anon, authenticated, service_role;
grant execute on function public.membership_in_good_standing(uuid) to authenticated, service_role;
grant execute on function public.can_sign_on(uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Guard triggers
-- ---------------------------------------------------------------------------

-- Members may change only the member-editable columns of their own organization. Everything else
-- belongs to the IRS import, the claim flow, Stripe or an admin. donor_match_eligible is editable
-- in one direction only, an opt-out. The service role and direct database connections have no
-- auth.uid() and pass through.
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
  return new;
end;
$$;

create trigger organizations_guard_member_update
  before update on public.organizations
  for each row execute function public.organizations_guard_member_update();

-- A person may edit their own profile (full_name) but not promote themselves, attach an
-- organization or change the email. profiles.email mirrors the sign-in email through
-- handle_user_email_change; the SPEC 5.10 domain match must read the verified auth user's
-- email, never this column, and this guard keeps the column honest either way.
create or replace function public.profiles_guard_role_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if new.role is distinct from old.role
    or new.org_id is distinct from old.org_id
    or new.email is distinct from old.email
  then
    raise exception 'Only an admin can change a profile role, organization or email'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger profiles_guard_role_update
  before update on public.profiles
  for each row execute function public.profiles_guard_role_update();

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------

alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.org_claims enable row level security;
alter table public.memberships enable row level security;
alter table public.news_items enable row level security;
alter table public.rss_feeds enable row level security;
alter table public.quiz_results enable row level security;
alter table public.policy_positions enable row level security;
alter table public.sign_ons enable row level security;
alter table public.settings enable row level security;
alter table public.import_review enable row level security;
alter table public.import_logs enable row level security;
alter table public.featured_waitlist enable row level security;

-- ---------------------------------------------------------------------------
-- organizations
-- ---------------------------------------------------------------------------

create policy organizations_public_select on public.organizations
  for select to anon, authenticated
  using (irs_status = 'active');

-- A member can always read their own organization, even when the IRS status changes.
create policy organizations_member_select on public.organizations
  for select to authenticated
  using (id = public.my_org_id());

create policy organizations_member_update on public.organizations
  for update to authenticated
  using (id = public.my_org_id())
  with check (id = public.my_org_id());

create policy organizations_admin_all on public.organizations
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------

create policy profiles_own_select on public.profiles
  for select to authenticated
  using (id = auth.uid());

create policy profiles_own_update on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

create policy profiles_admin_all on public.profiles
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- org_claims
-- ---------------------------------------------------------------------------

create policy org_claims_own_select on public.org_claims
  for select to authenticated
  using (user_id = auth.uid());

-- A document claim points at a file in the claimant's own claim-evidence folder
-- (<user id>/<org id>/<file>, the folder the storage policy lets them write), so a claim can
-- never borrow someone else's upload for the admin queue.
create policy org_claims_own_insert on public.org_claims
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
    and (evidence_path is null or split_part(evidence_path, '/', 1) = auth.uid()::text)
  );

create policy org_claims_admin_all on public.org_claims
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- memberships: a member reads their own organization's row; admins read and write every row
-- (SPEC 4 "own org; admin all", SPEC 5.12 comped and founding memberships). Stripe writes through
-- the service role. Members never write: there is no member insert, update or delete policy.
-- ---------------------------------------------------------------------------

create policy memberships_member_select on public.memberships
  for select to authenticated
  using (org_id = public.my_org_id());

create policy memberships_admin_all on public.memberships
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- news_items
-- ---------------------------------------------------------------------------

create policy news_items_public_select on public.news_items
  for select to anon, authenticated
  using (status = 'published' and (published_at is null or published_at <= now()));

create policy news_items_member_select on public.news_items
  for select to authenticated
  using (org_id = public.my_org_id());

-- Members post their own stories while their membership is in good standing (SPEC 1: non-members
-- do not post; SPEC 8.2: posting stops 14 days into past_due). The posts_per_year quota is
-- enforced by the news_items_guard_member_quota trigger in the 0400 migration, which can see the
-- old row. RSS and coalition items come through the service role.
create policy news_items_member_insert on public.news_items
  for insert to authenticated
  with check (
    org_id = public.my_org_id()
    and source = 'member'
    and featured = false
    and public.membership_in_good_standing(org_id)
  );

create policy news_items_member_update on public.news_items
  for update to authenticated
  using (org_id = public.my_org_id() and source = 'member')
  with check (
    org_id = public.my_org_id()
    and source = 'member'
    and featured = false
    and public.membership_in_good_standing(org_id)
  );

create policy news_items_member_delete on public.news_items
  for delete to authenticated
  using (org_id = public.my_org_id());

create policy news_items_admin_all on public.news_items
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- rss_feeds
-- ---------------------------------------------------------------------------

create policy rss_feeds_member_all on public.rss_feeds
  for all to authenticated
  using (org_id = public.my_org_id())
  with check (org_id = public.my_org_id());

create policy rss_feeds_admin_all on public.rss_feeds
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- quiz_results: written only by the Donor Match API through the service role, which is what
-- SPEC 4 "insert public" means in practice: the quiz is public, the row is not. No anon or
-- authenticated write policy, so nobody can forge a results page or a Featured placement by
-- writing result_org_ids and featured_org_ids directly. The results page reads one row by its
-- unguessable id through the service role; admins see everything (SPEC 4 "admin all").
-- ---------------------------------------------------------------------------

create policy quiz_results_admin_all on public.quiz_results
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- policy_positions
-- ---------------------------------------------------------------------------

create policy policy_positions_public_select on public.policy_positions
  for select to anon, authenticated
  using (status in ('published', 'adopted'));

create policy policy_positions_admin_all on public.policy_positions
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- sign_ons
-- ---------------------------------------------------------------------------

create policy sign_ons_public_select on public.sign_ons
  for select to anon, authenticated
  using (true);

-- Only a position the public can see (published or adopted) can be signed, so a draft's count
-- cannot move before publication.
create policy sign_ons_member_insert on public.sign_ons
  for insert to authenticated
  with check (
    org_id = public.my_org_id()
    and public.can_sign_on(org_id)
    and (signed_by is null or signed_by = auth.uid())
    and exists (
      select 1
      from public.policy_positions p
      where p.id = position_id and p.status in ('published', 'adopted')
    )
  );

create policy sign_ons_member_delete on public.sign_ons
  for delete to authenticated
  using (org_id = public.my_org_id());

create policy sign_ons_admin_all on public.sign_ons
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- settings, import_review, import_logs: admin only
-- ---------------------------------------------------------------------------

create policy settings_admin_all on public.settings
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy import_review_admin_all on public.import_review
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy import_logs_admin_all on public.import_logs
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- featured_waitlist: anyone can join; admins read
-- ---------------------------------------------------------------------------

create policy featured_waitlist_public_insert on public.featured_waitlist
  for insert to anon, authenticated
  with check (true);

create policy featured_waitlist_admin_select on public.featured_waitlist
  for select to authenticated
  using (public.is_admin());
