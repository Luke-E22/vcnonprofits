import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  hideKey,
  hideReasonText,
  listUndoneHides,
  parseHide,
  reapplyHides,
  recordHide,
  type AdminHide,
} from './hides';
import { fakeSupabase, type RecordedCall, type RecordedQuery } from './test-helpers';

const MERGED_ID = '11111111-1111-4111-8111-111111111111';
const HIDDEN_ID = '22222222-2222-4222-8222-222222222222';
const STILL_HIDDEN_ID = '33333333-3333-4333-8333-333333333333';

function row(orgId: string, value: Record<string, unknown>) {
  return {
    key: hideKey(orgId),
    value: {
      ein: '770000001',
      name: 'Food Share',
      reason: 'hidden',
      irs_status: 'unknown',
      target_ein: null,
      at: '2026-10-01T16:00:00Z',
      ...value,
    },
  };
}

const ROWS = [
  row(MERGED_ID, { reason: 'merged', target_ein: '770000002' }),
  row(HIDDEN_ID, { irs_status: 'revoked', ein: '770000003', name: 'Harbor Friends' }),
  row(STILL_HIDDEN_ID, { ein: '770000004', name: 'Ojai Arts' }),
  // Not a hide: a settings row of another kind, or one written by hand that does not parse.
  { key: 'admin.hidden.', value: {} },
  { key: hideKey('broken'), value: { reason: 'gone' } },
];

describe('parseHide', () => {
  it('reads a settings row back as a hide', () => {
    expect(parseHide(ROWS[0].key, ROWS[0].value)).toEqual({
      orgId: MERGED_ID,
      ein: '770000001',
      name: 'Food Share',
      reason: 'merged',
      irsStatus: 'unknown',
      targetEin: '770000002',
      at: '2026-10-01T16:00:00Z',
    });
  });

  it('ignores other keys and values that are not a hide', () => {
    expect(parseHide('match.results_count', 3)).toBeNull();
    expect(parseHide(ROWS[3].key, ROWS[3].value)).toBeNull();
    expect(parseHide(ROWS[4].key, ROWS[4].value)).toBeNull();
  });
});

describe('hideReasonText', () => {
  it('names the merge target with its dash, or says an admin hid it', () => {
    expect(hideReasonText({ reason: 'merged', targetEin: '770000002' })).toBe(
      'Merged into 77-0000002',
    );
    expect(hideReasonText({ reason: 'hidden', targetEin: null })).toBe('Hidden by an admin');
  });
});

describe('recordHide', () => {
  it('upserts one admin-only settings row per organization', async () => {
    const fake = fakeSupabase();
    const hide = parseHide(ROWS[0].key, ROWS[0].value) as AdminHide;
    await recordHide(fake.client, hide);
    const upsert = fake.calls[0] as RecordedQuery;
    expect(upsert).toMatchObject({
      table: 'settings',
      action: 'upsert',
      values: { key: `admin.hidden.${MERGED_ID}`, value: ROWS[0].value },
      options: { onConflict: 'key' },
    });
  });
});

describe('listUndoneHides and reapplyHides', () => {
  function world() {
    return fakeSupabase((call: RecordedCall) => {
      if (call.kind !== 'query') return undefined;
      if (call.table === 'settings') return { data: ROWS };
      if (call.table === 'organizations' && call.action === 'select') {
        return {
          data: [
            { id: MERGED_ID, irs_status: 'active' },
            { id: HIDDEN_ID, irs_status: 'active' },
            { id: STILL_HIDDEN_ID, irs_status: 'unknown' },
          ],
        };
      }
      if (call.table === 'organizations' && call.action === 'update') {
        const ids = call.filters.find((filter) => filter.method === 'in')?.args[1] as string[];
        return { data: ids.map((id) => ({ id })) };
      }
      return undefined;
    });
  }

  it('lists only the hides whose organization the refresh made active again', async () => {
    const fake = world();
    const undone = await listUndoneHides(fake.client);
    expect(undone.map((hide) => hide.orgId)).toEqual([MERGED_ID, HIDDEN_ID]);
    const read = fake.calls[0] as RecordedQuery;
    expect(read.filters).toEqual([{ method: 'like', args: ['key', 'admin.hidden.%'] }]);
  });

  it('puts each back with the status the admin chose, only where it is still active', async () => {
    const fake = world();
    const hidden = await reapplyHides(fake.client, await listUndoneHides(fake.client));
    expect(hidden).toBe(2);
    const updates = (fake.calls as RecordedQuery[]).filter((call) => call.action === 'update');
    expect(updates.map((call) => [call.values, call.filters])).toEqual([
      [
        { irs_status: 'unknown' },
        [
          { method: 'in', args: ['id', [MERGED_ID]] },
          { method: 'eq', args: ['irs_status', 'active'] },
        ],
      ],
      [
        { irs_status: 'revoked' },
        [
          { method: 'in', args: ['id', [HIDDEN_ID]] },
          { method: 'eq', args: ['irs_status', 'active'] },
        ],
      ],
    ]);
  });

  it('writes nothing when there is nothing to put back', async () => {
    const fake = fakeSupabase(() => ({ data: [] }));
    expect(await reapplyHides(fake.client, await listUndoneHides(fake.client))).toBe(0);
    expect(fake.writes()).toEqual([]);
  });
});
