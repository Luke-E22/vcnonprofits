// Reads the public Supabase settings. Safe to import from client and server code: only the
// NEXT_PUBLIC_ values are touched here. The service role key lives in admin.ts.

export type SupabaseEnv = {
  url: string;
  anonKey: string;
};

/** True when both public values are set. Pages render without a database when this is false. */
export function isSupabaseConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

/** The project URL and anon key, or a clear error naming the variable that is missing. */
export function getSupabaseEnv(): SupabaseEnv {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const missing = [
    !url && 'NEXT_PUBLIC_SUPABASE_URL',
    !anonKey && 'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  ].filter((name): name is string => Boolean(name));
  if (missing.length > 0 || !url || !anonKey) {
    throw new Error(
      `Supabase is not configured. Set ${missing.join(' and ')} in .env.local (see .env.example).`,
    );
  }
  return { url, anonKey };
}
