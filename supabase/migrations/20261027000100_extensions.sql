-- Extensions used by the schema.
-- pgcrypto: gen_random_uuid() for every primary key.
-- pg_trgm: trigram similarity on organizations.name for the Directory search fallback.
-- Supabase keeps extensions in the extensions schema, which is on the default search_path. The
-- schema already exists on Supabase; the create line only matters on a plain local Postgres.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_trgm with schema extensions;
