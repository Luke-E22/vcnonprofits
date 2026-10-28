/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// @/components/site reaches a server-only module through the header; the page itself does not.
vi.mock('server-only', () => ({}));

import TermsPage, { metadata } from './page';

afterEach(cleanup);

describe('terms page', () => {
  it('is noindex while the text is a placeholder and has a title and description', () => {
    expect(metadata.title).toBe('Terms');
    expect(metadata.description).toBeTruthy();
    expect(metadata.robots).toMatchObject({ index: false });
  });

  it('opens with the gold draft placeholder notice under the one h1', () => {
    render(<TermsPage />);
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual([
      'Terms',
    ]);
    const notice = screen
      .getByText('This page is a draft. Its final text is being prepared.')
      .closest('.vcn-notice');
    expect(notice).toHaveClass('vcn-notice-gold');
  });

  it('keeps internal markers, SPEC references and names off the public page', () => {
    render(<TermsPage />);
    const text = document.body.textContent ?? '';
    expect(text).not.toContain('CONFIRM');
    expect(text).not.toContain('SPEC');
    expect(text).not.toContain('Luke');
  });

  it('says the site never processes donations and leaves fees and lobbying blank pending the entity type', () => {
    render(<TermsPage />);
    expect(screen.getByText(/never processes donations/)).toBeInTheDocument();
    for (const name of ['Membership fees', 'Lobbying']) {
      const section = screen.getByRole('region', { name });
      const body = within(section).getByText('This section has not been written yet.');
      expect(body).toHaveClass('text-ink-muted');
    }
  });

  it('makes no deductibility or tax status claim', () => {
    render(<TermsPage />);
    const text = (document.body.textContent ?? '').toLowerCase();
    expect(text).not.toContain('deductible');
    expect(text).not.toContain('501(c)');
  });
});
