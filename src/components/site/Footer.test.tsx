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
    expect(credit.closest('p')).toHaveTextContent('Website by Luke Erickson');
  });

  it('keeps the theme toggle in the bottom row beside the credit', () => {
    render(<Footer />);
    const credit = screen.getByRole('link', { name: 'Luke Erickson' });
    const row = credit.closest('p')?.parentElement;
    expect(row?.querySelector('[role="group"]')).not.toBeNull();
  });
});
