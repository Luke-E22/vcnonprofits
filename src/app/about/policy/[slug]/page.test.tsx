/**
 * @vitest-environment jsdom
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SignOnViewer } from '@/components/policy/types';
import type { PolicyPositionDetail, PolicyReadOptions } from '@/lib/data/types';
import type { PolicyPosition } from '@/lib/supabase/types';

const holder = vi.hoisted(() => ({
  preview: true,
  position: null as PolicyPositionDetail | null,
  reads: [] as Array<[string, PolicyReadOptions | undefined]>,
  viewer: { kind: 'preview' } as SignOnViewer,
  viewerFor: [] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/data', () => ({
  data: {
    getPolicyPosition: async (slug: string, options?: PolicyReadOptions) => {
      holder.reads.push([slug, options]);
      return holder.position && holder.position.slug === slug ? holder.position : null;
    },
  },
  isPreviewMode: () => holder.preview,
}));
vi.mock('@/components/policy/viewer', () => ({
  getSignOnViewer: async (positionId: string) => {
    holder.viewerFor.push(positionId);
    return holder.viewer;
  },
}));
vi.mock('./actions', () => ({ signOnAction: vi.fn(async () => ({ status: 'idle' })) }));

import PolicyPositionPage, { generateMetadata } from './page';

afterEach(cleanup);

/** The first position exactly as preview mode reads it from data/fixtures. */
function fixturePositions(): PolicyPosition[] {
  const file = path.join(process.cwd(), 'data', 'fixtures', 'policy-positions.json');
  return (JSON.parse(readFileSync(file, 'utf8')) as { items: PolicyPosition[] }).items;
}

function detailOf(
  position: PolicyPosition,
  extra: Partial<PolicyPositionDetail> = {},
): PolicyPositionDetail {
  return { ...position, signOnCount: 0, signedOrganizations: [], ...extra };
}

const PUBLISHED: PolicyPosition = {
  id: '33333333-3333-4333-8333-333333333333',
  slug: 'a-finished-position',
  title: 'A finished position',
  summary: 'The one-line summary.',
  position_md: 'We support the measure.',
  evidence_md: 'The county reported the figures in its own budget.',
  ask_md: 'The Board adopts the measure.',
  status: 'published',
  deadline: '2026-11-24',
  created_at: '2026-10-01T16:00:00Z',
  updated_at: '2026-10-01T16:00:00Z',
};

async function renderPage(slug: string) {
  render(await PolicyPositionPage({ params: Promise.resolve({ slug }) }));
}

beforeEach(() => {
  holder.preview = true;
  holder.position = detailOf(fixturePositions()[0]);
  holder.reads = [];
  holder.viewer = { kind: 'preview' };
  holder.viewerFor = [];
});

describe('policy position page', () => {
  it('renders the title as the one h1 under the Policy Agenda eyebrow, with the summary as lead', async () => {
    await renderPage('fund-the-organizations-already-doing-the-work');
    const h1s = screen.getAllByRole('heading', { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent('Fund the organizations already doing the work');
    expect(screen.getByText('Policy Agenda')).toHaveClass('t-label');
    expect(screen.getByText(/^We ask the Board of Supervisors/)).toHaveClass('t-lead');
  });

  it('reads drafts only in preview mode', async () => {
    await renderPage('fund-the-organizations-already-doing-the-work');
    expect(holder.reads.at(-1)).toEqual([
      'fund-the-organizations-already-doing-the-work',
      { includeDrafts: true },
    ]);
    cleanup();
    holder.preview = false;
    holder.position = detailOf(PUBLISHED);
    await renderPage('a-finished-position');
    expect(holder.reads.at(-1)).toEqual(['a-finished-position', { includeDrafts: false }]);
  });

  it('has the three fixed sections in order, each an h2 in heading-2', async () => {
    holder.position = detailOf(PUBLISHED);
    await renderPage('a-finished-position');
    const article = document.querySelector('article') as HTMLElement;
    const headings = within(article).getAllByRole('heading', { level: 2 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      'Position',
      'Evidence',
      'The ask',
    ]);
    for (const heading of headings) expect(heading).toHaveClass('t-heading-2');
    expect(within(article).getByText('We support the measure.')).toBeInTheDocument();
    expect(
      within(article).getByText('The county reported the figures in its own budget.'),
    ).toBeInTheDocument();
    expect(within(article).getByText('The Board adopts the measure.')).toBeInTheDocument();
    expect(screen.queryByText(/Not published/)).toBeNull();
  });

  it('leads with the sign-on panel before the letter', async () => {
    holder.position = detailOf(PUBLISHED);
    await renderPage('a-finished-position');
    const panel = screen.getByRole('complementary', { name: 'Sign-ons' });
    const article = document.querySelector('article') as HTMLElement;
    expect(panel.compareDocumentPosition(article) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel).toHaveClass('lg:col-start-2', 'lg:row-start-1');
    expect(article).toHaveClass('lg:col-start-1', 'lg:row-start-1');
  });

  it('is signed by the coalition in body-strong, never by a person', async () => {
    holder.position = detailOf(PUBLISHED);
    await renderPage('a-finished-position');
    const article = document.querySelector('article') as HTMLElement;
    const signature = article.lastElementChild as HTMLElement;
    expect(signature).toHaveTextContent(/^Ventura County Nonprofits$/);
    expect(signature).toHaveClass('t-body-strong');
  });

  it('marks the seeded evidence placeholders in preview with a gold notice', async () => {
    await renderPage('fund-the-organizations-already-doing-the-work');
    const notice = screen.getByText('Evidence placeholders. Not published.').closest('.vcn-notice');
    expect(notice).toHaveClass('vcn-notice-gold');
    const evidence = screen.getByRole('region', { name: 'Evidence' });
    expect(evidence).toContainElement(notice as HTMLElement);
    // Every placeholder line sits inside the notice, none outside it.
    const lines = within(evidence).getAllByText(/\[PLACEHOLDER/);
    expect(lines).toHaveLength(3);
    for (const line of lines) expect(notice).toContainElement(line);
    expect(screen.getByText('Draft')).toHaveClass('vcn-tag-gold');
  });

  it('marks the CONFIRM items in the ask as well', async () => {
    await renderPage('fund-the-organizations-already-doing-the-work');
    const ask = screen.getByRole('region', { name: 'The ask' });
    expect(
      within(ask).getByText('Items marked CONFIRM are placeholders. Not published.'),
    ).toBeInTheDocument();
  });

  it('never shows placeholder evidence as finished text, even on a published position', async () => {
    holder.preview = false;
    holder.position = detailOf({
      ...PUBLISHED,
      evidence_md: '> [PLACEHOLDER, CONFIRM with Luke: figures]',
    });
    await renderPage('a-finished-position');
    expect(screen.getByText('Evidence placeholders. Not published.')).toBeInTheDocument();
  });

  it('ships no published or adopted position with a placeholder in the fixtures', () => {
    const positions = fixturePositions();
    expect(positions.length).toBeGreaterThan(0);
    for (const position of positions.filter((entry) => entry.status !== 'draft')) {
      for (const text of [position.position_md, position.evidence_md, position.ask_md]) {
        expect(text ?? '').not.toContain('[PLACEHOLDER');
      }
    }
    // The seeded first position, which does carry placeholders, is a draft.
    const first = positions.find((entry) => entry.evidence_md?.includes('[PLACEHOLDER'));
    expect(first?.status).toBe('draft');
  });

  it('shows the gold deadline Tag with the card date', async () => {
    holder.position = detailOf(PUBLISHED);
    await renderPage('a-finished-position');
    expect(screen.getByText('Deadline Nov 24, 2026')).toHaveClass('vcn-tag-gold');
    expect(screen.queryByText('Draft')).toBeNull();
  });

  it('shows the claim prompt in preview mode and to a visitor', async () => {
    for (const viewer of [{ kind: 'preview' }, { kind: 'visitor' }] as SignOnViewer[]) {
      holder.viewer = viewer;
      await renderPage('fund-the-organizations-already-doing-the-work');
      const panel = screen.getByRole('complementary', { name: 'Sign-ons' });
      expect(within(panel).getByText('Claim your profile to sign on.')).toBeInTheDocument();
      expect(within(panel).getByRole('link', { name: 'Find your organization' })).toHaveAttribute(
        'href',
        '/claim',
      );
      expect(within(panel).queryByRole('button', { name: 'Sign on' })).toBeNull();
      cleanup();
    }
    expect(holder.viewerFor[0]).toBe(fixturePositions()[0].id);
  });

  it('gives a verified member Sign on, and Signed once they have signed', async () => {
    holder.position = detailOf(PUBLISHED, {
      signOnCount: 2,
      signedOrganizations: [
        { name: 'Startup Ventura', city: 'Ventura', slug: 'startup-ventura-ventura' },
        { name: 'Food Share', city: 'Oxnard', slug: 'food-share-oxnard' },
      ],
    });
    holder.viewer = { kind: 'member', orgName: 'Food Share', signed: false };
    await renderPage('a-finished-position');
    let panel = screen.getByRole('complementary', { name: 'Sign-ons' });
    expect(within(panel).getByText('Signed by 2 organizations')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'Food Share' })).toHaveAttribute(
      'href',
      '/directory/food-share-oxnard',
    );
    expect(within(panel).getByRole('button', { name: 'Sign on' })).toHaveClass('vcn-btn-primary');
    cleanup();

    holder.viewer = { kind: 'member', orgName: 'Food Share', signed: true };
    await renderPage('a-finished-position');
    panel = screen.getByRole('complementary', { name: 'Sign-ons' });
    expect(within(panel).getByText('Signed')).toHaveClass('vcn-tag-kelp');
    expect(within(panel).queryByRole('button', { name: 'Sign on' })).toBeNull();
  });

  it('lists only the signed organizations the data layer returns and says why one is missing', async () => {
    // getPolicyPosition counts a sign-on whose organization is not public and leaves it off
    // signedOrganizations; the page renders that as is and never links the hidden profile.
    holder.position = detailOf(PUBLISHED, {
      signOnCount: 2,
      signedOrganizations: [
        { name: 'Startup Ventura', city: 'Ventura', slug: 'startup-ventura-ventura' },
      ],
    });
    await renderPage('a-finished-position');
    const panel = screen.getByRole('complementary', { name: 'Sign-ons' });
    expect(within(panel).getByText('Signed by 2 organizations')).toBeInTheDocument();
    expect(
      within(panel)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'))
        .filter((href) => href?.startsWith('/directory/')),
    ).toEqual(['/directory/startup-ventura-ventura']);
    expect(
      within(panel).getByText(
        '1 signing organization is not listed because its profile is not public.',
      ),
    ).toBeInTheDocument();
  });

  it('returns a 404 for a position that does not exist or is not readable', async () => {
    await expect(
      PolicyPositionPage({ params: Promise.resolve({ slug: 'no-such-position' }) }),
    ).rejects.toMatchObject({ digest: expect.stringContaining('404') });
    holder.preview = false;
    holder.position = null;
    await expect(
      PolicyPositionPage({
        params: Promise.resolve({ slug: 'fund-the-organizations-already-doing-the-work' }),
      }),
    ).rejects.toMatchObject({ digest: expect.stringContaining('404') });
  });
});

describe('policy position metadata', () => {
  it('takes the title and description from the position', async () => {
    holder.position = detailOf(PUBLISHED);
    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'a-finished-position' }),
    });
    expect(metadata.title).toBe('A finished position');
    expect(metadata.description).toBe('The one-line summary.');
    expect(metadata.robots).toBeUndefined();
  });

  it('keeps a draft out of search results', async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'fund-the-organizations-already-doing-the-work' }),
    });
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});
