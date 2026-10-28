import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getSupabaseEnv, isSupabaseConfigured } from './env';

const ORIGINAL_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ORIGINAL_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

function setEnv(url: string | undefined, key: string | undefined) {
  if (url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = url;
  if (key === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = key;
}

describe('isSupabaseConfigured', () => {
  beforeEach(() => setEnv(undefined, undefined));
  afterEach(() => setEnv(ORIGINAL_URL, ORIGINAL_KEY));

  it('is false with nothing set', () => {
    expect(isSupabaseConfigured()).toBe(false);
  });

  it('is false with only one value set', () => {
    setEnv('https://example.supabase.co', undefined);
    expect(isSupabaseConfigured()).toBe(false);
    setEnv(undefined, 'anon');
    expect(isSupabaseConfigured()).toBe(false);
  });

  it('is false when a value is an empty string', () => {
    setEnv('https://example.supabase.co', '');
    expect(isSupabaseConfigured()).toBe(false);
  });

  it('is true with both values set', () => {
    setEnv('https://example.supabase.co', 'anon');
    expect(isSupabaseConfigured()).toBe(true);
  });
});

describe('getSupabaseEnv', () => {
  beforeEach(() => setEnv(undefined, undefined));
  afterEach(() => setEnv(ORIGINAL_URL, ORIGINAL_KEY));

  it('returns the url and anon key', () => {
    setEnv('https://example.supabase.co', 'anon');
    expect(getSupabaseEnv()).toEqual({ url: 'https://example.supabase.co', anonKey: 'anon' });
  });

  it('names the missing variable in the error', () => {
    setEnv('https://example.supabase.co', undefined);
    expect(() => getSupabaseEnv()).toThrow(/NEXT_PUBLIC_SUPABASE_ANON_KEY/);
    expect(() => getSupabaseEnv()).not.toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });

  it('names both variables when neither is set', () => {
    expect(() => getSupabaseEnv()).toThrow(
      /NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY/,
    );
  });
});
