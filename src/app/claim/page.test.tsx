import { cleanup, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { OrgPick } from '@/lib/data/types';

vi.mock('server-only', () => ({}));

const findOrganizationsByNameOrEin = vi.hoisted(() =>
  vi.fn<(q: string, limit?: number) => Promise<OrgPick[]>>(),
);
vi.mock('@/lib/data', () => ({ data: { findOrganizationsByNameOrEin } }));

// next/form needs the app router; a plain form is enough to check the markup.
vi.mock('next/form', () => ({
  default: ({ action, ...props }: ComponentProps<'form'> & { action: string }) => (
    <form action={action} {...props} />
  ),
}));

import ClaimIndexPage, { metadata } from './page';

const RESULTS: OrgPick[] = [
  {
    id: '22222222-2222-4222-8222-222222222222',
    slug: 'ventura-food-share-ventura',
    name: 'Ventura Food Share',
    ein: '770000001',
    city_normalized: 'Ventura',
    verified: false,
    claimed: false,
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    slug: 'oxnard-food-pantry-oxnard',
    name: 'Oxnard Food Pantry',
    ein: '770000002',
    city_normalized: 'Oxnard',
    verified: true,
    claimed: true,
  },
];

async function renderPage(q?: string) {
  const element = await ClaimIndexPage({
    searchParams: Promise.resolve(q === undefined ? {} : { q }),
  });
  return render(element);
}

beforeEach(() => {
  findOrganizationsByNameOrEin.mockReset();
  findOrganizationsByNameOrEin.mockResolvedValue(RESULTS);
});

afterEach(() => cleanup());

describe('/claim', () => {
  it('leads with the ask and a labeled search that submits q', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Claim your profile');
    expect(screen.getByLabelText('Find your organization')).toBeInTheDocument();
    const form = screen.getByRole('search', { name: 'Search for your organization' });
    expect(form).toHaveAttribute('action', '/claim');
    expect(findOrganizationsByNameOrEin).not.toHaveBeenCalled();
  });

  it('submits the search box itself as q, so the search works without JavaScript', async () => {
    await renderPage('food');
    const box = screen.getByRole('searchbox', { name: 'Find your organization' });
    expect(box).toHaveAttribute('name', 'q');
    expect(box).toHaveValue('food');
    expect(box).toHaveAccessibleDescription('Search by name, or by EIN with or without the dash.');

    const form = screen.getByRole('search', { name: 'Search for your organization' });
    expect(form.querySelectorAll('input[type="hidden"]')).toHaveLength(0);
    expect(form.querySelectorAll('[name="q"]')).toHaveLength(1);
    expect([...new FormData(form as HTMLFormElement).entries()]).toEqual([['q', 'food']]);
  });

  it('shows the trimmed query it searched for', async () => {
    await renderPage('  oxnard  ');
    expect(findOrganizationsByNameOrEin).toHaveBeenCalledWith('oxnard', 10);
    expect(screen.getByRole('searchbox', { name: 'Find your organization' })).toHaveValue('oxnard');
  });

  it('lists up to ten matches with name, city, EIN and a Claim button, or Claimed and Dispute', async () => {
    await renderPage('food');
    expect(findOrganizationsByNameOrEin).toHaveBeenCalledWith('food', 10);

    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('Ventura Food Share')).toBeInTheDocument();
    expect(within(rows[0]).getByText('77-0000001')).toBeInTheDocument();
    expect(rows[0].querySelector('.t-body-sm')).toHaveTextContent(/^Ventura\b.*EIN 77-0000001$/);
    expect(within(rows[0]).getByRole('link', { name: 'Claim Ventura Food Share' })).toHaveAttribute(
      'href',
      '/claim/ventura-food-share-ventura',
    );

    expect(within(rows[1]).getByText('Claimed')).toBeInTheDocument();
    expect(within(rows[1]).queryByRole('link', { name: /^Claim / })).not.toBeInTheDocument();
    // A claimed profile still leads to its claim page, where a claim goes to an admin as a dispute.
    expect(
      within(rows[1]).getByRole('link', { name: 'Dispute the claim on Oxnard Food Pantry' }),
    ).toHaveAttribute('href', '/claim/oxnard-food-pantry-oxnard');
  });

  it('shows an empty state in voice when nothing matches', async () => {
    findOrganizationsByNameOrEin.mockResolvedValue([]);
    await renderPage('zzzz');
    expect(screen.getByRole('heading', { name: 'No organizations match' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Browse the Directory' })).toHaveAttribute(
      'href',
      '/directory',
    );
  });

  it('asks for two characters before searching', async () => {
    await renderPage('x');
    expect(screen.getByText(/at least two letters or digits/)).toBeInTheDocument();
    expect(findOrganizationsByNameOrEin).not.toHaveBeenCalled();
  });

  it('has a title and description', () => {
    expect(metadata.title).toBe('Claim your profile');
    expect(metadata.description).toBeTruthy();
  });
});
