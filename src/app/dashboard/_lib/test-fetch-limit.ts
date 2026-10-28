// How often a member may use Test fetch on the RSS tab: five a minute per organization. Each test
// fetch makes the server request an outside address, so this stops a run of clicks or a script
// from turning the dashboard into a fetcher. Best effort, like the Donor Match limits: the window
// lives in each server instance's memory (src/app/api/match/rate-limit.ts says why that is enough).
// It lives outside rss/actions.ts because a 'use server' module may export only async functions.

import { createRateLimiter, type RateLimiter } from '@/app/api/match/rate-limit';

/** Five test fetches per organization per minute. */
export const TEST_FETCH_RATE_LIMIT = { limit: 5, windowMs: 60_000 } as const;

export const TEST_FETCH_LIMITED_MESSAGE =
  'You have tested a feed several times in the last minute. Try again in a minute.';

type ProcessState = typeof globalThis & { __vcnTestFetchRateLimiter?: RateLimiter };

/**
 * One limiter per process for Test fetch, keyed by the member's org id and kept on globalThis so
 * dev reloads share it. The clock is read on every check, so a test can move it.
 */
export function testFetchRateLimiter(): RateLimiter {
  const state = globalThis as ProcessState;
  state.__vcnTestFetchRateLimiter ??= createRateLimiter({
    ...TEST_FETCH_RATE_LIMIT,
    now: () => Date.now(),
  });
  return state.__vcnTestFetchRateLimiter;
}
