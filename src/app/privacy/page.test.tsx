/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// @/components/site reaches a server-only module through the header; the page itself does not.
vi.mock('server-only', () => ({}));

import PrivacyPage, { metadata } from './page';

afterEach(cleanup);

describe('privacy page', () => {
  it('is noindex while the text is a placeholder and has a title and description', () => {
    expect(metadata.title).toBe('Privacy');
    expect(metadata.description).toBeTruthy();
    expect(metadata.robots).toMatchObject({ index: false });
  });

  it('opens with the gold draft placeholder notice under the one h1', () => {
    render(<PrivacyPage />);
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual([
      'Privacy',
    ]);
    const notice = screen
      .getByText('This page is a draft. Its final text is being prepared.')
      .closest('.vcn-notice');
    expect(notice).toHaveClass('vcn-notice-gold');
  });

  it('keeps internal markers, SPEC references and names off the public page', () => {
    render(<PrivacyPage />);
    const text = document.body.textContent ?? '';
    expect(text).not.toContain('CONFIRM');
    expect(text).not.toContain('SPEC');
    expect(text).not.toContain('Luke');
  });

  it('has the skeleton headings with plain sentences about what the code does', () => {
    render(<PrivacyPage />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'What we collect',
      'How we use it',
      'Your choices',
      'Contact',
    ]);
    const text = document.body.textContent ?? '';
    expect(text).toContain('only if you ask to have your results emailed to you');
    expect(text).toContain(
      'We use a donor email address only to send the results that donor asked for.',
    );
    expect(text).toContain('any document you upload to verify the claim');
    expect(text).toContain('If you sign in, we keep the email address you sign in with.');
    expect(text).toContain(
      'If you join the Featured waitlist, we keep the email address you give and the cause area you chose.',
    );
    expect(text).toContain(
      'When an organization signs a Policy Agenda position, its name and city appear on that position while its profile is public.',
    );
    expect(text).toContain('We use the email address you sign in with to sign you in');
    expect(text).toContain('only the person who uploaded it and the people who review claims');
    expect(text).toContain('profile details, logo and News stories');
    expect(text).toContain('You pay for membership through Stripe');
    expect(text).toContain('Vercel Analytics');
    expect(text).toContain('no third-party cross-site cookies');
    expect(text).toContain('Contact details are being finalized.');
  });

  it('makes no deductibility or tax status claim', () => {
    render(<PrivacyPage />);
    const text = (document.body.textContent ?? '').toLowerCase();
    expect(text).not.toContain('deductible');
    expect(text).not.toContain('501(c)');
  });
});
