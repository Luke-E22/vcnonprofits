// What every scheduled job shares. A job is a plain async function over injected dependencies
// that answers { status, body }, so the thin Next route under src/app/api/cron (a manual run, or
// local development) and the Netlify background function under netlify/functions-src answer with
// the same thing. Nothing here, or in any job, imports next/server or next/headers: the Netlify
// functions are bundled by scripts/build-functions.mjs without Next.js.

import type { AdminSupabaseClient } from '@/lib/supabase/admin';

/** A job's answer: an HTTP status and a JSON body, for a Response or for a log line. */
export interface JobResult {
  status: number;
  body: Record<string, unknown>;
}

/** The environment a job reads, process.env unless a test passes its own. */
export type JobEnv = Readonly<Record<string, string | undefined>>;

/** The dependencies every job takes. */
export interface JobDeps {
  /** The service role client, or null when Supabase is not configured (the job answers 503). */
  admin: AdminSupabaseClient | null;
  /** The environment, read only to name what is missing; process.env by default. */
  env?: JobEnv;
  /** The clock; new Date() by default. */
  now?: () => Date;
  /** Progress lines; console.log with the job's prefix by default. */
  log?: (line: string) => void;
}

/** The two variables the service role client needs (src/lib/supabase/admin.ts). */
export const SERVICE_ROLE_VARIABLES = ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'];

/**
 * The 503 a job answers when the service role client is missing, naming the variables the
 * environment lacks (both when it seems to have them, since the client was still not made).
 */
export function supabaseNotConfigured(task: string, env: JobEnv): JobResult {
  const missing = SERVICE_ROLE_VARIABLES.filter((name) => !env[name]);
  const names = (missing.length > 0 ? missing : SERVICE_ROLE_VARIABLES).join(' and ');
  return {
    status: 503,
    body: {
      ok: false,
      error: `Supabase is not configured. Set ${names} before ${task} can run.`,
    },
  };
}

/** The message of anything thrown. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return String(error);
}

/** A job's answer as a Response, for the Next routes and the Netlify functions. */
export function jobResponse(result: JobResult): Response {
  return Response.json(result.body, { status: result.status });
}
