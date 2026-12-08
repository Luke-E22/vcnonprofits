/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeOrganization } from '@/lib/data/test-helpers';
import { toMatchResultOrganization } from '@/lib/data/shared';
import type { MatchResultOrganization } from '@/lib/data/types';
import type { Organization, QuizResult } from '@/lib/supabase/types';

const dataMock = vi.hoisted(() => ({
  getQuizResult: vi.fn(),
  getOrganizationsByIds: vi.fn(),
  getPublicSettings: vi.fn(),
  getStats: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/data', () => ({ data: dataMock }));
vi.mock('./actions', () => ({ emailMyMatches: vi.fn() }));

import MatchResultsPage, { metadata } from './page';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

const RESULT_ID = '2ad0e2be-e217-4682-b031-145ac3fa2b41';
const DISCLOSURE =
  'Featured organizations are coalition members that support Ventura County Nonprofits. Every result also had to match your answers.';
const MISSIONS = 'Missions come from each organization or its latest IRS filing.';
const SOURCE = 'Source: IRS Exempt Organizations Business Master File, October 2026.';
const CAPTION = `${SOURCE} ${MISSIONS}`;

const ARTS_ANSWERS = {
  q1: 'across_county',
  q3: 'culture',
  q4: 'children_teens',
  q5: 'kid_learns_instrument',
  q6: 'events',
  q7: 'established',
  q8: 'county_plan',
  q9: 'volunteer_events',
  q10: 'youth_orchestra',
  q11: 'not_enough_for_kids',
  q12: 'over_years',
};

const ARTS_VECTOR = {
  'cause.arts_culture': 1,
  'cause.youth': 0.6,
  'beneficiary.children': 0.6,
  'giving.events': 1,
  'giving.money': 1,
  'horizon.build': 0.8,
  'size.established': 1,
};

function org(index: number, extra: Partial<Organization> = {}): MatchResultOrganization {
  return toMatchResultOrganization(
    makeOrganization({
      ein: String(100000000 + index),
      slug: `org-${index}`,
      name: `Organization ${index}`,
      cause_areas: ['arts_culture'],
      revenue_band: '$250K to $1M',
      match_vector: ARTS_VECTOR,
      ...extra,
    }),
  );
}

const SYMPHONY = org(1, {
  name: 'New West Symphony',
  slug: 'new-west-symphony',
  founding_partner: true,
  featured: true,
  verified: true,
  countywide: true,
});
const ORGANIC = [2, 3, 4, 5, 6, 7, 8, 9].map((i) => org(i));
// What the API saves: the shown results (one Featured, two organic), then the five more.
const ALL = [SYMPHONY, ...ORGANIC.slice(0, 7)];
// Every organization the data layer can return.
const POOL = [SYMPHONY, ...ORGANIC];

function quizResult(overrides: Partial<QuizResult> = {}): QuizResult {
  return {
    id: RESULT_ID,
    answers: ARTS_ANSWERS,
    question_bank_version: 1,
    donor_vector: {},
    result_org_ids: ALL.map((o) => o.id),
    featured_org_ids: [SYMPHONY.id],
    email: null,
    shown_count: 3,
    created_at: '2026-10-28T10:00:00Z',
    updated_at: '2026-10-28T10:00:00Z',
    ...overrides,
  };
}

async function renderPage(id = RESULT_ID) {
  render(await MatchResultsPage({ params: Promise.resolve({ id }) }));
}

beforeEach(() => {
  dataMock.getQuizResult.mockReset().mockResolvedValue(quizResult());
  dataMock.getOrganizationsByIds
    .mockReset()
    .mockImplementation(async (ids: string[]) =>
      ids.map((id) => POOL.find((o) => o.id === id)).filter(Boolean),
    );
  dataMock.getPublicSettings.mockReset().mockResolvedValue({ 'match.results_count': 3 });
  dataMock.getStats.mockReset().mockResolvedValue({ asOf: 'October 2026' });
});

function topCards() {
  return within(screen.getByRole('list', { name: 'Your top matches' })).getAllByRole('listitem');
}

function cardNames(items: HTMLElement[]) {
  return items.map((item) => item.querySelector('h3')?.textContent);
}

describe('/match/results/[id]', () => {
  it('is titled Your matches and asks not to be indexed', () => {
    expect(metadata.title).toBe('Your matches');
    expect(metadata.description).toBeTruthy();
    expect(metadata.robots).toEqual({ index: false });
  });

  it('shows the title, the lead and three cards with the Featured placement labeled', async () => {
    await renderPage();
    expect(dataMock.getQuizResult).toHaveBeenCalledWith(RESULT_ID);
    expect(dataMock.getOrganizationsByIds).toHaveBeenCalledWith(ALL.map((o) => o.id));

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Your matches');
    expect(screen.getByText('Three organizations that fit what you told us.')).toBeInTheDocument();

    const top = screen.getByRole('list', { name: 'Your top matches' });
    const cards = within(top).getAllByRole('listitem');
    expect(cards).toHaveLength(3);
    expect(within(cards[0] as HTMLElement).getByRole('heading', { level: 3 })).toHaveTextContent(
      'New West Symphony',
    );
    expect(within(cards[0] as HTMLElement).getByText('Featured')).toBeInTheDocument();
    expect(within(cards[0] as HTMLElement).getByText('Verified')).toBeInTheDocument();
    expect(within(cards[1] as HTMLElement).queryByText('Featured')).not.toBeInTheDocument();
    expect(within(cards[1] as HTMLElement).getByRole('link')).toHaveAttribute(
      'href',
      '/directory/org-2',
    );

    // Why this matched, under every card, in plain words.
    for (const card of cards) {
      expect(card).toHaveTextContent(/Why this matched: Arts and culture/);
    }
    expect(cards[0]).toHaveTextContent('Why this matched: Arts and culture · Countywide');

    expect(screen.getByText(DISCLOSURE)).toHaveClass('t-caption');
  });

  it('gives the IRS figures and the missions on the cards their source, under the top row and the five more', async () => {
    await renderPage();
    expect(screen.getAllByText('Revenue $250K to $1M', { exact: false }).length).toBeGreaterThan(0);
    const sources = screen.getAllByText(CAPTION);
    expect(sources).toHaveLength(2);
    for (const line of sources) expect(line).toHaveClass('t-caption');
    const details = screen.getByText('See five more matches').closest('details') as HTMLElement;
    expect(within(details).getByText(CAPTION)).toBeInTheDocument();
  });

  it('names the file without a date when the stats cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    dataMock.getStats.mockRejectedValue(new Error('settings down'));
    await renderPage();
    expect(
      screen.getAllByText(`Source: IRS Exempt Organizations Business Master File. ${MISSIONS}`),
    ).toHaveLength(2);
    warn.mockRestore();
  });

  it('counts the lead from the cards shown when an organization has left the Directory', async () => {
    dataMock.getOrganizationsByIds.mockImplementation(async (ids: string[]) =>
      ids.map((id) => POOL.find((o) => o.id === id && o.id !== ORGANIC[0]?.id)).filter(Boolean),
    );
    await renderPage();
    expect(topCards()).toHaveLength(2);
    expect(screen.getByText('Two organizations that fit what you told us.')).toBeInTheDocument();
    expect(screen.queryByText(/^Three organizations/)).not.toBeInTheDocument();
  });

  it.each([
    [3, 1],
    [3, 2],
    [3, 5],
    [null, 1],
    [null, 2],
    [null, 5],
  ])(
    'keeps a result saved with shown_count %s as it was saved when match.results_count is later %i',
    async (shownCount, resultsCount) => {
      const featuredTwo = quizResult({
        result_org_ids: [SYMPHONY.id, ORGANIC[7]!.id, ...ORGANIC.slice(0, 6).map((o) => o.id)],
        featured_org_ids: [SYMPHONY.id, ORGANIC[7]!.id],
        shown_count: shownCount,
      });
      dataMock.getQuizResult.mockResolvedValue(featuredTwo);
      dataMock.getPublicSettings.mockResolvedValue({ 'match.results_count': resultsCount });
      await renderPage();

      // Two Featured placements and the organic result saved with them stay in the top row.
      const cards = topCards();
      expect(cardNames(cards)).toEqual(['New West Symphony', 'Organization 9', 'Organization 2']);
      expect(within(cards[2] as HTMLElement).queryByText('Featured')).not.toBeInTheDocument();
      expect(screen.getByText('See five more matches')).toBeInTheDocument();
    },
  );

  it('splits at the saved shown_count without reading the settings', async () => {
    // Saved with results_count 4 from a small pool: four shown, then two more.
    dataMock.getQuizResult.mockResolvedValue(
      quizResult({
        result_org_ids: [SYMPHONY, ...ORGANIC.slice(0, 5)].map((o) => o.id),
        shown_count: 4,
      }),
    );
    await renderPage();
    expect(cardNames(topCards())).toEqual([
      'New West Symphony',
      'Organization 2',
      'Organization 3',
      'Organization 4',
    ]);
    expect(screen.getByText('Four organizations that fit what you told us.')).toBeInTheDocument();
    expect(screen.getByText('See two more matches')).toBeInTheDocument();
    expect(dataMock.getPublicSettings).not.toHaveBeenCalled();
  });

  it('reads match.results_count only for a result saved before shown_count', async () => {
    dataMock.getQuizResult.mockResolvedValue(
      quizResult({
        result_org_ids: [SYMPHONY, ...ORGANIC.slice(0, 5)].map((o) => o.id),
        shown_count: null,
      }),
    );
    await renderPage();
    expect(dataMock.getPublicSettings).toHaveBeenCalledTimes(1);
    expect(topCards()).toHaveLength(3);
    expect(screen.getByText('See three more matches')).toBeInTheDocument();
  });

  it('adds the ProPublica line under a list whose card revenue came from ProPublica', async () => {
    const enriched = { ...ORGANIC[0]!, revenue_source: 'propublica' };
    dataMock.getOrganizationsByIds.mockImplementation(async (ids: string[]) =>
      ids
        .map((id) => (id === enriched.id ? enriched : POOL.find((o) => o.id === id)))
        .filter(Boolean),
    );
    await renderPage();
    expect(
      screen.getByText(
        `${SOURCE} Revenue for Organization 2: ProPublica Nonprofit Explorer. ${MISSIONS}`,
      ),
    ).toHaveClass('t-caption');
    // The five more carry IRS revenue only, so their line stays as it was.
    const details = screen.getByText('See five more matches').closest('details') as HTMLElement;
    expect(within(details).getByText(CAPTION)).toBeInTheDocument();
  });

  it('dates the ProPublica line when a card carries the return tax period', async () => {
    const enriched = { ...ORGANIC[0]!, revenue_source: 'propublica', revenue_tax_period: '202406' };
    dataMock.getOrganizationsByIds.mockImplementation(async (ids: string[]) =>
      ids
        .map((id) => (id === enriched.id ? enriched : POOL.find((o) => o.id === id)))
        .filter(Boolean),
    );
    await renderPage();
    expect(
      screen.getByText(
        `${SOURCE} Revenue for Organization 2: ProPublica Nonprofit Explorer, return for the tax period ending June 2024. ${MISSIONS}`,
      ),
    ).toHaveClass('t-caption');
  });

  it('reveals the next five organic matches behind See five more matches', async () => {
    await renderPage();
    const summary = screen.getByText('See five more matches');
    const details = summary.closest('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');
    const more = within(details as HTMLElement).getByRole('list', { hidden: true });
    const items = within(more).getAllByRole('listitem', { hidden: true });
    expect(items).toHaveLength(5);
    for (const item of items) expect(item).not.toHaveTextContent('Featured');
    expect(cardNames(items)).toEqual(ORGANIC.slice(2, 7).map((o) => o.name));
  });

  it('always shows the disclosure line, even when no result is Featured', async () => {
    dataMock.getQuizResult.mockResolvedValue(
      quizResult({ result_org_ids: ORGANIC.map((o) => o.id), featured_org_ids: [] }),
    );
    await renderPage();
    expect(topCards()).toHaveLength(3);
    expect(screen.queryByText('Featured')).not.toBeInTheDocument();
    expect(screen.getByText(DISCLOSURE)).toBeInTheDocument();
    expect(screen.getByText('See five more matches')).toBeInTheDocument();
  });

  it('counts the five more down in words when some have left the Directory', async () => {
    dataMock.getOrganizationsByIds.mockImplementation(async (ids: string[]) =>
      ids.map((id) => POOL.find((o) => o.id === id && o.id !== ORGANIC[5]?.id)).filter(Boolean),
    );
    await renderPage();
    expect(topCards()).toHaveLength(3);
    expect(screen.getByText('See four more matches')).toBeInTheDocument();
  });

  it('has Retake the quiz, the share control and the email opt-in', async () => {
    await renderPage();
    expect(screen.getByRole('link', { name: 'Retake the quiz' })).toHaveAttribute('href', '/match');
    expect(screen.getByRole('button', { name: 'Copy a link to share' })).toBeInTheDocument();
    const field = screen.getByLabelText('Email me my matches');
    expect(field).toHaveAttribute('type', 'email');
    expect(field).toHaveAccessibleDescription(/We use your email only to send these matches./);
    expect(screen.getByRole('button', { name: 'Send my matches' })).toBeInTheDocument();
  });

  it('returns a 404 for an id that is not a UUID without reading the data layer', async () => {
    await expect(renderPage('not-a-uuid')).rejects.toMatchObject({
      digest: 'NEXT_HTTP_ERROR_FALLBACK;404',
    });
    expect(dataMock.getQuizResult).not.toHaveBeenCalled();
  });

  it('returns a 404 when no result has the id', async () => {
    dataMock.getQuizResult.mockResolvedValue(null);
    await expect(renderPage('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({
      digest: 'NEXT_HTTP_ERROR_FALLBACK;404',
    });
  });
});
