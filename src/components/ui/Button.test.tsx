/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ButtonProps as KitButtonProps } from '../../../design/components';
import { Button } from '@/components/ui';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

// next/link renders a plain anchor in jsdom, so the mock marks every anchor it renders. A link
// that carries the marker went through next/link; one without it is a plain <a>.
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ href, ...rest }: { href: string } & Record<string, unknown>) =>
      createElement('a', { ...rest, href, 'data-next-link': '' }),
  };
});

describe('Button links', () => {
  it('renders a same-site path through next/link and passes target through', () => {
    render(
      <>
        <Button href="/news/feed.xml" target="_blank" variant="quiet">
          Subscribe by RSS
        </Button>
        <Button href="/directory" variant="quiet">
          Browse the directory
        </Button>
      </>,
    );
    const feed = screen.getByRole('link', { name: 'Subscribe by RSS' });
    expect(feed).toHaveAttribute('data-next-link');
    expect(feed).toHaveAttribute('href', '/news/feed.xml');
    expect(feed).toHaveAttribute('target', '_blank');
    expect(feed).toHaveAttribute('rel', 'noopener');
    const directory = screen.getByRole('link', { name: 'Browse the directory' });
    expect(directory).toHaveAttribute('data-next-link');
    expect(directory).not.toHaveAttribute('target');
    expect(directory).not.toHaveAttribute('rel');
  });

  it('renders an outside URL, a protocol-relative URL and a hash as a plain anchor', () => {
    render(
      <>
        <Button href="https://apps.irs.gov/app/eos/">Check exempt status</Button>
        <Button href="//example.org/donate">Donate</Button>
        <Button href="#sign-on">Sign on</Button>
      </>,
    );
    for (const name of ['Check exempt status', 'Donate', 'Sign on']) {
      expect(screen.getByRole('link', { name })).not.toHaveAttribute('data-next-link');
    }
  });

  it('puts target and rel on an external link', () => {
    render(
      <Button
        variant="secondary"
        href="https://apps.irs.gov/app/eos/"
        target="_blank"
        rel="noopener noreferrer"
      >
        Check exempt status
      </Button>,
    );
    const link = screen.getByRole('link', { name: 'Check exempt status' });
    expect(link).not.toHaveAttribute('data-next-link');
    expect(link).toHaveAttribute('href', 'https://apps.irs.gov/app/eos/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('adds rel noopener to a new tab link that names no rel', () => {
    render(
      <Button href="https://example.org/donate" target="_blank">
        Donate
      </Button>,
    );
    expect(screen.getByRole('link', { name: 'Donate' })).toHaveAttribute('rel', 'noopener');
  });

  it('drops href, target and rel from a disabled link, same-site or outside', () => {
    render(
      <>
        <Button href="https://example.org" target="_blank" rel="noopener" disabled>
          Opening
        </Button>
        <Button href="/news/feed.xml" target="_blank" disabled>
          Subscribing
        </Button>
      </>,
    );
    for (const label of ['Opening', 'Subscribing']) {
      const anchor = screen.getByText(label);
      expect(anchor.tagName).toBe('A');
      expect(anchor).not.toHaveAttribute('data-next-link');
      expect(anchor).not.toHaveAttribute('href');
      expect(anchor).not.toHaveAttribute('target');
      expect(anchor).not.toHaveAttribute('rel');
      expect(anchor).toHaveAttribute('aria-disabled', 'true');
    }
  });

  it('accepts target only beside href and drops rel from a button', () => {
    // @ts-expect-error target means nothing on a button, so the type refuses it without href.
    const refused = <Button target="_blank">Save</Button>;
    render(
      <>
        {refused}
        <Button rel="noopener">Cancel</Button>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('target');
    expect(screen.getByRole('button', { name: 'Cancel' })).not.toHaveAttribute('rel');
  });
});

describe('Button props from the kit', () => {
  it('accepts a props object typed with the kit ButtonProps', () => {
    // This compiles only while the kit's shape (href?: string) still spreads into Button.
    function KitButton(props: KitButtonProps) {
      return <Button {...props} />;
    }
    render(
      <>
        <KitButton href="/match" variant="secondary">
          Take the quiz
        </KitButton>
        <KitButton type="submit">Save</KitButton>
      </>,
    );
    expect(screen.getByRole('link', { name: 'Take the quiz' })).toHaveAttribute('href', '/match');
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('type', 'submit');
  });

  it('takes an href that may be undefined, but not beside target, until it is narrowed', () => {
    function MaybeLink({ href, newTab }: { href?: string; newTab?: boolean }) {
      if (newTab && href !== undefined) {
        return (
          <Button href={href} target="_blank">
            Website
          </Button>
        );
      }
      // @ts-expect-error target is accepted only beside an href typed string.
      const unnarrowed = <Button href={href} target="_blank" />;
      void unnarrowed;
      return <Button href={href}>Website</Button>;
    }
    render(
      <>
        <MaybeLink href="https://example.org" newTab />
        <MaybeLink />
      </>,
    );
    expect(screen.getByRole('link', { name: 'Website' })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('button', { name: 'Website' })).toHaveAttribute('type', 'button');
  });
});
