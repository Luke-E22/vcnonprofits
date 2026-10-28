-- Every table in SPEC.md section 4, plus import_review, import_logs, featured_waitlist and settings.
-- Every table has id uuid default gen_random_uuid() primary key (profiles is keyed by auth.users),
-- created_at and updated_at, and an updated_at trigger. RLS is enabled in the 0300 migration.

-- ---------------------------------------------------------------------------
-- Shared trigger and helper functions
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- array_to_string is only stable in Postgres, so a generated column cannot call it directly.
-- Joining a text[] with a separator is deterministic, so this wrapper is safe to mark immutable.
create or replace function public.immutable_array_to_string(parts text[], separator text)
returns text
language sql
immutable
strict
parallel safe
set search_path = public
as $$
  select array_to_string(parts, separator);
$$;

-- ---------------------------------------------------------------------------
-- organizations
-- ---------------------------------------------------------------------------

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  ein text not null,
  slug text not null,
  name text not null,
  sort_name text,
  street text,
  city text,
  state text,
  zip text,
  city_normalized text,
  website text,
  phone text,
  mission text,
  description text,
  logo_path text,
  ntee_code text,
  cause_areas text[] not null default '{}',
  subsection text,
  foundation_code text,
  revenue_amount numeric,
  revenue_band text,
  ruling_year int,
  irs_status text not null default 'active',
  claimed_by uuid,
  verified boolean not null default false,
  featured boolean not null default false,
  -- Admin comp of Featured placement (SPEC 5.12 "set featured manually (comped)"). organizations.featured
  -- is derived from this flag, founding_partner and the membership add-on by reconcile_featured().
  featured_comped boolean not null default false,
  founding_partner boolean not null default false,
  donate_url text,
  donor_match_eligible boolean not null default true,
  match_vector jsonb,
  cities_served text[] not null default '{}',
  countywide boolean not null default false,
  source text not null default 'irs_bmf',
  irs_last_seen_at timestamptz,
  search_tsv tsvector generated always as (
    setweight(to_tsvector('english', coalesce(name, '')), 'A')
    || setweight(to_tsvector('english', coalesce(mission, '')), 'B')
    || setweight(to_tsvector('english', coalesce(city_normalized, '')), 'C')
    || setweight(
      to_tsvector('english', coalesce(public.immutable_array_to_string(cause_areas, ' '), '')),
      'C'
    )
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint organizations_ein_format check (ein ~ '^[0-9]{9}$'),
  constraint organizations_revenue_band_check check (
    revenue_band is null
    or revenue_band in (
      'Small organization',
      'Under $250K',
      '$250K to $1M',
      '$1M to $5M',
      '$5M to $10M',
      'Over $10M'
    )
  ),
  constraint organizations_irs_status_check check (irs_status in ('active', 'revoked', 'unknown')),
  constraint organizations_source_check check (source in ('irs_bmf', 'manual'))
);

comment on column public.organizations.featured_comped is
  'Admin-set Featured comp. featured is derived from featured_comped, founding_partner and an active Featured add-on.';
comment on column public.organizations.featured is
  'Derived by reconcile_featured() and the Stripe webhook. Never edit by hand; set featured_comped instead.';

create unique index organizations_ein_key on public.organizations using btree (ein);
create unique index organizations_slug_key on public.organizations using btree (slug);
create index organizations_search_tsv_idx on public.organizations using gin (search_tsv);
create index organizations_name_trgm_idx on public.organizations using gin (name extensions.gin_trgm_ops);
create index organizations_city_normalized_idx on public.organizations using btree (city_normalized);
create index organizations_cause_areas_idx on public.organizations using gin (cause_areas);
create index organizations_featured_idx on public.organizations using btree (featured) where featured;
create index organizations_irs_status_idx on public.organizations using btree (irs_status);
create index organizations_donor_match_eligible_idx on public.organizations
  using btree (donor_match_eligible) where donor_match_eligible;

create trigger organizations_set_updated_at
  before update on public.organizations
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- profiles (keyed by auth.users)
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  role text not null default 'donor',
  org_id uuid references public.organizations (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_role_check check (role in ('donor', 'member', 'admin'))
);

create index profiles_org_id_idx on public.profiles using btree (org_id);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

alter table public.organizations
  add constraint organizations_claimed_by_fkey
  foreign key (claimed_by) references public.profiles (id) on delete set null;

-- A profile row for every new auth user, with the donor role and the sign-in email.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, role)
  values (new.id, new.email, 'donor')
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep profiles.email in step when a person changes their sign-in email.
create or replace function public.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles set email = new.email where id = new.id and email is distinct from new.email;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row execute function public.handle_user_email_change();

-- ---------------------------------------------------------------------------
-- org_claims
-- ---------------------------------------------------------------------------

create table public.org_claims (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending',
  method text not null,
  evidence_path text,
  note text,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint org_claims_status_check check (status in ('pending', 'approved', 'rejected')),
  constraint org_claims_method_check check (method in ('email_domain', 'document'))
);

create index org_claims_org_id_idx on public.org_claims using btree (org_id);
create index org_claims_user_id_idx on public.org_claims using btree (user_id);
create index org_claims_status_idx on public.org_claims using btree (status);

create trigger org_claims_set_updated_at
  before update on public.org_claims
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- memberships
-- ---------------------------------------------------------------------------

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  stripe_customer_id text,
  stripe_subscription_id text,
  tier text not null,
  status text not null,
  featured_addon boolean not null default false,
  posts_per_year int,
  current_period_end timestamptz,
  -- When status last changed. The 14-day past_due grace in SPEC 8.2 counts from here. Maintained by trigger.
  status_changed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint memberships_tier_check check (tier in ('quarterly', 'monthly', 'weekly', 'founding')),
  constraint memberships_status_check check (
    status in ('active', 'past_due', 'canceled', 'trialing', 'comped')
  )
);

comment on column public.memberships.status_changed_at is
  'Set by trigger whenever status changes. The past_due grace period is 14 days from this timestamp.';

create unique index memberships_org_id_key on public.memberships using btree (org_id);
create index memberships_stripe_customer_id_idx on public.memberships using btree (stripe_customer_id);
create index memberships_stripe_subscription_id_idx on public.memberships
  using btree (stripe_subscription_id);

create or replace function public.memberships_track_status()
returns trigger
language plpgsql
as $$
begin
  if new.status is distinct from old.status then
    new.status_changed_at := now();
  end if;
  return new;
end;
$$;

create trigger memberships_set_updated_at
  before update on public.memberships
  for each row execute function public.set_updated_at();

create trigger memberships_track_status
  before update on public.memberships
  for each row execute function public.memberships_track_status();

-- ---------------------------------------------------------------------------
-- news_items
-- ---------------------------------------------------------------------------

create table public.news_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references public.organizations (id) on delete cascade,
  slug text,
  headline text not null,
  excerpt text,
  body text,
  url text,
  external boolean not null default false,
  category text,
  featured boolean not null default false,
  status text not null default 'published',
  source text not null default 'member',
  published_at timestamptz,
  rss_guid text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint news_items_status_check check (status in ('draft', 'published', 'hidden')),
  constraint news_items_source_check check (source in ('member', 'rss', 'coalition')),
  -- Members may insert external links, so the scheme is pinned here: no javascript: or data: URLs
  -- can reach the News page whatever a renderer does with the value.
  constraint news_items_url_check check (url is null or url ~* '^https?://')
);

-- category is free text; the app keeps it to NEWS_CATEGORIES from src/data/cause-areas.ts.

create unique index news_items_slug_key on public.news_items using btree (slug);
create unique index news_items_org_rss_guid_key on public.news_items
  using btree (org_id, rss_guid) where rss_guid is not null;
create index news_items_org_id_idx on public.news_items using btree (org_id);
create index news_items_feed_idx on public.news_items
  using btree (status, published_at desc);
create index news_items_category_idx on public.news_items using btree (category);

create trigger news_items_set_updated_at
  before update on public.news_items
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- rss_feeds
-- ---------------------------------------------------------------------------

create table public.rss_feeds (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  url text not null,
  last_fetched_at timestamptz,
  last_status text,
  etag text,
  error_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index rss_feeds_org_id_idx on public.rss_feeds using btree (org_id);

create trigger rss_feeds_set_updated_at
  before update on public.rss_feeds
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- quiz_results
-- ---------------------------------------------------------------------------

create table public.quiz_results (
  id uuid primary key default gen_random_uuid(),
  answers jsonb not null default '{}'::jsonb,
  -- QUESTION_BANK_VERSION from src/lib/match/questions.ts at the time of the quiz (SPEC 6.1), so
  -- a result can be re-scored after the bank changes. No default: the API must say which bank.
  question_bank_version int not null,
  donor_vector jsonb,
  result_org_ids uuid[] not null default '{}',
  featured_org_ids uuid[] not null default '{}',
  email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint quiz_results_email_check check (email is null or email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
);

create index quiz_results_created_at_idx on public.quiz_results using btree (created_at desc);

create trigger quiz_results_set_updated_at
  before update on public.quiz_results
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- policy_positions
-- ---------------------------------------------------------------------------

create table public.policy_positions (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  title text not null,
  summary text,
  position_md text,
  evidence_md text,
  ask_md text,
  status text not null default 'draft',
  deadline date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint policy_positions_status_check check (
    status in ('draft', 'published', 'adopted', 'archived')
  )
);

create unique index policy_positions_slug_key on public.policy_positions using btree (slug);
create index policy_positions_status_idx on public.policy_positions using btree (status);

create trigger policy_positions_set_updated_at
  before update on public.policy_positions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- sign_ons
-- ---------------------------------------------------------------------------

create table public.sign_ons (
  id uuid primary key default gen_random_uuid(),
  position_id uuid not null references public.policy_positions (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  signed_by uuid references public.profiles (id) on delete set null,
  signed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index sign_ons_position_org_key on public.sign_ons using btree (position_id, org_id);
create index sign_ons_org_id_idx on public.sign_ons using btree (org_id);

create trigger sign_ons_set_updated_at
  before update on public.sign_ons
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- settings
-- ---------------------------------------------------------------------------

create table public.settings (
  key text primary key,
  value jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger settings_set_updated_at
  before update on public.settings
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- import_review (SPEC 7.2: rows that matched on ZIP but not city, or the reverse)
-- ---------------------------------------------------------------------------

create table public.import_review (
  id uuid primary key default gen_random_uuid(),
  ein text,
  name text,
  city text,
  zip text,
  reason text,
  raw jsonb,
  resolved boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index import_review_resolved_idx on public.import_review using btree (resolved) where not resolved;
create index import_review_ein_idx on public.import_review using btree (ein);

create trigger import_review_set_updated_at
  before update on public.import_review
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- import_logs (SPEC 7.4: counts of new, updated, dropped per refresh)
-- ---------------------------------------------------------------------------

create table public.import_logs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  source text,
  counts jsonb,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index import_logs_started_at_idx on public.import_logs using btree (started_at desc);

create trigger import_logs_set_updated_at
  before update on public.import_logs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- featured_waitlist (SPEC 8.1: collected when the per-cause Featured cap is reached)
-- ---------------------------------------------------------------------------

create table public.featured_waitlist (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references public.organizations (id) on delete set null,
  email text not null,
  cause_area text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint featured_waitlist_email_check check (email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
);

create index featured_waitlist_org_id_idx on public.featured_waitlist using btree (org_id);

create trigger featured_waitlist_set_updated_at
  before update on public.featured_waitlist
  for each row execute function public.set_updated_at();
