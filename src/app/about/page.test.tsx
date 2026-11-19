/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PolicyPositionSummary, PolicyReadOptions, StatsData } from '@/lib/data/types';

const holder = vi.hoisted(() => ({
  preview: true,
  positions: [] as PolicyPositionSummary[],
  stats: null as unknown as StatsData,
  policyCalls: [] as PolicyReadOptions[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/data', () => ({
  data: {
    listPolicyPositions: async (options: PolicyReadOptions = {}) => {
      holder.policyCalls.push(options);
      return holder.positions;
    },
    getStats: async () => holder.stats,
  },
  isPreviewMode: () => holder.preview,
}));

import { site } from '@/config/site';
import { extraStatsRow } from '@/lib/admin/extra-stats-store';
import { statsFromSettings } from '@/lib/data/stats';

import AboutPage, { metadata } from './page';

afterEach(cleanup);

const BMF = 'Source: IRS Exempt Organizations Business Master File, October 2026';
const CITIES = 'Source: incorporated cities of Ventura County, October 2026';
const REVENUE = 'Source: IRS EO BMF revenue field, October 2026';

function statsOf(overrides: Partial<StatsData> = {}): StatsData {
  return {
    organizationsCount: 3855,
    citiesCount: 10,
    revenueSum: 3869560770,
    revenueCount: 2729,
    asOf: 'October 2026',
    sources: {
      organizationsCount: BMF,
      citiesCount: CITIES,
      revenueSum: REVENUE,
      revenueCount: REVENUE,
    },
    extra: [],
    ...overrides,
  };
}

function positionOf(overrides: Partial<PolicyPositionSummary> = {}): PolicyPositionSummary {
  return {
    id: '9f5a934a-345c-4b62-845f-e6519f0a7b58',
    slug: 'fund-the-organizations-already-doing-the-work',
    title: 'Fund the organizations already doing the work',
    summary: 'A one-line summary of the ask.',
    position_md: null,
    evidence_md: null,
    ask_md: null,
    status: 'published',
    deadline: null,
    created_at: '2026-10-01T16:00:00Z',
    updated_at: '2026-10-01T16:00:00Z',
    signOnCount: 2,
    ...overrides,
  };
}

const originalContact = {
  contactEmail: site.contactEmail,
  mailingAddress: site.mailingAddress,
  pressEmail: site.pressEmail,
};

beforeEach(() => {
  holder.preview = true;
  holder.positions = [positionOf()];
  holder.stats = statsOf();
  holder.policyCalls = [];
  Object.assign(site, originalContact);
});

afterEach(() => {
  Object.assign(site, originalContact);
});

async function renderAbout() {
  render(await AboutPage());
}

function region(name: string): HTMLElement {
  return screen.getByRole('region', { name });
}

describe('About page', () => {
  it('has the About title and a description', () => {
    expect(metadata.title).toBe('About');
    expect(metadata.description).toBeTruthy();
  });

  it('has one h1 and the four sections in order, each an h2 styled heading-1', async () => {
    await renderAbout();
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual([
      'About',
    ]);
    const sections = ['What we are', 'Policy Agenda', 'Sector numbers', 'Contact'];
    const headings = screen
      .getAllByRole('heading', { level: 2 })
      .filter((heading) => sections.includes(heading.textContent ?? ''));
    expect(headings.map((heading) => heading.textContent)).toEqual(sections);
    for (const heading of headings) expect(heading).toHaveClass('t-heading-1');
  });

  it('names the four pillars, then the founder, and names no other founding partner', async () => {
    await renderAbout();
    const section = region('What we are');
    const paragraphs = section.querySelectorAll('.t-body.vcn-prose > p');
    expect(paragraphs).toHaveLength(3);
    const text = Array.from(paragraphs, (p) => p.textContent).join(' ');
    for (const pillar of ['Policy Agenda', 'Directory', 'News', 'Donor Match']) {
      expect(text).toContain(pillar);
    }
    expect(section.textContent).not.toMatch(/founding partner/i);
    expect(section.textContent).not.toContain('New West Symphony');
    expect(section.textContent).not.toContain('Serra Cross');
    // Startup Ventura appears only as the founder's organization (Luke, November 18, 2026).
    expect(section.textContent?.match(/Startup Ventura/g)).toHaveLength(1);
    expect(section.querySelector('img')).toBeNull();
  });

  it('names the founder with a followed link to lukeerickson.com', async () => {
    await renderAbout();
    const section = region('What we are');
    const founder = within(section)
      .getByText(/was founded by/)
      .closest('p');
    expect(founder).toHaveTextContent(
      'Ventura County Nonprofits was founded by Luke Erickson, founder and executive director of Startup Ventura.',
    );
    const luke = within(section).getByRole('link', { name: 'Luke Erickson' });
    expect(luke).toHaveAttribute('href', 'https://lukeerickson.com/');
    expect(luke).not.toHaveAttribute('rel');
    expect(within(section).getByRole('link', { name: 'Startup Ventura' })).toHaveAttribute(
      'href',
      'https://startupventura.com',
    );
  });

  it('never claims more than the IRS import holds or who runs the coalition', async () => {
    await renderAbout();
    const text = region('What we are').textContent ?? '';
    expect(text).not.toMatch(/every nonprofit the IRS/i);
    expect(text).not.toMatch(/the county.s nonprofits/i);
    expect(text).not.toMatch(/run by/i);
    expect(text).toContain(
      'The Directory lists nonprofits across the county, drawn from public IRS records, and every listing is free.',
    );
  });

  it('promises a sign-on count for each position, not a list of every signer', async () => {
    await renderAbout();
    const text = region('What we are').textContent ?? '';
    expect(text).toContain(
      'The Policy Agenda sets out the positions we take and how many organizations signed each one.',
    );
    expect(text).not.toMatch(/the organizations that sign them/i);
  });

  it('calls itself a coalition for the nonprofits of Ventura County, never the coalition of every one', async () => {
    await renderAbout();
    expect(
      screen.getByText(
        'Ventura County Nonprofits is a coalition for the nonprofits of Ventura County.',
      ),
    ).toHaveClass('t-lead');
    expect(String(metadata.description)).toContain(
      'a coalition for the nonprofits of Ventura County',
    );
    for (const text of [document.body.textContent ?? '', String(metadata.description)]) {
      expect(text).not.toMatch(/coalition of every/i);
    }
  });

  it('makes no deductibility or tax status claim', async () => {
    await renderAbout();
    const text = (document.body.textContent ?? '').toLowerCase();
    expect(text).not.toContain('deductible');
    expect(text).not.toContain('501(c)');
  });

  it('marks who runs the coalition as a gold placeholder in preview mode only', async () => {
    await renderAbout();
    const notice = within(region('What we are'))
      .getByText('Who runs the coalition is still to be confirmed. Not published.')
      .closest('.vcn-notice');
    expect(notice).toHaveClass('vcn-notice-gold');
    expect(notice).toHaveTextContent('[CONFIRM who runs Ventura County Nonprofits');
    cleanup();
    holder.preview = false;
    await renderAbout();
    const section = region('What we are');
    expect(section.querySelector('.vcn-notice')).toBeNull();
    expect(section.textContent).not.toContain('CONFIRM');
  });

  it('lists every position as a card with its summary, count and Tags', async () => {
    holder.positions = [
      positionOf({ deadline: '2026-12-01' }),
      positionOf({
        id: 'second',
        slug: 'second-position',
        title: 'A second position',
        summary: 'Another summary.',
        status: 'adopted',
        signOnCount: 1,
      }),
    ];
    await renderAbout();
    const section = region('Policy Agenda');
    // The count includes a signature whose profile is no longer public, so the intro promises a
    // count, not a list of every signer.
    expect(
      within(section).getByText(
        'Each position states the position, the evidence and the ask, and shows how many organizations signed it.',
      ),
    ).toBeInTheDocument();
    expect(section.textContent).not.toMatch(/lists every organization/i);
    const cards = within(section).getAllByRole('link');
    expect(cards.map((card) => card.getAttribute('href'))).toEqual([
      '/about/policy/fund-the-organizations-already-doing-the-work',
      '/about/policy/second-position',
    ]);
    expect(within(cards[0]).getByText('A one-line summary of the ask.')).toBeInTheDocument();
    expect(within(cards[0]).getByText('Signed by 2 organizations')).toBeInTheDocument();
    expect(within(cards[0]).getByText('Deadline Dec 1, 2026')).toHaveClass('vcn-tag-gold');
    expect(within(cards[1]).getByText('Signed by 1 organization')).toBeInTheDocument();
    expect(within(cards[1]).getByText('Adopted')).toHaveClass('vcn-tag-kelp');
  });

  it('reads drafts only in preview mode and marks them with the Draft Tag', async () => {
    holder.positions = [positionOf({ status: 'draft', signOnCount: 0 })];
    await renderAbout();
    expect(holder.policyCalls).toEqual([{ includeDrafts: true }]);
    expect(within(region('Policy Agenda')).getByText('Draft')).toHaveClass('vcn-tag-gold');
    cleanup();
    holder.preview = false;
    holder.policyCalls = [];
    await renderAbout();
    expect(holder.policyCalls).toEqual([{ includeDrafts: false }]);
  });

  it('shows an empty state when no position is published', async () => {
    holder.positions = [];
    await renderAbout();
    const section = region('Policy Agenda');
    expect(section.querySelector('.vcn-empty')).not.toBeNull();
    expect(within(section).queryByRole('link')).toBeNull();
  });

  it('shows the three home Stats plus every sourced Stat an admin published', async () => {
    holder.stats = statsOf({
      extra: [{ label: 'Example published figure', value: '12', source: 'Source: example, 2026' }],
    });
    await renderAbout();
    const section = region('Sector numbers');
    const stats = Array.from(section.querySelectorAll('.vcn-stat'));
    expect(stats.map((stat) => stat.querySelector('.vcn-stat-label')?.textContent)).toEqual([
      'Nonprofits drawn from IRS records',
      'Incorporated cities',
      'Reported revenue of listed organizations',
      'Example published figure',
    ]);
    for (const stat of stats) {
      expect(stat.querySelector('.vcn-stat-source')?.textContent?.trim()).toBeTruthy();
    }
  });

  it('shows a number published on /admin/stats with its value, label and source', async () => {
    // The row the Sector numbers admin upserts, read back the way getStats reads settings.
    const published = {
      label: 'Example published number',
      value: '$2.1B',
      source: 'Source: Example dataset, October 2026.',
    };
    const row = extraStatsRow([published]);
    holder.stats = statsOf({ extra: statsFromSettings({ [row.key]: row.value }).extra });
    await renderAbout();
    const section = region('Sector numbers');
    const stat = within(section).getByText(published.label).closest('.vcn-stat');
    expect(stat?.querySelector('.vcn-stat-value')).toHaveTextContent(published.value);
    expect(stat?.querySelector('.vcn-stat-source')).toHaveTextContent(published.source);
    // After the home page numbers, in the order the admin set.
    const labels = Array.from(section.querySelectorAll('.vcn-stat-label'), (el) => el.textContent);
    expect(labels.at(-1)).toBe(published.label);
    expect(labels).toHaveLength(4);
  });

  it('never shows a Stat without a source', async () => {
    holder.stats = statsOf({
      revenueSum: null,
      sources: { organizationsCount: BMF, citiesCount: null, revenueSum: null, revenueCount: null },
    });
    await renderAbout();
    const stats = region('Sector numbers').querySelectorAll('.vcn-stat');
    expect(stats).toHaveLength(1);
    expect(stats[0]).toHaveTextContent('Nonprofits drawn from IRS records');
  });

  it('says contact details are being finalized, and nothing else, while site config has none', async () => {
    await renderAbout();
    const section = region('Contact');
    const heading = within(section).getByRole('heading', { level: 2 });
    expect(section.textContent?.replace(heading.textContent ?? '', '').trim()).toBe(
      'Contact details are being finalized.',
    );
    expect(within(section).queryByRole('link')).toBeNull();
  });

  it('shows each contact detail only once site config sets it', async () => {
    Object.assign(site, {
      contactEmail: 'hello@example.org',
      mailingAddress: null,
      pressEmail: 'press@example.org',
    });
    await renderAbout();
    const section = region('Contact');
    expect(within(section).getByRole('link', { name: 'hello@example.org' })).toHaveAttribute(
      'href',
      'mailto:hello@example.org',
    );
    expect(within(section).getByRole('link', { name: 'press@example.org' })).toBeInTheDocument();
    expect(within(section).queryByText('Mailing address')).toBeNull();
    expect(within(section).queryByText('Contact details are being finalized.')).toBeNull();
  });
});
