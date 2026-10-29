// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { answerIssues, DEFAULT_MATCH_SETTINGS } from '@/lib/match';

import { MatchRequestSchema } from './answers';
import { clientIp, createRateLimiter } from './rate-limit';
import { matchSettingsFrom } from './settings';

describe('createRateLimiter', () => {
  it('allows the limit per window, then refuses until the window ends', () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => now });
    expect(limiter.check('a').allowed).toBe(true);
    expect(limiter.check('a').allowed).toBe(true);
    const refused = limiter.check('a');
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBe(1);
    expect(limiter.check('b').allowed).toBe(true);

    now = 1000;
    expect(limiter.check('a').allowed).toBe(true);
  });

  it('keeps memory bounded', () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => now, maxKeys: 3 });
    for (const key of ['a', 'b', 'c', 'd', 'e']) limiter.check(key);
    // "a" was dropped to make room, so it starts a fresh window.
    expect(limiter.check('a').allowed).toBe(true);
    now = 5000;
    expect(limiter.check('e').allowed).toBe(true);
  });
});

describe('clientIp', () => {
  it('reads the first forwarded address, then x-real-ip, else unknown', () => {
    expect(clientIp(new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }))).toBe(
      '203.0.113.9',
    );
    expect(clientIp(new Headers({ 'x-real-ip': '198.51.100.4' }))).toBe('198.51.100.4');
    expect(clientIp(new Headers())).toBe('unknown');
  });
});

describe('matchSettingsFrom', () => {
  it('reads numbers and numeric strings', () => {
    expect(
      matchSettingsFrom({
        'match.results_count': '4',
        'match.featured_max_slots': 1,
        'match.featured_min_score': '0.25',
        'match.city_penalty': 0.75,
      }),
    ).toEqual({
      results_count: 4,
      featured_max_slots: 1,
      featured_min_score: 0.25,
      city_penalty: 0.75,
    });
  });

  it('falls back key by key on a missing, malformed or out-of-range value', () => {
    expect(matchSettingsFrom({})).toEqual(DEFAULT_MATCH_SETTINGS);
    expect(
      matchSettingsFrom({
        'match.results_count': 2.5,
        'match.featured_max_slots': -1,
        'match.featured_min_score': 1.5,
        'match.city_penalty': null,
      }),
    ).toEqual(DEFAULT_MATCH_SETTINGS);
    expect(matchSettingsFrom({ 'match.results_count': 50 }).results_count).toBe(
      DEFAULT_MATCH_SETTINGS.results_count,
    );
  });
});

describe('answers', () => {
  it('requires the city question for every donor and accepts Outside the county', () => {
    const base = {
      q3: 'place',
      q4: 'whole_community',
      q5: 'trail_reopens',
      q6: 'time',
      q7: 'no_preference',
      q8: 'just_the_work',
      q9: 'updates',
      q10: 'river_cleanup',
      q11: 'losing_open_space',
      q12: 'both',
    };
    expect(answerIssues({ q2: 'outside_county', q1: 'not_sure', ...base })).toEqual([]);
    expect(answerIssues({ q2: 'outside_county', q1: 'my_city', ...base })).toEqual([]);
    expect(answerIssues({ q2: 'unincorporated_ventura_county', q1: 'my_city', ...base })).toEqual(
      [],
    );
    // A city with another q1 answer is a complete set; scoring ignores the city.
    expect(answerIssues({ q2: 'ojai', q1: 'not_sure', ...base })).toEqual([]);
    expect(answerIssues({ q1: 'not_sure', ...base })).toEqual([
      { id: 'q2', message: 'q2 is not answered.' },
    ]);
    expect(answerIssues({ q2: 'malibu', q1: 'my_city', ...base })).toEqual([
      { id: 'q2', message: 'q2 has no option malibu.' },
    ]);
    expect(
      MatchRequestSchema.safeParse({ answers: { q2: 'outside_county', q1: 'not_sure', ...base } })
        .success,
    ).toBe(true);
    const withoutCity = MatchRequestSchema.safeParse({ answers: { q1: 'not_sure', ...base } });
    expect(withoutCity.success).toBe(false);
    expect(withoutCity.error?.issues.map((issue) => issue.path)).toEqual([['answers', 'q2']]);
  });
});
