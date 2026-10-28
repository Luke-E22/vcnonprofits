// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/data', () => ({ data: {}, isPreviewMode: () => true }));

import { moreMatchesLabel, resultsLead, resultsSourceCaption } from './copy';
import { splitResultIds } from './load';

const FIVE_MORE = ['M1', 'M2', 'M3', 'M4', 'M5'];

describe('splitResultIds', () => {
  it('splits a saved result before its five more, whatever results_count says today', () => {
    const ids = ['F1', 'F2', 'O1', ...FIVE_MORE];
    for (const resultsCount of [1, 2, 3, 5, 10]) {
      expect(splitResultIds(ids, ['F1', 'F2'], resultsCount)).toEqual({
        shownIds: ['F1', 'F2', 'O1'],
        moreIds: FIVE_MORE,
      });
    }
  });

  it('keeps a result saved with a larger results_count as it was saved', () => {
    const ids = ['F1', 'O1', 'O2', 'O3', 'O4', ...FIVE_MORE];
    expect(splitResultIds(ids, ['F1'], 3).shownIds).toEqual(['F1', 'O1', 'O2', 'O3', 'O4']);
  });

  it('falls back to results_count for a list from a pool too small to fill the five more', () => {
    expect(splitResultIds(['F1', 'O1', 'O2', 'M1'], ['F1'], 3)).toEqual({
      shownIds: ['F1', 'O1', 'O2'],
      moreIds: ['M1'],
    });
  });

  it('always follows the Featured placements with an organic result (SPEC 6.6 step 5)', () => {
    expect(splitResultIds(['F1', 'F2', 'O1', 'M1'], ['F1', 'F2'], 1).shownIds).toEqual([
      'F1',
      'F2',
      'O1',
    ]);
    expect(splitResultIds(['F1', 'F2'], ['F1', 'F2'], 3).shownIds).toEqual(['F1', 'F2']);
    expect(splitResultIds([], [], 3)).toEqual({ shownIds: [], moreIds: [] });
  });
});

describe('results copy', () => {
  it('counts the lead from the cards shown', () => {
    expect(resultsLead(3)).toBe('Three organizations that fit what you told us.');
    expect(resultsLead(2)).toBe('Two organizations that fit what you told us.');
    expect(resultsLead(1)).toBe('One organization that fits what you told us.');
    expect(resultsLead(10)).toBe('Ten organizations that fit what you told us.');
    expect(resultsLead(0)).toBeNull();
  });

  it('counts the five more in words', () => {
    expect(moreMatchesLabel(5)).toBe('See five more matches');
    expect(moreMatchesLabel(1)).toBe('See one more match');
  });

  it('dates the source line by the IRS file month, or names the file alone', () => {
    expect(resultsSourceCaption('October 2026')).toBe(
      'Source: IRS Exempt Organizations Business Master File, October 2026.',
    );
    expect(resultsSourceCaption(null)).toBe(
      'Source: IRS Exempt Organizations Business Master File.',
    );
  });
});
