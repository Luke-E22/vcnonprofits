import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { hideKey } from './hides';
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

interface OrgFixture {
  id: string;
  ein: string;
  name: string;
  slug: string;
  irs_status: string;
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
  claimed_by: null,
  verified: false,
  verified_at: null,
  founding_partner: false,
  featured_comped: false,
};

type World = {
  source?: OrgFixture | null;
  target?: Partial<OrgFixture> | null;
  memberships?: Array<{ id: string; org_id: string }>;
  /** The settings row of an earlier merge or hide of the source. */
  hide?: { key: string; value: unknown } | null;
  failOn?: (call: RecordedQuery) => boolean;
};

function responder(world: World = {}) {
  const source = world.source === undefined ? SOURCE : world.source;
  const target = world.target === null ? null : { ...TARGET, ...(world.target ?? {}) };
  return (call: RecordedCall): FakeResponse | undefined => {
    if (call.kind === 'rpc') return { data: 2 };
    if (call.kind !== 'query') return undefined;
    if (world.failOn?.(call)) return { error: { message: 'connection reset' } };
    const { table, action } = call;
    if (table === 'organizations' && action === 'select') {
      if (eqValue(call, 'id') === SOURCE_ID) return { data: source };
      if (eqValue(call, 'ein') !== undefined) {
        return { data: target && eqValue(call, 'ein') === target.ein ? target : null };
      }
    }
    if (table === 'settings' && action === 'select') return { data: world.hide ?? null };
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
      };
      return { data: moved[table] ?? [] };
    }
    return { data: null };
  };
}

function queries(calls: RecordedCall[]): RecordedQuery[] {
  return calls.filter((call): call is RecordedQuery => call.kind === 'query');
}

describe('mergeOrganizations', () => {
  it('checks first, moves every child table, recomputes Featured, records the merge and hides the source last', async () => {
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
      'rpc reconcile_featured',
      'upsert settings',
      'update organizations',
    ]);

    // The checks read the source, the target, any earlier merge and the memberships before the
    // first write. Each move then reads what it needs just before it writes, so the news_items
    // guid read comes after the sign_ons writes.
    const sequence = fake.sequence();
    expect(sequence.slice(0, 5)).toEqual([
      'select organizations',
      'select organizations',
      'select settings',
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
    // The RSS story both imported is hidden and loses its guid before the move.
    expect(writes[3].values).toEqual({ status: 'hidden', rss_guid: null });
    expect(writes[3].filters).toEqual([{ method: 'in', args: ['id', ['n1']] }]);
    expect(writes[4].values).toEqual({ org_id: TARGET_ID });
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
    // The merge is recorded as an admin hide, never in the public mission.
    const record = writes[writes.length - 2];
    expect(record.table).toBe('settings');
    expect(record.values).toMatchObject({
      key: hideKey(SOURCE_ID),
      value: {
        ein: '770000001',
        reason: 'merged',
        irs_status: 'unknown',
        target_ein: '770000002',
      },
    });
    // The source is hidden last, not deleted: out of the Directory and Donor Match, and no longer
    // claimed or verified, since its claim now lives on the target.
    const last = writes[writes.length - 1];
    expect(last.table).toBe('organizations');
    expect(eqValue(last, 'id')).toBe(SOURCE_ID);
    expect(last.values).toEqual({
      irs_status: 'unknown',
      donor_match_eligible: false,
      claimed_by: null,
      verified: false,
      verified_at: null,
    });
    expect(
      queries(fake.calls).some(
        (call) => call.action === 'delete' && call.table === 'organizations',
      ),
    ).toBe(false);

    expect(outcome).toMatchObject({
      signOnsMoved: 1,
      signOnDuplicatesRemoved: 1,
      rssFeedsMoved: 1,
      newsItemsMoved: 3,
      newsDuplicatesHidden: 1,
      claimsMoved: 1,
      membership: 'moved',
      claimTransferred: true,
      profilesMoved: 1,
    });
    expect(mergeSummary(outcome)).toContain('Membership moved');
  });

  it('keeps the source membership when the target already has one, and says so', async () => {
    const fake = fakeSupabase(
      responder({
        memberships: [
          { id: 'm1', org_id: SOURCE_ID },
          { id: 'm2', org_id: TARGET_ID },
        ],
      }),
    );
    const outcome = await mergeOrganizations(fake.client, {
      sourceId: SOURCE_ID,
      targetEin: '770000002',
    });
    expect(fake.writes()).not.toContain('update memberships');
    expect(outcome.membership).toBe('kept');
    expect(outcome.notes.join(' ')).toMatch(/cancel the duplicate subscription in Stripe/);
  });

  it('moves no claim and no profiles when the source is unclaimed', async () => {
    const fake = fakeSupabase(responder({ source: { ...SOURCE, claimed_by: null } }));
    await mergeOrganizations(fake.client, { sourceId: SOURCE_ID, targetEin: '770000002' });
    const writes = fake.writes();
    expect(writes).not.toContain('update profiles');
    expect(writes.filter((write) => write === 'update organizations')).toHaveLength(1);
    const last = queries(fake.calls)
      .filter((call) => call.action === 'update')
      .at(-1);
    expect(last?.values).toEqual({ irs_status: 'unknown', donor_match_eligible: false });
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

  it('refuses a hidden target', async () => {
    const fake = fakeSupabase(responder({ target: { irs_status: 'revoked' } }));
    await expect(
      mergeOrganizations(fake.client, { sourceId: SOURCE_ID, targetEin: '770000002' }),
    ).rejects.toThrow(/hidden/);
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

  const EARLIER_MERGE = {
    key: hideKey(SOURCE_ID),
    value: {
      ein: '770000001',
      name: 'Food Share (duplicate)',
      reason: 'merged',
      irs_status: 'unknown',
      target_ein: '770000009',
      at: '2026-10-01T00:00:00Z',
    },
  };

  it('refuses a source that was already merged and is still hidden', async () => {
    const fake = fakeSupabase(
      responder({ source: { ...SOURCE, irs_status: 'unknown' }, hide: EARLIER_MERGE }),
    );
    await expect(
      mergeOrganizations(fake.client, { sourceId: SOURCE_ID, targetEin: '770000002' }),
    ).rejects.toThrow('Food Share (duplicate) was already merged into 77-0000009.');
    expect(fake.writes()).toEqual([]);
  });

  it('merges again a source the IRS refresh showed again, and hides it once more', async () => {
    const fake = fakeSupabase(responder({ hide: EARLIER_MERGE }));
    await mergeOrganizations(fake.client, { sourceId: SOURCE_ID, targetEin: '770000002' });
    const writes = fake.writes();
    expect(writes.slice(-2)).toEqual(['upsert settings', 'update organizations']);
  });

  it('stops at a failed write and never hides the source', async () => {
    const fake = fakeSupabase(
      responder({ failOn: (call) => call.table === 'org_claims' && call.action === 'update' }),
    );
    await expect(
      mergeOrganizations(fake.client, { sourceId: SOURCE_ID, targetEin: '770000002' }),
    ).rejects.toThrow('Merge stopped while moving claims: connection reset');
    const writes = fake.writes();
    expect(writes[writes.length - 1]).toBe('update org_claims');
    expect(writes).not.toContain('rpc reconcile_featured');
    expect(writes).not.toContain('upsert settings');
    const marked = queries(fake.calls).some(
      (call) =>
        call.table === 'organizations' &&
        call.action === 'update' &&
        (call.values as Record<string, unknown>).irs_status === 'unknown',
    );
    expect(marked).toBe(false);
  });
});
