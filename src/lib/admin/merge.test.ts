import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { FILTER_CHAR_BUDGET } from '@/lib/irs/run-import';

import { mergeOrganizations, MergeRefusedError, mergeSummary } from './merge';
import {
  eqValue,
  fakeSupabase,
  type FakeResponse,
  type RecordedCall,
  type RecordedQuery,
} from './test-helpers';

const SOURCE_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const CLAIMANT = '33333333-3333-4333-8333-333333333333';
const EARLIER_TARGET_ID = '55555555-5555-4555-8555-555555555555';

interface OrgFixture {
  id: string;
  ein: string;
  name: string;
  slug: string;
  irs_status: string;
  admin_hidden: boolean;
  merged_into: string | null;
  claimed_by: string | null;
  verified: boolean;
  verified_at: string | null;
  founding_partner: boolean;
  featured_comped: boolean;
}

const SOURCE: OrgFixture = {
  id: SOURCE_ID,
  ein: '770000001',
  name: 'Food Share (duplicate)',
  slug: 'food-share-duplicate-oxnard',
  irs_status: 'active',
  admin_hidden: false,
  merged_into: null,
  claimed_by: CLAIMANT,
  verified: true,
  verified_at: '2026-10-01T00:00:00Z',
  founding_partner: false,
  featured_comped: false,
};

const TARGET: OrgFixture = {
  id: TARGET_ID,
  ein: '770000002',
  name: 'Food Share',
  slug: 'food-share-oxnard',
  irs_status: 'active',
  admin_hidden: false,
  merged_into: null,
  claimed_by: null,
  verified: false,
  verified_at: null,
  founding_partner: false,
  featured_comped: false,
};

type World = {
  source?: OrgFixture | null;
  target?: Partial<OrgFixture> | null;
  memberships?: Array<{
    id: string;
    org_id: string;
    status?: string;
    stripe_subscription_id?: string | null;
  }>;
  failOn?: (call: RecordedQuery) => boolean;
  /** Answers a call differently from the default world; undefined falls through to it. */
  override?: (call: RecordedQuery) => FakeResponse | undefined;
};

function responder(world: World = {}) {
  const source = world.source === undefined ? SOURCE : world.source;
  const target = world.target === null ? null : { ...TARGET, ...(world.target ?? {}) };
  return (call: RecordedCall): FakeResponse | undefined => {
    if (call.kind === 'rpc') return { data: 2 };
    if (call.kind !== 'query') return undefined;
    if (world.failOn?.(call)) return { error: { message: 'connection reset' } };
    const overridden = world.override?.(call);
    if (overridden) return overridden;
    const { table, action } = call;
    if (table === 'organizations' && action === 'select') {
      if (eqValue(call, 'id') === SOURCE_ID) return { data: source };
      // The organization an earlier merge of the source went into.
      if (eqValue(call, 'id') === EARLIER_TARGET_ID) return { data: { ein: '770000009' } };
      if (eqValue(call, 'ein') !== undefined) {
        return { data: target && eqValue(call, 'ein') === target.ein ? target : null };
      }
    }
    if (table === 'memberships' && action === 'select') {
      return { data: world.memberships ?? [{ id: 'm1', org_id: SOURCE_ID }] };
    }
    if (table === 'sign_ons' && action === 'select') {
      if (eqValue(call, 'org_id') === SOURCE_ID) {
        return {
          data: [
            { id: 's1', position_id: 'p1' },
            { id: 's2', position_id: 'p2' },
          ],
        };
      }
      return { data: [{ position_id: 'p1' }] };
    }
    if (table === 'news_items' && action === 'select') {
      if (eqValue(call, 'org_id') === SOURCE_ID) {
        return {
          data: [
            { id: 'n1', rss_guid: 'g1' },
            { id: 'n2', rss_guid: 'g2' },
          ],
        };
      }
      return { data: [{ rss_guid: 'g1' }] };
    }
    if (action === 'update' && call.returning) {
      const moved: Record<string, unknown[]> = {
        sign_ons: [{ id: 's2' }],
        rss_feeds: [{ id: 'f1' }],
        news_items: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
        org_claims: [{ id: 'c1' }],
        profiles: [{ id: CLAIMANT }],
        // Organizations merged into the source earlier.
        organizations: [{ id: '66666666-6666-4666-8666-666666666666' }],
      };
      return { data: moved[table] ?? [] };
    }
    return { data: null };
  };
}

function queries(calls: RecordedCall[]): RecordedQuery[] {
  return calls.filter((call): call is RecordedQuery => call.kind === 'query');
}

function organizationUpdates(calls: RecordedCall[]): RecordedQuery[] {
  return queries(calls).filter(
    (call) => call.table === 'organizations' && call.action === 'update',
  );
}

describe('mergeOrganizations', () => {
  it('checks first, moves every child table, recomputes Featured and hides the source last', async () => {
    const fake = fakeSupabase(responder());
    const outcome = await mergeOrganizations(fake.client, {
      sourceId: SOURCE_ID,
      targetEin: '77-0000002',
    });

    expect(fake.writes()).toEqual([
      'delete sign_ons',
      'update sign_ons',
      'update rss_feeds',
      'update news_items',
      'update news_items',
      'update org_claims',
      'update memberships',
      'update organizations',
      'update profiles',
      'update organizations',
      'rpc reconcile_featured',
      'update organizations',
    ]);
    // Nothing is recorded in settings any more: the flags on the row are the record.
    expect(fake.sequence().some((call) => call.endsWith(' settings'))).toBe(false);

    // The checks read the source, the target and the memberships before the first write. Each
    // move then reads what it needs just before it writes, so the news_items guid read comes
    // after the sign_ons writes.
    const sequence = fake.sequence();
    expect(sequence.slice(0, 4)).toEqual([
      'select organizations',
      'select organizations',
      'select memberships',
      'select sign_ons',
    ]);
    expect(sequence.indexOf('select news_items')).toBeGreaterThan(
      sequence.indexOf('update sign_ons'),
    );

    const writes = queries(fake.calls).filter((call) => call.action !== 'select');
    // The duplicate sign-on (position p1, already signed by the target) is removed, the rest move.
    expect(writes[0].filters).toEqual([{ method: 'in', args: ['id', ['s1']] }]);
    expect(writes[1].values).toEqual({ org_id: TARGET_ID });
    expect(eqValue(writes[1], 'org_id')).toBe(SOURCE_ID);
    // The RSS story both imported loses its guid and is hidden as an admin hides any story:
    // moderated, with its status left alone.
    expect(writes[3].values).toEqual({ moderated: true, rss_guid: null });
    expect(writes[3].filters).toEqual([{ method: 'in', args: ['id', ['n1']] }]);
    expect(writes[4].values).toEqual({ org_id: TARGET_ID });
    // No one holds an open claim on both, so every claim of the source moves.
    expect(writes[5].filters).toEqual([{ method: 'eq', args: ['org_id', SOURCE_ID] }]);
    // The membership moves because the target has none.
    expect(writes[6].values).toEqual({ org_id: TARGET_ID });
    expect(eqValue(writes[6], 'id')).toBe('m1');
    // The claim moves to the unclaimed target, then the member profile follows.
    expect(writes[7].values).toEqual({
      claimed_by: CLAIMANT,
      verified: true,
      verified_at: SOURCE.verified_at,
    });
    expect(eqValue(writes[7], 'id')).toBe(TARGET_ID);
    // Organizations merged into the source earlier now point at the target.
    expect(writes[9].values).toEqual({ merged_into: TARGET_ID });
    expect(eqValue(writes[9], 'merged_into')).toBe(SOURCE_ID);
    // The source is hidden last, not deleted: an admin hide with the target as merged_into, and no
    // longer claimed or verified, since its claim now lives on the target. Its IRS status and its
    // Donor Match flag are left alone; match_candidates leaves admin-hidden rows out.
    const last = writes[writes.length - 1];
    expect(last.table).toBe('organizations');
    expect(eqValue(last, 'id')).toBe(SOURCE_ID);
    expect(last.values).toEqual({
      admin_hidden: true,
      merged_into: TARGET_ID,
      claimed_by: null,
      verified: false,
      verified_at: null,
    });
    expect(
      queries(fake.calls).some(
        (call) => call.action === 'delete' && call.table === 'organizations',
      ),
    ).toBe(false);
    expect(
      queries(fake.calls).some(
        (call) => call.action === 'update' && 'irs_status' in (call.values as object),
      ),
    ).toBe(false);

    expect(outcome).toMatchObject({
      signOnsMoved: 1,
      signOnDuplicatesRemoved: 1,
      rssFeedsMoved: 1,
      newsItemsMoved: 3,
      newsDuplicatesHidden: 1,
      claimsMoved: 1,
      claimsKept: 0,
      membership: 'moved',
      claimTransferred: true,
      profilesMoved: 1,
      earlierMergesMoved: 1,
    });
    expect(mergeSummary(outcome)).toEqual(
      expect.arrayContaining([
        'Membership moved',
        'Duplicate imported stories hidden: 1',
        'Earlier merges now pointing at the target: 1',
      ]),
    );
  });

  it('keeps the source membership when the target already has a live one, and names the extra subscription', async () => {
    const fake = fakeSupabase(
      responder({
        memberships: [
          { id: 'm1', org_id: SOURCE_ID, status: 'active', stripe_subscription_id: 'sub_dup' },
          { id: 'm2', org_id: TARGET_ID, status: 'past_due', stripe_subscription_id: 'sub_t' },
        ],
      }),
    );
    const outcome = await mergeOrganizations(fake.client, {
      sourceId: SOURCE_ID,
      targetEin: '770000002',
    });
    const read = queries(fake.calls).find((call) => call.table === 'memberships');
    expect(read?.columns).toBe('id, org_id, status, stripe_subscription_id');
    expect(fake.writes()).not.toContain('update memberships');
    expect(fake.writes()).not.toContain('delete memberships');
    expect(outcome.membership).toBe('kept');
    expect(outcome.notes.join(' ')).toMatch(
      /Food Share keeps its own; cancel Food Share \(duplicate\)'s subscription sub_dup in the Stripe Dashboard/,
    );
  });

  it("moves the source's live membership over a canceled one the target holds", async () => {
    // The target lapsed long ago; the duplicate holds the paid membership with Featured.
    const fake = fakeSupabase(
      responder({
        memberships: [
          { id: 'm1', org_id: SOURCE_ID, status: 'active', stripe_subscription_id: 'sub_live' },
          { id: 'm2', org_id: TARGET_ID, status: 'canceled', stripe_subscription_id: 'sub_old' },
        ],
      }),
    );
    const outcome = await mergeOrganizations(fake.client, {
      sourceId: SOURCE_ID,
      targetEin: '770000002',
    });
    const writes = fake.writes();
    expect(writes.indexOf('delete memberships')).toBeGreaterThan(-1);
    expect(writes.indexOf('delete memberships')).toBeLessThan(writes.indexOf('update memberships'));
    // Featured is derived again after the move, then the source is hidden.
    expect(writes.indexOf('update memberships')).toBeLessThan(
      writes.indexOf('rpc reconcile_featured'),
    );
    const removed = queries(fake.calls).find(
      (call) => call.table === 'memberships' && call.action === 'delete',
    );
    expect(removed?.filters).toEqual([
      { method: 'eq', args: ['id', 'm2'] },
      { method: 'eq', args: ['status', 'canceled'] },
    ]);
    const moved = queries(fake.calls).find(
      (call) => call.table === 'memberships' && call.action === 'update',
    );
    expect(moved?.values).toEqual({ org_id: TARGET_ID });
    expect(eqValue(moved as RecordedQuery, 'id')).toBe('m1');
    expect(outcome).toMatchObject({ membership: 'moved', membershipReplaced: true });
    expect(outcome.notes.join(' ')).not.toMatch(/Stripe/);
    expect(mergeSummary(outcome)).toContain(
      "Membership moved, replacing the target's canceled one",
    );
  });

  it('leaves a canceled source membership with the source and asks nothing of the admin', async () => {
    const fake = fakeSupabase(
      responder({
        memberships: [
          { id: 'm1', org_id: SOURCE_ID, status: 'canceled', stripe_subscription_id: 'sub_old' },
          { id: 'm2', org_id: TARGET_ID, status: 'active', stripe_subscription_id: 'sub_t' },
        ],
      }),
    );
    const outcome = await mergeOrganizations(fake.client, {
      sourceId: SOURCE_ID,
      targetEin: '770000002',
    });
    expect(fake.writes().filter((write) => write.endsWith(' memberships'))).toEqual([]);
    expect(outcome.membership).toBe('kept');
    expect(outcome.notes.join(' ')).not.toMatch(/membership/);
  });

  it("keeps the target's own RSS feed and leaves the source's with the source", async () => {
    const fake = fakeSupabase(
      responder({
        override: (call) => {
          if (call.table !== 'rss_feeds' || call.action !== 'select') return undefined;
          return eqValue(call, 'org_id') === TARGET_ID
            ? { data: [{ id: 'f-target' }] }
            : { data: [{ id: 'f1', url: 'https://foodshare.example.org/feed' }] };
        },
      }),
    );
    const outcome = await mergeOrganizations(fake.client, {
      sourceId: SOURCE_ID,
      targetEin: '770000002',
    });
    expect(fake.writes()).not.toContain('update rss_feeds');
    expect(outcome).toMatchObject({ rssFeedsMoved: 0, rssFeedsKept: 1 });
    expect(outcome.notes.join(' ')).toContain(
      "Food Share already has an RSS feed, so Food Share (duplicate)'s (https://foodshare.example.org/feed) stayed with it",
    );
    expect(mergeSummary(outcome)).toContain('RSS feeds left with the merged organization: 1');
    // Everything else still moves and the source is still hidden last.
    expect(organizationUpdates(fake.calls).at(-1)?.values).toMatchObject({
      admin_hidden: true,
      merged_into: TARGET_ID,
    });
  });

  it('moves no claim and no profiles when the source is unclaimed', async () => {
    const fake = fakeSupabase(responder({ source: { ...SOURCE, claimed_by: null } }));
    await mergeOrganizations(fake.client, { sourceId: SOURCE_ID, targetEin: '770000002' });
    const writes = fake.writes();
    expect(writes).not.toContain('update profiles');
    // The earlier merges and the hide, but no claim transfer.
    expect(writes.filter((write) => write === 'update organizations')).toHaveLength(2);
    expect(organizationUpdates(fake.calls).at(-1)?.values).toEqual({
      admin_hidden: true,
      merged_into: TARGET_ID,
    });
  });

  it('merges a duplicate an admin already hid', async () => {
    const fake = fakeSupabase(responder({ source: { ...SOURCE, admin_hidden: true } }));
    await mergeOrganizations(fake.client, { sourceId: SOURCE_ID, targetEin: '770000002' });
    expect(organizationUpdates(fake.calls).at(-1)?.values).toMatchObject({
      admin_hidden: true,
      merged_into: TARGET_ID,
    });
  });

  it('leaves an open claim with the source when the same person holds one on the target', async () => {
    // The same claimant on both, which the checks allow, with an approved claim on each. Moving
    // the source's claim would give one person two open claims on the target, which
    // org_claims_open_per_person_key refuses, and the merge could never finish.
    const fake = fakeSupabase(
      responder({
        target: { claimed_by: CLAIMANT, verified: true, verified_at: '2026-09-01T00:00:00Z' },
        override: (call) => {
          if (call.table !== 'org_claims' || call.action !== 'select') return undefined;
          return eqValue(call, 'org_id') === SOURCE_ID
            ? { data: [{ id: 'c-open', user_id: CLAIMANT, status: 'approved' }] }
            : { data: [{ user_id: CLAIMANT }] };
        },
      }),
    );
    const outcome = await mergeOrganizations(fake.client, {
      sourceId: SOURCE_ID,
      targetEin: '770000002',
    });

    const claimReads = queries(fake.calls).filter(
      (call) => call.table === 'org_claims' && call.action === 'select',
    );
    expect(claimReads.map((call) => eqValue(call, 'org_id'))).toEqual([SOURCE_ID, TARGET_ID]);
    for (const read of claimReads) {
      expect(read.filters).toContainEqual({
        method: 'in',
        args: ['status', ['pending', 'approved']],
      });
    }
    const move = queries(fake.calls).find(
      (call) => call.table === 'org_claims' && call.action === 'update',
    );
    expect(move?.filters).toEqual([
      { method: 'eq', args: ['org_id', SOURCE_ID] },
      { method: 'not', args: ['id', 'in', '(c-open)'] },
    ]);
    // Nothing is deleted and no claim changes status.
    expect(fake.writes()).not.toContain('delete org_claims');
    expect(move?.values).toEqual({ org_id: TARGET_ID });
    // The merge finishes: the source is hidden and marked merged last.
    expect(organizationUpdates(fake.calls).at(-1)?.values).toMatchObject({
      admin_hidden: true,
      merged_into: TARGET_ID,
    });
    expect(outcome).toMatchObject({ claimsKept: 1, claimTransferred: false });
    expect(mergeSummary(outcome)).toContain(
      'One open claim stayed with Food Share (duplicate), because the same person already has an open claim on Food Share.',
    );
  });

  it('moves the other claims and says to settle a pending one that stayed with the source', async () => {
    const OTHER = '44444444-4444-4444-8444-444444444444';
    const THIRD = '77777777-7777-4777-8777-777777777777';
    // A pending document claim by one person on each duplicate, and another person's claim on
    // the source alone, which moves.
    const fake = fakeSupabase(
      responder({
        source: { ...SOURCE, claimed_by: null, verified: false, verified_at: null },
        override: (call) => {
          if (call.table !== 'org_claims' || call.action !== 'select') return undefined;
          return eqValue(call, 'org_id') === SOURCE_ID
            ? {
                data: [
                  { id: 'c-doc', user_id: OTHER, status: 'pending' },
                  { id: 'c-third', user_id: THIRD, status: 'pending' },
                ],
              }
            : { data: [{ user_id: OTHER }] };
        },
      }),
    );
    const outcome = await mergeOrganizations(fake.client, {
      sourceId: SOURCE_ID,
      targetEin: '770000002',
    });
    const move = queries(fake.calls).find(
      (call) => call.table === 'org_claims' && call.action === 'update',
    );
    expect(move?.filters).toContainEqual({ method: 'not', args: ['id', 'in', '(c-doc)'] });
    expect(outcome.claimsKept).toBe(1);
    expect(outcome.notes).toContain(
      'One open claim stayed with Food Share (duplicate), because the same person already has an open claim on Food Share. Settle the pending one on Food Share (duplicate) in the claims queue.',
    );
  });

  it('reads every imported story a page at a time and keeps each in filter under the URL limit', async () => {
    // 1,200 stories with URL guids: two pages to read, and far past the gateway's 16 KB URL
    // limit as one in filter.
    const stories = Array.from({ length: 1200 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      rss_guid: `https://foodshare.example.org/news/2026/10/the-food-drive-is-this-weekend-story-${index}`,
    }));
    const inValues = (call: RecordedQuery): string[] =>
      (call.filters.find((filter) => filter.method === 'in')?.args[1] ?? []) as string[];
    const fake = fakeSupabase(
      responder({
        override: (call) => {
          if (call.table !== 'news_items' || call.action !== 'select') return undefined;
          if (eqValue(call, 'org_id') === SOURCE_ID) {
            const range = call.modifiers.find((modifier) => modifier.method === 'range');
            const [from, to] = (range?.args ?? [0, stories.length - 1]) as [number, number];
            return { data: stories.slice(from, to + 1) };
          }
          // The target imported every one of them too.
          return { data: inValues(call).map((rss_guid) => ({ rss_guid })) };
        },
      }),
    );
    const outcome = await mergeOrganizations(fake.client, {
      sourceId: SOURCE_ID,
      targetEin: '770000002',
    });

    const newsCalls = queries(fake.calls).filter((call) => call.table === 'news_items');
    const sourceReads = newsCalls.filter(
      (call) => call.action === 'select' && eqValue(call, 'org_id') === SOURCE_ID,
    );
    expect(
      sourceReads.map((call) => call.modifiers.find((m) => m.method === 'range')?.args),
    ).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    const targetReads = newsCalls.filter(
      (call) => call.action === 'select' && eqValue(call, 'org_id') === TARGET_ID,
    );
    const hides = newsCalls.filter(
      (call) =>
        call.action === 'update' && (call.values as { moderated?: boolean }).moderated === true,
    );
    expect(targetReads.length).toBeGreaterThan(1);
    expect(hides.length).toBeGreaterThan(1);
    for (const call of [...targetReads, ...hides]) {
      expect(encodeURIComponent(inValues(call).join(',')).length).toBeLessThanOrEqual(
        FILTER_CHAR_BUDGET,
      );
    }
    expect(targetReads.flatMap(inValues)).toEqual(stories.map((story) => story.rss_guid));
    expect(hides.flatMap(inValues)).toEqual(stories.map((story) => story.id));
    expect(outcome.newsDuplicatesHidden).toBe(1200);
    // The source is still hidden last, after every chunk.
    expect(fake.writes().at(-1)).toBe('update organizations');
  });

  it.each([
    ['a short EIN', { targetEin: '77000' }, /nine digits/],
    ['an unknown EIN', { targetEin: '990000000' }, /No organization has the EIN 990000000/],
  ])('refuses %s and writes nothing', async (_label, input, message) => {
    const fake = fakeSupabase(responder());
    await expect(
      mergeOrganizations(fake.client, { sourceId: SOURCE_ID, ...input }),
    ).rejects.toThrow(message);
    expect(fake.writes()).toEqual([]);
  });

  it('refuses to merge an organization into itself', async () => {
    const fake = fakeSupabase(responder({ target: { id: SOURCE_ID } }));
    await expect(
      mergeOrganizations(fake.client, { sourceId: SOURCE_ID, targetEin: '770000002' }),
    ).rejects.toBeInstanceOf(MergeRefusedError);
    expect(fake.writes()).toEqual([]);
  });

  it.each([
    [
      'the IRS lists as revoked',
      { irs_status: 'revoked' },
      'Food Share is hidden (IRS status revoked). Merge into an active organization.',
    ],
    [
      'an admin hid',
      { admin_hidden: true },
      'Food Share is hidden by an admin. Unhide it first, or merge into a visible organization.',
    ],
    [
      'was itself merged away',
      { admin_hidden: true, merged_into: EARLIER_TARGET_ID },
      'Food Share was itself merged into another organization. Merge into that one instead.',
    ],
  ])('refuses a target %s and writes nothing', async (_label, target, message) => {
    const fake = fakeSupabase(responder({ target }));
    await expect(
      mergeOrganizations(fake.client, { sourceId: SOURCE_ID, targetEin: '770000002' }),
    ).rejects.toThrow(message);
    expect(fake.writes()).toEqual([]);
  });

  it('refuses when both are claimed by different people', async () => {
    const fake = fakeSupabase(
      responder({ target: { claimed_by: '44444444-4444-4444-8444-444444444444' } }),
    );
    await expect(
      mergeOrganizations(fake.client, { sourceId: SOURCE_ID, targetEin: '770000002' }),
    ).rejects.toThrow(/claimed by different people/);
    expect(fake.writes()).toEqual([]);
  });

  it('refuses a source that was already merged, naming where it went', async () => {
    const fake = fakeSupabase(
      responder({ source: { ...SOURCE, admin_hidden: true, merged_into: EARLIER_TARGET_ID } }),
    );
    await expect(
      mergeOrganizations(fake.client, { sourceId: SOURCE_ID, targetEin: '770000002' }),
    ).rejects.toThrow('Food Share (duplicate) was already merged into 77-0000009.');
    expect(fake.writes()).toEqual([]);
  });

  it('stops at a failed write and never hides the source, so the merge can run again', async () => {
    const fake = fakeSupabase(
      responder({ failOn: (call) => call.table === 'org_claims' && call.action === 'update' }),
    );
    await expect(
      mergeOrganizations(fake.client, { sourceId: SOURCE_ID, targetEin: '770000002' }),
    ).rejects.toThrow('Merge stopped while moving claims: connection reset');
    const writes = fake.writes();
    expect(writes[writes.length - 1]).toBe('update org_claims');
    expect(writes).not.toContain('rpc reconcile_featured');
    expect(
      organizationUpdates(fake.calls).some(
        (call) => (call.values as Record<string, unknown>).merged_into !== undefined,
      ),
    ).toBe(false);
  });
});
