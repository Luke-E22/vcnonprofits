// A light, in-memory, fixed-window rate limit for the Donor Match API and the results email.
//
// Best effort only. On Vercel every serverless instance has its own memory, instances start and
// stop at will, and a burst can land on several of them, so a determined client can exceed the
// limit. It is here to stop an accidental loop or a casual script from filling quiz_results or
// sending a stream of emails, not to be a security boundary. A shared store (Upstash, Vercel KV or
// a Postgres table) would make it exact if that is ever needed.

export interface RateLimitResult {
  allowed: boolean;
  /** Whole seconds until the window resets, for the Retry-After header. */
  retryAfterSeconds: number;
}

export interface RateLimiter {
  check(key: string): RateLimitResult;
  /** Forget every key. Tests use it between cases. */
  reset(): void;
}

export interface RateLimiterOptions {
  /** Requests allowed per key per window. */
  limit: number;
  windowMs: number;
  now?: () => number;
  /** Once this many keys are tracked, expired windows are swept before a new key is added. */
  maxKeys?: number;
}

interface Window {
  count: number;
  startedAt: number;
}

export function createRateLimiter({
  limit,
  windowMs,
  now = Date.now,
  maxKeys = 10_000,
}: RateLimiterOptions): RateLimiter {
  const windows = new Map<string, Window>();

  function sweep(at: number) {
    for (const [key, window] of windows) {
      if (at - window.startedAt >= windowMs) windows.delete(key);
    }
    // Still full after the sweep: drop the oldest entries so memory stays bounded.
    while (windows.size >= maxKeys) {
      const oldest = windows.keys().next();
      if (oldest.done) break;
      windows.delete(oldest.value);
    }
  }

  return {
    check(key) {
      const at = now();
      let window = windows.get(key);
      if (!window || at - window.startedAt >= windowMs) {
        if (!window && windows.size >= maxKeys) sweep(at);
        window = { count: 0, startedAt: at };
        windows.set(key, window);
      }
      window.count += 1;
      const retryAfterSeconds = Math.max(1, Math.ceil((window.startedAt + windowMs - at) / 1000));
      return { allowed: window.count <= limit, retryAfterSeconds };
    },
    reset() {
      windows.clear();
    },
  };
}

/** The headers a client address can be read from. */
export interface HeaderReader {
  get(name: string): string | null;
}

/**
 * The caller's address as the platform reports it: the first x-forwarded-for entry (Vercel sets
 * it), then x-real-ip, else "unknown", which puts every caller without either header in one bucket.
 */
export function clientIp(headers: HeaderReader): string {
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (forwarded) return forwarded;
  const real = headers.get('x-real-ip')?.trim();
  return real || 'unknown';
}

/** POST /api/match: 30 quizzes a minute per address (SPEC 6.1, brief). */
export const MATCH_RATE_LIMIT = { limit: 30, windowMs: 60_000 } as const;

/** The results email: 5 sends per address per ten minutes, so the form cannot be used to spam. */
export const EMAIL_RATE_LIMIT = { limit: 5, windowMs: 10 * 60_000 } as const;

type ProcessState = typeof globalThis & {
  __vcnMatchRateLimiter?: RateLimiter;
  __vcnMatchEmailRateLimiter?: RateLimiter;
};

/** One limiter per process for the match API, kept on globalThis so dev reloads share it. */
export function matchRateLimiter(): RateLimiter {
  const state = globalThis as ProcessState;
  state.__vcnMatchRateLimiter ??= createRateLimiter(MATCH_RATE_LIMIT);
  return state.__vcnMatchRateLimiter;
}

/** One limiter per process for the results email. */
export function emailRateLimiter(): RateLimiter {
  const state = globalThis as ProcessState;
  state.__vcnMatchEmailRateLimiter ??= createRateLimiter(EMAIL_RATE_LIMIT);
  return state.__vcnMatchEmailRateLimiter;
}
