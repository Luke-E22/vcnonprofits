-- Directory search over the cause area labels as well as the keys (SPEC 5.4, 6.3).
--
-- organizations.cause_areas stores the keys (basic_needs, arts_culture and so on). The 0200
-- search_tsv indexed only those keys, which the english parser splits at the underscore, so the
-- words of a label such as Food, housing and crisis never reached the vector. A search for "food",
-- the example the Directory's own hint gives, found only the few organizations with the word in
-- their name or mission. search_tsv now indexes each key and its display label, which is what the
-- preview backend already does (searchDocument in src/lib/data/fixtures.ts), so preview mode and
-- Postgres agree.

-- ---------------------------------------------------------------------------
-- The cause areas and their labels
-- ---------------------------------------------------------------------------

-- The ten cause areas of SPEC 6.3 with the labels the Directory shows, in the order of CAUSE_AREAS
-- in src/data/cause-areas.ts. supabase/migrations.test.ts keeps the two lists equal. The member
-- News guard (20261028000300) reads the labels from here as well.
create or replace function public.cause_areas()
returns table (key text, label text)
language sql
immutable
parallel safe
set search_path = public
as $$
  values
    ('arts_culture', 'Arts and culture'),
    ('education', 'Education'),
    ('youth', 'Youth'),
    ('economic_opportunity', 'Economic opportunity'),
    ('basic_needs', 'Food, housing and crisis'),
    ('health', 'Health'),
    ('environment', 'Environment'),
    ('animals', 'Animals'),
    ('seniors', 'Seniors'),
    ('community_civic', 'Community and civic life');
$$;

-- The labels of a cause_areas array, joined by spaces in the array's order. A key that is not one
-- of the ten is left out; an array with none of them gives null. Immutable, like
-- immutable_array_to_string, so the generated column below can call it.
create or replace function public.cause_area_labels(keys text[])
returns text
language sql
immutable
strict
parallel safe
set search_path = public
as $$
  select string_agg(c.label, ' ' order by u.ord)
  from unnest(keys) with ordinality as u (key, ord)
  join public.cause_areas() as c on c.key = u.key;
$$;

-- ---------------------------------------------------------------------------
-- search_tsv with the labels
-- ---------------------------------------------------------------------------

-- A generated column's expression cannot be changed in place before Postgres 17, so the column is
-- dropped and added again with the same name. Dropping it drops organizations_search_tsv_idx,
-- which is created again below. Name (A), mission (B) and city (C) are unchanged; the cause section
-- (C) now holds the keys and their labels.
alter table public.organizations drop column search_tsv;

alter table public.organizations
  add column search_tsv tsvector generated always as (
    setweight(to_tsvector('english', coalesce(name, '')), 'A')
    || setweight(to_tsvector('english', coalesce(mission, '')), 'B')
    || setweight(to_tsvector('english', coalesce(city_normalized, '')), 'C')
    || setweight(
      to_tsvector(
        'english',
        coalesce(public.immutable_array_to_string(cause_areas, ' '), '')
          || ' '
          || coalesce(public.cause_area_labels(cause_areas), '')
      ),
      'C'
    )
  ) stored;

create index organizations_search_tsv_idx on public.organizations using gin (search_tsv);

-- Both functions are pure lookups over constants and hold nothing private, so every role keeps
-- the execute grant Supabase gives new functions in public.
