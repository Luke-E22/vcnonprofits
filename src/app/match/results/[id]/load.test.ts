// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/data', () => ({ data: {} }));

import { moreMatchesLabel, resultsLead, resultsSourceCaption } from './copy';
import { splitResultIds } from './load';

const FIVE_MORE = ['M1', 'M2', 'M3', 'M4', 'M5'];
const MISSIONS = 'Missions come from each organization or its latest IRS filing.';

describe('splitResultIds', () => {
  it('splits a result at its saved shown_count, whatever results_count says today', () => {
    const ids = ['F1', 'O1', 'O2', 'O3', ...FIVE_MORE];
    for (const resultsCount of [1, 2, 3, 5, 10]) {
      expect(splitResultIds(ids, ['F1'], 4, resultsCount)).toEqual({
        shownIds: ['F1', 'O1', 'O2', 'O3'],
        moreIds: FIVE_MORE,
      });
    }
  });

  it('uses the saved shown_count when a small pool left fewer than five more', () => {
    // Saved with results_count 4 from a pool of six: four shown, two more.
    const ids = ['F1', 'O1', 'O2', 'O3', 'M1', 'M2'];
    expect(splitResultIds(ids, ['F1'], 4, 3)).toEqual({
      shownIds: ['F1', 'O1', 'O2', 'O3'],
      moreIds: ['M1', 'M2'],
    });
    // The same row without a count can only fall back to today's setting.
    expect(splitResultIds(ids, ['F1'], null, 3).shownIds).toEqual(['F1', 'O1', 'O2']);
  });

  it('keeps a saved shown_count inside the list and after the Featured placements', () => {
    const ids = ['F1', 'F2', 'O1', ...FIVE_MORE];
    expect(splitResultIds(ids, ['F1', 'F2'], 1, 3).shownIds).toEqual(['F1', 'F2', 'O1']);
    expect(splitResultIds(ids, ['F1', 'F2'], 40, 3)).toEqual({ shownIds: ids, moreIds: [] });
    expect(splitResultIds([], [], 3, 3)).toEqual({ shownIds: [], moreIds: [] });
  });

  it('ignores a saved shown_count that is not a whole number', () => {
    const ids = ['F1', 'O1', 'O2', ...FIVE_MORE];
    for (const bad of [-1, 2.5, Number.NaN]) {
      expect(splitResultIds(ids, ['F1'], bad, 1).shownIds).toEqual(['F1', 'O1', 'O2']);
    }
  });

  describe('a result saved before shown_count existed', () => {
    it('splits before its five more, whatever results_count says today', () => {
      const ids = ['F1', 'F2', 'O1', ...FIVE_MORE];
      for (const resultsCount of [1, 2, 3, 5, 10]) {
        expect(splitResultIds(ids, ['F1', 'F2'], null, resultsCount)).toEqual({
          shownIds: ['F1', 'F2', 'O1'],
          moreIds: FIVE_MORE,
        });
      }
    });

    it('keeps a result saved with a larger results_count as it was saved', () => {
      const ids = ['F1', 'O1', 'O2', 'O3', 'O4', ...FIVE_MORE];
      expect(splitResultIds(ids, ['F1'], undefined, 3).shownIds).toEqual([
        'F1',
        'O1',
        'O2',
        'O3',
        'O4',
      ]);
    });

    it('falls back to results_count for a list too short to hold the five more', () => {
      expect(splitResultIds(['F1', 'O1', 'O2', 'M1'], ['F1'], null, 3)).toEqual({
        shownIds: ['F1', 'O1', 'O2'],
        moreIds: ['M1'],
      });
    });

    it('always follows the Featured placements with an organic result (SPEC 6.6 step 5)', () => {
      expect(splitResultIds(['F1', 'F2', 'O1', 'M1'], ['F1', 'F2'], null, 1).shownIds).toEqual([
        'F1',
        'F2',
        'O1',
      ]);
      expect(splitResultIds(['F1', 'F2'], ['F1', 'F2'], null, 3).shownIds).toEqual(['F1', 'F2']);
      expect(splitResultIds([], [], null, 3)).toEqual({ shownIds: [], moreIds: [] });
    });
  });
});

describe('results copy', () => {
  it('counts the lead from the cards shown', () => {
    expect(resultsLead(3)).toBe('Three organizations that fit what you told us.');
    expect(resultsLead(2)).toBe('Two organizations that fit what you told us.');
    expect(resultsLead(1)).toBe('One organization that fits what you told us.');
    expect(resultsLead(4)).toBe('Four organizations that fit what you told us.');
    expect(resultsLead(10)).toBe('Ten organizations that fit what you told us.');
    expect(resultsLead(0)).toBeNull();
  });

  it('counts the five more in words', () => {
    expect(moreMatchesLabel(5)).toBe('See five more matches');
    expect(moreMatchesLabel(1)).toBe('See one more match');
  });

  it('dates the source line by the IRS file month, or names the file alone', () => {
    expect(resultsSourceCaption('October 2026')).toBe(
      `Source: IRS Exempt Organizations Business Master File, October 2026. ${MISSIONS}`,
    );
    expect(resultsSourceCaption(null)).toBe(
      `Source: IRS Exempt Organizations Business Master File. ${MISSIONS}`,
    );
  });

  it('adds no ProPublica line when every card carries IRS revenue', () => {
    expect(
      resultsSourceCaption('October 2026', [
        { name: 'A', revenue_source: 'irs_bmf' },
        { name: 'B', revenue_source: null },
      ]),
    ).toBe(`Source: IRS Exempt Organizations Business Master File, October 2026. ${MISSIONS}`);
  });

  it('adds the profile page ProPublica line when every card revenue came from ProPublica', () => {
    expect(
      resultsSourceCaption('October 2026', [
        { name: 'A', revenue_source: 'propublica' },
        { name: 'B', revenue_source: 'propublica' },
      ]),
    ).toBe(
      `Source: IRS Exempt Organizations Business Master File, October 2026. Revenue: ProPublica Nonprofit Explorer. ${MISSIONS}`,
    );
  });

  it('names the cards whose revenue came from ProPublica when only some did', () => {
    const cards = [
      { name: 'New West Symphony', revenue_source: 'propublica' },
      { name: 'Organization 2', revenue_source: 'irs_bmf' },
      { name: 'Startup Ventura', revenue_source: 'propublica' },
    ];
    expect(resultsSourceCaption('October 2026', cards)).toBe(
      `Source: IRS Exempt Organizations Business Master File, October 2026. Revenue for New West Symphony and Startup Ventura: ProPublica Nonprofit Explorer. ${MISSIONS}`,
    );
    expect(resultsSourceCaption(null, cards.slice(0, 2))).toBe(
      `Source: IRS Exempt Organizations Business Master File. Revenue for New West Symphony: ProPublica Nonprofit Explorer. ${MISSIONS}`,
    );
  });

  it('dates the ProPublica line by the return tax period as the profile does', () => {
    expect(
      resultsSourceCaption('October 2026', [
        { name: 'A', revenue_source: 'propublica', revenue_tax_period: '202406' },
      ]),
    ).toBe(
      `Source: IRS Exempt Organizations Business Master File, October 2026. Revenue: ProPublica Nonprofit Explorer, return for the tax period ending June 2024. ${MISSIONS}`,
    );
    expect(
      resultsSourceCaption('October 2026', [
        { name: 'A', revenue_source: 'propublica', revenue_tax_period: '202406' },
        { name: 'B', revenue_source: 'propublica', revenue_tax_period: '202406' },
      ]),
    ).toBe(
      `Source: IRS Exempt Organizations Business Master File, October 2026. Revenue: ProPublica Nonprofit Explorer, returns for the tax period ending June 2024. ${MISSIONS}`,
    );
  });

  it('names the organizations for each tax period when the returns differ', () => {
    const cards = [
      { name: 'A', revenue_source: 'propublica', revenue_tax_period: '202406' },
      { name: 'B', revenue_source: 'irs_bmf', revenue_tax_period: null },
      { name: 'C', revenue_source: 'propublica', revenue_tax_period: '202312' },
      { name: 'D', revenue_source: 'propublica', revenue_tax_period: '202406' },
      { name: 'E', revenue_source: 'propublica', revenue_tax_period: 'not a period' },
    ];
    expect(resultsSourceCaption('October 2026', cards)).toBe(
      'Source: IRS Exempt Organizations Business Master File, October 2026. ' +
        'Revenue for A and D: ProPublica Nonprofit Explorer, returns for the tax period ending June 2024. ' +
        'Revenue for C: ProPublica Nonprofit Explorer, return for the tax period ending December 2023. ' +
        `Revenue for E: ProPublica Nonprofit Explorer. ${MISSIONS}`,
    );
    // Every card enriched, but from two periods: each period names its organizations.
    expect(resultsSourceCaption(null, [cards[0]!, cards[2]!])).toBe(
      'Source: IRS Exempt Organizations Business Master File. ' +
        'Revenue for A: ProPublica Nonprofit Explorer, return for the tax period ending June 2024. ' +
        `Revenue for C: ProPublica Nonprofit Explorer, return for the tax period ending December 2023. ${MISSIONS}`,
    );
  });

  it('ends every caption with where the missions come from', () => {
    for (const cards of [[], [{ name: 'A', revenue_source: 'propublica' }]]) {
      expect(resultsSourceCaption('October 2026', cards).endsWith(` ${MISSIONS}`)).toBe(true);
    }
  });
});
