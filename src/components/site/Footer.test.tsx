// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Footer } from './Footer';

afterEach(cleanup);

describe('Footer', () => {
  it('credits the site to Luke Erickson with a nofollow link to lukeerickson.com', () => {
    render(<Footer />);
    const credit = screen.getByRole('link', { name: 'Luke Erickson' });
    expect(credit).toHaveAttribute('href', 'https://lukeerickson.com/');
    // A sitewide template link: the followed link is the founder line on /about.
    expect(credit).toHaveAttribute('rel', 'nofollow');
    expect(credit.closest('p')).toHaveTextContent(
      /^Website by Luke Erickson via The Website Grant$/,
    );
  });

  it('credits The Website Grant with a followed link to thewebsitegrant.com', () => {
    render(<Footer />);
    const grant = screen.getByRole('link', { name: 'The Website Grant' });
    expect(grant).toHaveAttribute('href', 'https://thewebsitegrant.com');
    expect(grant).not.toHaveAttribute('rel');
    // The same line, and the same look, as the Luke Erickson link.
    const luke = screen.getByRole('link', { name: 'Luke Erickson' });
    expect(grant.closest('p')).toBe(luke.closest('p'));
    expect(grant).toHaveAttribute('class', luke.getAttribute('class'));
  });

  it('keeps the theme toggle in the bottom row beside the credit', () => {
    render(<Footer />);
    const credit = screen.getByRole('link', { name: 'Luke Erickson' });
    const row = credit.closest('p')?.parentElement;
    expect(row?.querySelector('[role="group"]')).not.toBeNull();
  });
});
