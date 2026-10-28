import { beforeEach, describe, expect, it, vi } from 'vitest';

const processSource = vi.hoisted(() => ({ invalidateMatchCandidates: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => null) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn(() => null) }));
vi.mock('@/lib/data', () => ({ data: processSource }));

import { FixtureDataSource } from '@/lib/data/fixtures';
import { SupabaseDataSource } from '@/lib/data/supabase';

import { forgetMatchCandidates } from './match-cache';

beforeEach(() => {
  processSource.invalidateMatchCandidates.mockReset();
});

describe('forgetMatchCandidates', () => {
  it("forgets the process data source's cached candidates by default", () => {
    expect(forgetMatchCandidates()).toBe(true);
    expect(processSource.invalidateMatchCandidates).toHaveBeenCalledTimes(1);
  });

  it('calls invalidateMatchCandidates on the Supabase backend', () => {
    const source = new SupabaseDataSource();
    const invalidate = vi.spyOn(source, 'invalidateMatchCandidates');
    expect(forgetMatchCandidates(source)).toBe(true);
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it('does nothing for the preview backend, which keeps no candidates', () => {
    expect(forgetMatchCandidates(new FixtureDataSource())).toBe(false);
    expect(forgetMatchCandidates(null)).toBe(false);
    expect(forgetMatchCandidates({ invalidateMatchCandidates: 'not a function' })).toBe(false);
  });

  it('never throws once the settings are saved', () => {
    const broken = {
      invalidateMatchCandidates: () => {
        throw new Error('gone');
      },
    };
    expect(forgetMatchCandidates(broken)).toBe(false);
  });
});
