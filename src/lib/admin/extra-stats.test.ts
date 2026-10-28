import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  EM_DASH_MESSAGE,
  EXTRA_STAT_LIMITS,
  EXTRA_STAT_NOT_FOUND,
  EXTRA_STATS_CHANGED,
  EXTRA_STATS_FULL_MESSAGE,
  extraStatCountSchema,
  extraStatMoveSchema,
  extraStatsMoved,
  extraStatsReplaced,
  extraStatsVersion,
  extraStatsWithout,
  extraStatTargetSchema,
  LABEL_RESERVED_MESSAGE,
  LABEL_TAKEN_MESSAGE,
  lastSourceYear,
  MAX_EXTRA_STATS,
  parseExtraStat,
  sourceYears,
} from './extra-stats';
import { extraStatsRow, readExtraStats, storedExtraStats } from './extra-stats-store';
import { fakeSupabase, type RecordedQuery } from './test-helpers';

const NOW = new Date('2026-10-28T12:00:00Z');
const DASH = String.fromCharCode(0x2014);

const VALID = {
  label: 'Example number',
  value: '1,948',
  source: 'Source: Example dataset, October 2026.',
};

function parse(input: Partial<typeof VALID>, otherLabels: string[] = []) {
  return parseExtraStat({ ...VALID, ...input }, { now: NOW, otherLabels });
}

/** The first message on a field, or undefined when the field passed. */
function errorOn(input: Partial<typeof VALID>, field: keyof typeof VALID, others: string[] = []) {
  const result = parse(input, others);
  if (result.success) return undefined;
  return result.error.issues.find((issue) => issue.path[0] === field)?.message;
}

/** A source of exactly `length` characters that names October 2026. */
function sourceOfLength(length: number): string {
  const tail = ', October 2026.';
  const head = 'Source: ';
  return head + 'x'.repeat(length - head.length - tail.length) + tail;
}

const A = { label: 'First', value: '1', source: 'Source: A, October 2026.' };
const B = { label: 'Second', value: '2', source: 'Source: B, October 2026.' };
const C = { label: 'Third', value: '3', source: 'Source: C, October 2026.' };

describe('the extra Stat schema', () => {
  it('accepts a label, a number and a dated source, trimmed', () => {
    const result = parse({
      label: '  Example number ',
      value: ' $2.1B ',
      source: ' Source: Example dataset, October 2026. ',
    });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      label: 'Example number',
      value: '$2.1B',
      source: 'Source: Example dataset, October 2026.',
    });
  });

  it.each([
    ['label', 'Enter a label.'],
    ['value', 'Enter the number as it should read.'],
    ['source', 'Enter the source. A number without a source does not ship.'],
  ] as const)('requires the %s, and spaces alone do not count', (field, message) => {
    expect(errorOn({ [field]: '' }, field)).toBe(message);
    expect(errorOn({ [field]: '   ' }, field)).toBe(message);
  });

  it('keeps the label to 60 characters', () => {
    expect(EXTRA_STAT_LIMITS.label).toBe(60);
    expect(errorOn({ label: 'L'.repeat(60) }, 'label')).toBeUndefined();
    // Trimmed first, so spaces around a 60 character label do not count against it.
    expect(errorOn({ label: ` ${'L'.repeat(60)} ` }, 'label')).toBeUndefined();
    expect(errorOn({ label: 'L'.repeat(61) }, 'label')).toBe(
      'Keep the label to 60 characters or fewer.',
    );
  });

  it('keeps the number to 24 characters', () => {
    expect(EXTRA_STAT_LIMITS.value).toBe(24);
    expect(errorOn({ value: '9'.repeat(24) }, 'value')).toBeUndefined();
    expect(errorOn({ value: '9'.repeat(25) }, 'value')).toBe(
      'Keep the number to 24 characters or fewer.',
    );
  });

  it('keeps the source to 160 characters', () => {
    expect(EXTRA_STAT_LIMITS.source).toBe(160);
    expect(sourceOfLength(160)).toHaveLength(160);
    expect(errorOn({ source: sourceOfLength(160) }, 'source')).toBeUndefined();
    expect(errorOn({ source: sourceOfLength(161) }, 'source')).toBe(
      'Keep the source to 160 characters or fewer.',
    );
  });

  it('requires the source to name a year from 1990 to next year', () => {
    const noYear = 'Name the date of the data: the source needs a year from 1990 to 2027.';
    expect(lastSourceYear(NOW)).toBe(2027);
    expect(errorOn({ source: 'Source: Example dataset.' }, 'source')).toBe(noYear);
    expect(errorOn({ source: 'Source: Example dataset, October 1989.' }, 'source')).toBe(noYear);
    expect(errorOn({ source: 'Source: Example dataset, October 1990.' }, 'source')).toBeUndefined();
    expect(
      errorOn({ source: 'Source: Example dataset, fiscal year 2027.' }, 'source'),
    ).toBeUndefined();
    expect(errorOn({ source: 'Source: Example dataset, January 2028.' }, 'source')).toBe(noYear);
    // A longer number or a formatted count is not a year.
    expect(errorOn({ source: 'Source: Example dataset, table 12026.' }, 'source')).toBe(noYear);
    expect(errorOn({ source: 'Source: Example dataset, 2,026 rows.' }, 'source')).toBe(noYear);
    // One year in range is enough.
    expect(
      errorOn({ source: 'Source: Example plan for 2040, published March 2026.' }, 'source'),
    ).toBeUndefined();
    expect(sourceYears('FY2025-26, 1999 and 123456')).toEqual([2025, 1999]);
  });

  it('moves the last year allowed with the calendar', () => {
    const later = parseExtraStat(
      { ...VALID, source: 'Source: Example dataset, January 2031.' },
      { now: new Date('2030-06-01T00:00:00Z') },
    );
    expect(later.success).toBe(true);
  });

  it.each(['label', 'value', 'source'] as const)(
    'refuses an em dash in the %s with a plain message',
    (field) => {
      const withDash = {
        label: `Example ${DASH} number`,
        value: `1${DASH}2`,
        source: `Source: Example ${DASH} dataset, October 2026.`,
      };
      expect(errorOn({ [field]: withDash[field] }, field)).toBe(EM_DASH_MESSAGE);
      expect(EM_DASH_MESSAGE).toBe('Use a comma, a period or a colon instead of an em dash.');
    },
  );

  it('refuses a label another number on the list already uses, whatever its case or spacing', () => {
    expect(errorOn({ label: 'example  NUMBER ' }, 'label', ['Example number'])).toBe(
      'Another number already uses this label. Give each one its own.',
    );
    expect(errorOn({ label: 'Example number' }, 'label', ['Other number'])).toBeUndefined();
    expect(LABEL_TAKEN_MESSAGE).toBe(
      'Another number already uses this label. Give each one its own.',
    );
  });

  it('refuses a reserved label, such as a home page number, whatever its case or spacing', () => {
    const reservedLabels = ['Incorporated cities'];
    const reservedError = (label: string) => {
      const result = parseExtraStat({ ...VALID, label }, { now: NOW, reservedLabels });
      if (result.success) return undefined;
      return result.error.issues.find((issue) => issue.path[0] === 'label')?.message;
    };
    expect(reservedError(' incorporated  CITIES')).toBe(LABEL_RESERVED_MESSAGE);
    expect(LABEL_RESERVED_MESSAGE).toBe(
      'A home page number already uses this label, and About shows both. Give this one its own.',
    );
    expect(reservedError('Unincorporated communities')).toBeUndefined();
    // Nothing is reserved unless the caller says so.
    expect(errorOn({ label: 'Incorporated cities' }, 'label')).toBeUndefined();
  });
});

describe('the list rules', () => {
  it('allows at most eight extra numbers', () => {
    expect(MAX_EXTRA_STATS).toBe(8);
    expect(extraStatCountSchema.safeParse(8).success).toBe(true);
    const nine = extraStatCountSchema.safeParse(9);
    expect(nine.success).toBe(false);
    expect(nine.error?.issues[0].message).toBe(EXTRA_STATS_FULL_MESSAGE);
    expect(EXTRA_STATS_FULL_MESSAGE).toBe(
      'About shows at most 8 extra numbers. Remove one before you add another.',
    );
  });

  it('reads a row action target: a position and an eight digit hex version', () => {
    expect(extraStatTargetSchema.safeParse({ index: '2', version: '0a1b2c3d' }).data).toEqual({
      index: 2,
      version: '0a1b2c3d',
    });
    const badIndex = extraStatTargetSchema.safeParse({ index: '-1', version: '0a1b2c3d' });
    expect(badIndex.error?.issues[0].message).toBe(EXTRA_STAT_NOT_FOUND);
    const badVersion = extraStatTargetSchema.safeParse({ index: '0', version: '' });
    expect(badVersion.error?.issues[0].message).toBe(EXTRA_STATS_CHANGED);
    expect(
      extraStatMoveSchema.safeParse({ index: '0', version: '0a1b2c3d', direction: 'down' }).success,
    ).toBe(true);
    expect(
      extraStatMoveSchema.safeParse({ index: '0', version: '0a1b2c3d', direction: 'left' }).success,
    ).toBe(false);
  });

  it('moves a number one place up or down', () => {
    expect(extraStatsMoved([A, B, C], 1, 'up')).toEqual({ ok: true, next: [B, A, C] });
    expect(extraStatsMoved([A, B, C], 1, 'down')).toEqual({ ok: true, next: [A, C, B] });
    expect(extraStatsMoved([A, B, C], 0, 'down')).toEqual({ ok: true, next: [B, A, C] });
    expect(extraStatsMoved([A, B, C], 2, 'up')).toEqual({ ok: true, next: [A, C, B] });
  });

  it('refuses to move the first number up or the last one down', () => {
    expect(extraStatsMoved([A, B, C], 0, 'up')).toEqual({
      ok: false,
      message: 'That number is already first.',
    });
    expect(extraStatsMoved([A, B, C], 2, 'down')).toEqual({
      ok: false,
      message: 'That number is already last.',
    });
    expect(extraStatsMoved([A], 0, 'up').ok).toBe(false);
    expect(extraStatsMoved([A], 0, 'down').ok).toBe(false);
    expect(extraStatsMoved([A, B], 2, 'up')).toEqual({ ok: false, message: EXTRA_STAT_NOT_FOUND });
  });

  it('removes and replaces a number in place', () => {
    expect(extraStatsWithout([A, B, C], 1)).toEqual({ ok: true, next: [A, C] });
    expect(extraStatsWithout([A], 0)).toEqual({ ok: true, next: [] });
    expect(extraStatsWithout([A], 1)).toEqual({ ok: false, message: EXTRA_STAT_NOT_FOUND });
    const edited = { ...B, value: '22' };
    expect(extraStatsReplaced([A, B, C], 1, edited)).toEqual({ ok: true, next: [A, edited, C] });
    expect(extraStatsReplaced([A, B, C], 3, edited).ok).toBe(false);
  });

  it('gives the list a version that changes with any field or the order', () => {
    const version = extraStatsVersion([A, B]);
    expect(version).toMatch(/^[0-9a-f]{8}$/);
    expect(extraStatsVersion([{ ...A }, { ...B }])).toBe(version);
    expect(extraStatsVersion([B, A])).not.toBe(version);
    expect(extraStatsVersion([{ ...A, source: 'Source: A, November 2026.' }, B])).not.toBe(version);
    expect(extraStatsVersion([A])).not.toBe(version);
    expect(extraStatsVersion([])).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('the stats.extra row', () => {
  it('reads the list the way About reads it, bare or wrapped in { value }', () => {
    const stored = [A, { label: 'Counted', value: 1948, source: 'Source: D, October 2026.' }];
    const expected = [A, { label: 'Counted', value: '1,948', source: 'Source: D, October 2026.' }];
    expect(storedExtraStats(stored)).toEqual({
      stats: expected,
      dropped: 0,
      version: extraStatsVersion(expected),
    });
    expect(storedExtraStats({ value: stored }).stats).toEqual(expected);
    expect(storedExtraStats(undefined)).toEqual({
      stats: [],
      dropped: 0,
      version: extraStatsVersion([]),
    });
  });

  it('counts the stored entries About leaves out', () => {
    const stored = [
      A,
      { label: 'No source', value: '7' },
      { label: 'Blank', value: '1', source: ' ' },
    ];
    expect(storedExtraStats(stored)).toMatchObject({ stats: [A], dropped: 2 });
    expect(storedExtraStats({ value: stored }).dropped).toBe(2);
  });

  it('reads the single row through the admin client', async () => {
    const fake = fakeSupabase(() => ({ data: { value: [A, B] } }));
    expect(await readExtraStats(fake.client)).toMatchObject({ stats: [A, B], dropped: 0 });
    const read = fake.calls[0] as RecordedQuery;
    expect(read).toMatchObject({ table: 'settings', action: 'select', columns: 'value' });
    expect(read.filters).toEqual([{ method: 'eq', args: ['key', 'stats.extra'] }]);
    expect(read.modifiers).toEqual([{ method: 'maybeSingle', args: [] }]);
  });

  it('reads a missing row as no numbers and reports a failed read', async () => {
    expect((await readExtraStats(fakeSupabase(() => ({ data: null })).client)).stats).toEqual([]);
    const failing = fakeSupabase(() => ({ error: { message: 'permission denied' } }));
    await expect(readExtraStats(failing.client)).rejects.toThrow(
      'Could not read the sector numbers: permission denied',
    );
  });

  it('writes the list as a bare JSON array under stats.extra, and an empty list as []', () => {
    expect(extraStatsRow([A, B])).toEqual({ key: 'stats.extra', value: [A, B] });
    expect(extraStatsRow([])).toEqual({ key: 'stats.extra', value: [] });
    // Only the three fields are written.
    const extra = { ...A, note: 'x' } as typeof A;
    expect(extraStatsRow([extra]).value).toEqual([A]);
  });
});
