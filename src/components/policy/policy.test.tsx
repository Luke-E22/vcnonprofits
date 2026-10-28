/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  deadlineLabel,
  hasConfirmMarker,
  hasPlaceholder,
  PolicyTags,
  PositionCard,
  positionHref,
  SignOnPanel,
  signOnLine,
  unlistedSignOnLine,
  type SignOnAction,
  type SignOnViewer,
} from '@/components/policy';

afterEach(cleanup);

const noopAction: SignOnAction = vi.fn(async () => ({ status: 'idle' as const }));

describe('policy format helpers', () => {
  it('words the sign-on count', () => {
    expect(signOnLine(0)).toBe('No organization has signed yet.');
    expect(signOnLine(1)).toBe('Signed by 1 organization');
    expect(signOnLine(2)).toBe('Signed by 2 organizations');
    expect(signOnLine(1250)).toBe('Signed by 1,250 organizations');
  });

  it('says why the list of signers is shorter than the count, and nothing when it is not', () => {
    expect(unlistedSignOnLine(2, 2)).toBeNull();
    expect(unlistedSignOnLine(0, 0)).toBeNull();
    expect(unlistedSignOnLine(1, 2)).toBeNull();
    expect(unlistedSignOnLine(3, 2)).toBe(
      '1 signing organization is not listed because its profile is not public.',
    );
    expect(unlistedSignOnLine(1252, 2)).toBe(
      '1,250 signing organizations are not listed because their profiles are not public.',
    );
  });

  it('labels a deadline with the card date and nothing without one', () => {
    expect(deadlineLabel('2026-10-24')).toBe('Deadline Oct 24, 2026');
    expect(deadlineLabel(null)).toBeNull();
    expect(deadlineLabel('')).toBeNull();
  });

  it('finds the seed placeholder and confirm markers', () => {
    expect(hasPlaceholder('> [PLACEHOLDER, CONFIRM with Luke: figures]')).toBe(true);
    expect(hasPlaceholder('Finished evidence.')).toBe(false);
    expect(hasPlaceholder(null)).toBe(false);
    expect(hasConfirmMarker('for [CONFIRM service lines]')).toBe(true);
    expect(hasConfirmMarker('for mental health services')).toBe(false);
  });

  it('links a position to its page under /about/policy', () => {
    expect(positionHref('fund-the-work')).toBe('/about/policy/fund-the-work');
  });
});

describe('PolicyTags', () => {
  it('shows the gold Draft Tag, the kelp Adopted Tag and the gold deadline', () => {
    const { rerender, container } = render(<PolicyTags status="draft" deadline="2026-10-24" />);
    expect(screen.getByText('Draft')).toHaveClass('vcn-tag-gold');
    expect(screen.getByText('Deadline Oct 24, 2026')).toHaveClass('vcn-tag-gold');
    rerender(<PolicyTags status="adopted" deadline={null} />);
    expect(screen.getByText('Adopted')).toHaveClass('vcn-tag-kelp');
    expect(screen.getByText('Adopted').querySelector('svg')).not.toBeNull();
    rerender(<PolicyTags status="published" deadline={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('PositionCard', () => {
  it('links the whole card to the position with its summary, Tags and count', () => {
    render(
      <PositionCard
        position={{
          slug: 'fund-the-work',
          title: 'Fund the work',
          summary: 'One line.',
          status: 'published',
          deadline: '2026-12-01',
          signOnCount: 3,
        }}
      />,
    );
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', '/about/policy/fund-the-work');
    expect(within(link).getByRole('heading', { level: 3, name: 'Fund the work' })).toBeVisible();
    expect(within(link).getByText('One line.')).toBeInTheDocument();
    expect(within(link).getByText('Signed by 3 organizations')).toBeInTheDocument();
    expect(within(link).getByText('Deadline Dec 1, 2026')).toHaveClass('vcn-tag-gold');
    expect(within(link).queryByText('Draft')).toBeNull();
  });
});

describe('SignOnPanel', () => {
  const organizations = [
    { name: 'Startup Ventura', city: 'Ventura', slug: 'startup-ventura-ventura' },
    {
      name: 'New West Symphony Association',
      city: null,
      slug: 'new-west-symphony-association-thousand-oaks',
    },
  ];

  function renderPanel(viewer: SignOnViewer, count = organizations.length) {
    return render(
      <SignOnPanel
        slug="fund-the-work"
        count={count}
        organizations={count ? organizations : []}
        viewer={viewer}
        action={noopAction}
      />,
    );
  }

  it('shows the count and links every signed organization to its profile with its city', () => {
    renderPanel({ kind: 'visitor' });
    const panel = screen.getByRole('complementary', { name: 'Sign-ons' });
    expect(within(panel).getByText('Signed by 2 organizations')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'Startup Ventura' })).toHaveAttribute(
      'href',
      '/directory/startup-ventura-ventura',
    );
    expect(within(panel).getByText('Ventura')).toBeInTheDocument();
    expect(
      within(panel).getByRole('link', { name: 'New West Symphony Association' }),
    ).toHaveAttribute('href', '/directory/new-west-symphony-association-thousand-oaks');
  });

  it('links only the organizations the data layer lists and explains a signature it left out', () => {
    // The data layer counts a sign-on from a profile that is no longer public (revoked, or hidden
    // or merged by an admin) and leaves it off the list, so the panel never links to it.
    render(
      <SignOnPanel
        slug="fund-the-work"
        count={3}
        organizations={organizations}
        viewer={{ kind: 'visitor' }}
        action={noopAction}
      />,
    );
    const panel = screen.getByRole('complementary', { name: 'Sign-ons' });
    expect(within(panel).getByText('Signed by 3 organizations')).toBeInTheDocument();
    const profileLinks = within(panel)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
      .filter((href) => href?.startsWith('/directory/'));
    expect(profileLinks).toEqual([
      '/directory/startup-ventura-ventura',
      '/directory/new-west-symphony-association-thousand-oaks',
    ]);
    const note = within(panel).getByText(
      '1 signing organization is not listed because its profile is not public.',
    );
    expect(note).toHaveClass('t-body-sm', 'text-ink-muted');
    const list = within(panel).getByRole('list');
    expect(list.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('explains the count when no signing organization has a public profile', () => {
    render(
      <SignOnPanel
        slug="fund-the-work"
        count={2}
        organizations={[]}
        viewer={{ kind: 'visitor' }}
        action={noopAction}
      />,
    );
    const panel = screen.getByRole('complementary', { name: 'Sign-ons' });
    expect(within(panel).getByText('Signed by 2 organizations')).toBeInTheDocument();
    expect(within(panel).queryByRole('list')).toBeNull();
    expect(
      within(panel).getByText(
        '2 signing organizations are not listed because their profiles are not public.',
      ),
    ).toBeInTheDocument();
  });

  it('adds no note when every signing organization is listed', () => {
    renderPanel({ kind: 'visitor' });
    expect(screen.queryByText(/not listed because/)).toBeNull();
  });

  it('puts the ask before the list of organizations that signed', () => {
    renderPanel({ kind: 'member', orgName: 'Food Share', signed: false });
    const panel = screen.getByRole('complementary', { name: 'Sign-ons' });
    const button = within(panel).getByRole('button', { name: 'Sign on' });
    const list = within(panel).getByRole('list');
    expect(button.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('asks everyone but a verified member to claim their profile, preview mode included', () => {
    for (const viewer of [{ kind: 'visitor' }, { kind: 'preview' }] as SignOnViewer[]) {
      const { unmount } = renderPanel(viewer, 0);
      expect(screen.getByText('Claim your profile to sign on.')).toBeInTheDocument();
      const claim = screen.getByRole('link', { name: 'Find your organization' });
      expect(claim).toHaveAttribute('href', '/claim');
      expect(claim).toHaveClass('vcn-btn-secondary');
      expect(screen.queryByRole('button', { name: 'Sign on' })).toBeNull();
      expect(screen.getByText('No organization has signed yet.')).toBeInTheDocument();
      unmount();
    }
  });

  it('gives a verified member a primary Sign on submit button', () => {
    renderPanel({ kind: 'member', orgName: 'Food Share', signed: false });
    const button = screen.getByRole('button', { name: 'Sign on' });
    expect(button).toHaveAttribute('type', 'submit');
    expect(button).toHaveClass('vcn-btn-primary');
    const form = button.closest('form') as HTMLFormElement;
    expect(form.querySelector('input[name="slug"]')).toHaveValue('fund-the-work');
    expect(screen.getByText('Sign for Food Share.')).toBeInTheDocument();
    expect(screen.queryByText('Claim your profile to sign on.')).toBeNull();
  });

  it('shows Signed with the check once the member organization has signed', () => {
    renderPanel({ kind: 'member', orgName: 'Food Share', signed: true });
    const signed = screen.getByText('Signed');
    expect(signed).toHaveClass('vcn-tag-kelp');
    expect(signed.querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign on' })).toBeNull();
    expect(screen.getByText('Food Share has signed this position.')).toBeInTheDocument();
  });
});
