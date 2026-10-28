/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The page imports Container and Section through the site barrel, which reaches the server-only
// account link in the header.
vi.mock('server-only', () => ({}));

import StyleguidePage from './page';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

function block(name: string): HTMLElement {
  const heading = screen.getByRole('heading', { level: 2, name });
  const section = heading.closest('section');
  if (!section) throw new Error(`No section for ${name}`);
  return section;
}

describe('StyleguidePage', () => {
  it('shows a Button that opens an outside page in a new tab', () => {
    render(<StyleguidePage />);
    const link = within(block('Button')).getByRole('link', {
      // Testing Library trims the sr-only text, which a browser reads after a space.
      name: /^Check exempt status\s*\(opens in a new tab\)$/,
    });
    expect(link).toHaveAttribute('href', 'https://apps.irs.gov/app/eos/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener');
  });

  it('shows filter chips on the chip list, once with their touch targets drawn', () => {
    render(<StyleguidePage />);
    const lists = within(block('Tag')).getAllByRole('list');
    expect(lists).toHaveLength(2);
    for (const list of lists) expect(list).toHaveClass('vcn-chips');
    expect(lists[1]).toHaveAccessibleName('Cause area, touch targets shown');
    expect(lists[1]?.parentElement).toHaveClass('w-[var(--card-min)]');
  });

  it('shows a SearchField with an error', () => {
    render(<StyleguidePage />);
    const input = within(block('SearchField')).getByRole('searchbox', {
      name: 'Find your organization',
    });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(
      'Search by name or by the nine-digit EIN, then choose your organization. Choose your organization from the results.',
    );
  });

  it('shows a Verified and Featured OrgCard at the narrowest card width', () => {
    render(<StyleguidePage />);
    const narrow = within(block('OrgCard'))
      .getByRole('heading', { level: 3, name: 'Verified and Featured at the narrowest width' })
      .closest('.vcn-col');
    const frame = narrow?.querySelector('.w-\\[var\\(--card-min\\)\\]');
    expect(frame).not.toBeNull();
    const card = frame?.querySelector('.vcn-org');
    expect(card).toHaveClass('vcn-org-featured');
    expect(card?.querySelector('.vcn-org-head')).toHaveClass('vcn-org-head-wrap');
    expect(within(card as HTMLElement).getByText('Verified')).toHaveClass('vcn-tag-kelp');
    expect(within(card as HTMLElement).getByText('Featured')).toHaveClass('vcn-tag-gold');
  });

  it('has one h1', () => {
    render(<StyleguidePage />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
});
