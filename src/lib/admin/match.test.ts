import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { READ_ALL_PAGE_SIZE } from '@/lib/data/supabase';

import { featuredEligible } from './distribution';
import { readCandidates } from './match';
import { fakeSupabase, type RecordedCall, type RecordedRpc } from './test-helpers';

/** A candidate row as match_candidates returns it, with a uuid that sorts by its number. */
function candidate(index: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    slug: `organization-${index}`,
    name: `Organization ${index}`,
    city_normalized: 'Ventura',
    cities_served: [],
    countywide: false,
    featured: false,
    founding_partner: false,
    donor_match_eligible: true,
    irs_status: 'active',
    match_vector: { 'cause.education': 1 },
    featured_active: false,
    ...overrides,
  };
}

describe('readCandidates', () => {
  it('reads every candidate past the 1000 row cut, with the verified tie-break, as /api/match does', async () => {
    // 3,291 candidates, as the October 2026 file gives: one response of 1000 would leave most
    // of them, and the Featured member near the end, out of the preview and the distribution.
    const rows = Array.from({ length: 3291 }, (_, index) =>
      candidate(index, index === 3200 ? { featured: true, featured_active: true } : {}),
    );
    const verified = rows[3100].id;
    const fake = fakeSupabase((call: RecordedCall) => {
      if (call.kind === 'rpc' && call.fn === 'match_candidates') return { data: rows };
      if (call.kind === 'query' && call.table === 'organizations') {
        return { data: [{ id: verified }] };
      }
      return undefined;
    });

    const candidates = await readCandidates(fake.client);
    expect(candidates).toHaveLength(3291);
    expect(new Set(candidates.map((row) => row.id)).size).toBe(3291);
    expect(candidates.find((row) => row.id === verified)?.verified).toBe(true);
    expect(candidates.filter((row) => row.verified)).toHaveLength(1);
    expect(featuredEligible(candidates).map((row) => row.id)).toEqual([rows[3200].id]);

    const pages = fake.calls.filter(
      (call): call is RecordedRpc => call.kind === 'rpc' && call.fn === 'match_candidates',
    );
    expect(pages).toHaveLength(4);
    for (const page of pages) {
      expect(page.modifiers).toEqual([
        { method: 'order', args: ['id', { ascending: true }] },
        { method: 'limit', args: [READ_ALL_PAGE_SIZE] },
      ]);
    }
    expect(pages.map((page) => page.filters?.[0]?.args[1])).toEqual([
      undefined,
      rows[999].id,
      rows[1999].id,
      rows[2999].id,
    ]);
    // The verified ids come through the same service role client, filtered to public rows.
    const verifiedRead = fake.calls.find(
      (call) => call.kind === 'query' && call.table === 'organizations',
    );
    expect(verifiedRead).toMatchObject({
      filters: expect.arrayContaining([
        { method: 'eq', args: ['verified', true] },
        { method: 'eq', args: ['irs_status', 'active'] },
        { method: 'eq', args: ['admin_hidden', false] },
      ]),
    });
  });

  it('says which read failed', async () => {
    const fake = fakeSupabase((call) =>
      call.kind === 'rpc' ? { error: { message: 'permission denied' } } : undefined,
    );
    await expect(readCandidates(fake.client)).rejects.toThrow(
      'Could not read the Donor Match candidates: match_candidates: permission denied',
    );
  });
});
