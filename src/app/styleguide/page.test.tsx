/**
 * @vitest-environment jsdom
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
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

  it('shows link Buttons inside running text, which the prose link rule leaves alone', () => {
    const { container } = render(<StyleguidePage />);
    const sample = container.querySelector('#sg-button-prose');
    expect(sample).not.toBeNull();
    const prose = sample?.querySelector('.vcn-prose') as HTMLElement;
    expect(within(prose).getByRole('link', { name: 'Directory' })).not.toHaveClass('vcn-btn');
    for (const name of ['Claim your profile', 'Join the coalition']) {
      expect(within(prose).getByRole('link', { name })).toHaveClass('vcn-btn');
    }
    // The running-text rule skips .vcn-btn, so the Buttons keep their own colors and no underline.
    const globals = readFileSync(path.resolve(__dirname, '../globals.css'), 'utf8');
    expect(globals).toMatch(/\.vcn-prose a:not\(\.vcn-btn\) \{[^}]*color: var\(--link\);/);
    expect(globals).not.toMatch(/\.vcn-prose a\s*[{,]/);
  });

  it('shows the Directory empty state in the words SPEC 5.4 gives it', () => {
    render(<StyleguidePage />);
    const content = block('Content');
    expect(
      within(content).getByRole('heading', { level: 2, name: 'No organizations match' }),
    ).toBeInTheDocument();
    expect(within(content).getByText('Try a wider search or a different city.')).toHaveClass(
      'vcn-prose',
    );
    expect(within(content).queryByText(/every nonprofit/i)).toBeNull();
  });

  it('has one h1', () => {
    render(<StyleguidePage />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
});
