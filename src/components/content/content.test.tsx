/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EmptyState, Markdown, PageHeader, Pagination, pageItems } from '@/components/content';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

describe('Markdown', () => {
  it('demotes every heading one level so the page keeps its one h1', () => {
    render(<Markdown>{'# Our mission\n\n## Where we work\n\nText.'}</Markdown>);
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Our mission' })).toHaveClass(
      't-heading-2',
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Where we work' })).toHaveClass(
      't-heading-3',
    );
  });

  it('opens external links in a new tab with rel noopener and leaves internal links plain', () => {
    render(
      <Markdown>
        {'See the [Directory](/directory) or the [IRS](https://apps.irs.gov/app/eos/).'}
      </Markdown>,
    );
    const internal = screen.getByRole('link', { name: 'Directory' });
    expect(internal).toHaveAttribute('href', '/directory');
    expect(internal).not.toHaveAttribute('target');
    expect(internal).not.toHaveAttribute('rel');
    const external = screen.getByRole('link', { name: /^IRS/ });
    expect(external).toHaveAttribute('target', '_blank');
    expect(external).toHaveAttribute('rel', 'noopener noreferrer');
    // The separating space sits inside the hidden text, so no underlined gap shows after the link.
    // jsdom's name computation drops it; a browser reads "IRS (opens in a new tab)".
    expect(external).toHaveTextContent('IRS (opens in a new tab)');
    expect(external).toHaveAccessibleName(/^IRS ?\(opens in a new tab\)$/);
    expect(screen.getByText('(opens in a new tab)')).toHaveClass('sr-only');
  });

  it('says only the external link opens in a new tab', () => {
    render(
      <Markdown>
        {
          'See the [Directory](/directory), [contact us](mailto:hello@example.org) or [the IRS](//apps.irs.gov/).'
        }
      </Markdown>,
    );
    expect(screen.getByRole('link', { name: 'Directory' })).toHaveAccessibleName('Directory');
    expect(screen.getByRole('link', { name: 'contact us' })).not.toHaveAttribute('target');
    expect(screen.getByRole('link', { name: /^the IRS ?\(opens in a new tab\)$/ })).toHaveAttribute(
      'target',
      '_blank',
    );
    expect(screen.getAllByText('(opens in a new tab)')).toHaveLength(1);
  });

  it('does not render raw HTML as HTML', () => {
    const { container } = render(
      <Markdown>{'<script>window.x = 1</script>\n\nSome <b>bold</b> text.'}</Markdown>,
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container).toHaveTextContent('Some bold text.');
    expect(container).not.toHaveTextContent('window.x');
  });

  it('drops images by default and renders them when allowed', () => {
    const source = 'Before ![The harbor at dusk](/harbor.jpg) after.';
    const { rerender } = render(<Markdown>{source}</Markdown>);
    expect(screen.queryByRole('img')).toBeNull();
    rerender(<Markdown allowImages>{source}</Markdown>);
    expect(screen.getByRole('img', { name: 'The harbor at dusk' })).toHaveAttribute(
      'src',
      '/harbor.jpg',
    );
  });

  it('renders GitHub flavored tables and wraps everything in the prose column', () => {
    const { container } = render(
      <Markdown>{'| City | Count |\n| --- | --- |\n| Ojai | 12 |'}</Markdown>,
    );
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass('vcn-prose', 'vcn-markdown');
  });
});

describe('Pagination', () => {
  const hrefFor = (page: number) => `/directory?page=${page}`;

  it('marks the current page and links previous and next around it', () => {
    render(<Pagination page={3} totalPages={12} hrefFor={hrefFor} />);
    expect(screen.getByRole('navigation', { name: 'Pages' })).toBeInTheDocument();
    const current = screen.getByRole('link', { name: '3' });
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(current).toHaveAttribute('href', '/directory?page=3');
    expect(screen.getByRole('link', { name: '4' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: 'Previous' })).toHaveAttribute(
      'href',
      '/directory?page=2',
    );
    expect(screen.getByRole('link', { name: 'Next' })).toHaveAttribute('href', '/directory?page=4');
  });

  it('hides previous on the first page and next on the last', () => {
    const { rerender } = render(<Pagination page={1} totalPages={12} hrefFor={hrefFor} />);
    expect(screen.queryByRole('link', { name: 'Previous' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Next' })).toBeInTheDocument();
    rerender(<Pagination page={12} totalPages={12} hrefFor={hrefFor} />);
    expect(screen.getByRole('link', { name: 'Previous' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Next' })).toBeNull();
  });

  it('keeps at most seven numbered links and always shows the first and last page', () => {
    for (const page of [1, 4, 5, 6, 40, 96, 100]) {
      const { unmount } = render(<Pagination page={page} totalPages={100} hrefFor={hrefFor} />);
      const numbered = screen
        .getAllByRole('link')
        .filter((link) => /^\d+$/.test(link.textContent ?? ''));
      expect(numbered.length).toBeLessThanOrEqual(7);
      expect(screen.getByRole('link', { name: '1' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: '100' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: String(page) })).toHaveAttribute(
        'aria-current',
        'page',
      );
      unmount();
    }
    expect(pageItems(3, 12)).toEqual([1, 2, 3, 4, 5, 'gap', 12]);
    expect(pageItems(6, 12)).toEqual([1, 'gap', 5, 6, 7, 'gap', 12]);
    expect(pageItems(10, 12)).toEqual([1, 'gap', 8, 9, 10, 11, 12]);
    expect(pageItems(2, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it('renders nothing for a single page', () => {
    const { container } = render(<Pagination page={1} totalPages={1} hrefFor={hrefFor} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('PageHeader', () => {
  it('renders the eyebrow, the one h1 in display and the lead', () => {
    render(
      <PageHeader eyebrow="Policy Agenda" title="Positions" lead="What we ask for, and why." />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Positions' })).toHaveClass('t-display');
    expect(screen.getByText('Policy Agenda')).toHaveClass('t-label');
    expect(screen.getByText('What we ask for, and why.')).toHaveClass('t-lead', 'vcn-prose');
  });
});

describe('EmptyState', () => {
  it('renders the heading, the body and the action link', () => {
    render(
      <EmptyState
        title="No organizations match"
        body="Try fewer filters or another city."
        action={{ label: 'Clear filters', href: '/directory' }}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'No organizations match' })).toHaveClass(
      't-heading-2',
    );
    expect(screen.getByText('Try fewer filters or another city.')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Clear filters' });
    expect(link).toHaveAttribute('href', '/directory');
    expect(link).toHaveClass('vcn-btn-secondary');
  });

  it('renders no link without an action', () => {
    render(<EmptyState title="Nothing here yet" body="Check back after the next import." />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
