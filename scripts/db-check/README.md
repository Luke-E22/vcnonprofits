# Database check

`pnpm db:check` applies every file in `supabase/migrations` and `supabase/seed.sql` to an in-process Postgres (PGlite), then runs row level security scenarios as the real Supabase roles. No Supabase project, Docker or network is needed.

- `supabase-shim.sql` recreates the parts of Supabase the migrations rely on: the anon, authenticated and service_role roles, `auth.users` with `auth.uid()`, `auth.role()`, `auth.email()` and `auth.jwt()`, and `storage.buckets` and `storage.objects` with their helper functions.
- `run.mjs` builds a fresh database, applies the shim, each migration in name order, then the seed twice (it must be safe to re-run). On a failure it prints the file, SQLSTATE, line and column.
- `rls.mjs` runs each scenario in its own transaction with `set local role` and `request.jwt.claims`, the way PostgREST does, then rolls back. It exits 1 on any failed check; `--verbose` prints passing checks too.

Run it after every migration change. It does not cover PostgREST itself (max rows, embedding), the Storage server's size and type checks, GoTrue or pg_cron; the first `supabase db push` to a real project is still the final test.
