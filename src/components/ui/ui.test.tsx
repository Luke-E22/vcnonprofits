/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Button, NewsItem, OrgCard, QuizOption, SearchField, Stat, Tag } from '@/components/ui';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

// Vitest loads no CSS, so the rules the components rely on are read from ui.css as text.
const UI_CSS = readFileSync(path.resolve(__dirname, 'ui.css'), 'utf8');

/** The declarations of the first rule whose selector list is exactly this selector. */
function cssRule(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, (char) => `\\${char}`);
  const match = new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(UI_CSS);
  if (!match) throw new Error(`No rule for ${selector} in ui.css`);
  const declarations: Record<string, string> = {};
  for (const line of (match[1] ?? '').split(';')) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    declarations[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return declarations;
}

describe('Button', () => {
  it('renders an anchor when href is given', () => {
    render(<Button href="/match">Take the quiz</Button>);
    const link = screen.getByRole('link', { name: 'Take the quiz' });
    expect(link).toHaveAttribute('href', '/match');
    expect(link).toHaveClass('vcn-btn', 'vcn-btn-primary');
  });

  it('renders a button with type button by default and forwards other props', () => {
    render(
      <Button variant="secondary" size="lg" data-testid="claim">
        Claim your profile
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Claim your profile' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('data-testid', 'claim');
    expect(button).toHaveClass('vcn-btn-secondary', 'vcn-btn-lg');
  });

  it('drops the href and sets aria-disabled on a disabled anchor', () => {
    render(
      <Button href="/match" disabled>
        Submitting
      </Button>,
    );
    const anchor = screen.getByText('Submitting');
    expect(anchor.tagName).toBe('A');
    expect(anchor).not.toHaveAttribute('href');
    expect(anchor).toHaveAttribute('aria-disabled', 'true');
  });

  it('puts the arrow after the label and the check before it', () => {
    const { container } = render(
      <>
        <Button icon="arrow">Find your match</Button>
        <Button icon="check">Signed</Button>
      </>,
    );
    const [arrow, check] = Array.from(container.querySelectorAll('button'));
    expect(arrow.lastElementChild?.tagName.toLowerCase()).toBe('svg');
    expect(check.firstElementChild?.tagName.toLowerCase()).toBe('svg');
  });
});

// The Button link tests (target, rel and next/link) are in Button.test.tsx, which mocks next/link.

describe('Tag', () => {
  it('renders a span by default', () => {
    render(<Tag tone="gold">Featured</Tag>);
    const tag = screen.getByText('Featured');
    expect(tag.tagName).toBe('SPAN');
    expect(tag).toHaveClass('vcn-tag', 'vcn-tag-gold');
  });

  it('renders a button with aria-pressed when onClick is given', async () => {
    const onClick = vi.fn();
    render(
      <Tag onClick={onClick} pressed>
        Environment
      </Tag>,
    );
    const chip = screen.getByRole('button', { name: 'Environment', pressed: true });
    expect(chip).toHaveAttribute('type', 'button');
    await userEvent.click(chip);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('filter chip touch target', () => {
  it('extends a chip button to 44px with an invisible pseudo element that takes no space', () => {
    expect(cssRule('button.vcn-tag')).toMatchObject({ position: 'relative' });
    expect(cssRule('button.vcn-tag::before')).toEqual({
      content: "''",
      position: 'absolute',
      'inset-inline': '0',
      top: 'calc((100% - 44px) / 2)',
      bottom: 'calc((100% - 44px) / 2)',
    });
  });

  it('spaces rows of chips so two extensions never overlap', () => {
    // A chip is 26px tall (18px line and space-1 above and below), so each extension adds 9px.
    const tag = cssRule('.vcn-tag');
    expect(tag['line-height']).toBe('18px');
    expect(tag.padding).toBe('var(--space-1) var(--space-3)');
    const chips = cssRule('.vcn-chips');
    expect(chips.gap).toBe('var(--space-5) var(--space-2)');
    expect(chips['flex-wrap']).toBe('wrap');
    // space-5 is 24px, wider than the 18px two extensions need.
    const tokens = readFileSync(path.resolve(__dirname, '../../design/tokens.css'), 'utf8');
    expect(tokens).toMatch(/--space-5:\s*24px;/);
    expect(tokens).toMatch(/--space-1:\s*4px;/);
  });

  it('renders a chip as a pressed button inside a chip list', () => {
    render(
      <ul className="vcn-chips">
        <li>
          <Tag tone="pacific" pressed onClick={() => {}}>
            Ojai
          </Tag>
        </li>
      </ul>,
    );
    const chip = screen.getByRole('button', { name: 'Ojai', pressed: true });
    expect(chip).toHaveClass('vcn-tag', 'vcn-tag-pacific');
    expect(chip.closest('ul')).toHaveClass('vcn-chips');
  });
});

describe('SearchField', () => {
  it('has a visible label and links its hint through aria-describedby', () => {
    render(
      <SearchField
        id="find"
        label="Find a nonprofit"
        hint='Try "food", "Ojai" or an EIN.'
        defaultValue=""
      />,
    );
    const input = screen.getByRole('searchbox', { name: 'Find a nonprofit' });
    expect(input).toHaveAttribute('type', 'search');
    expect(input).toHaveAttribute('aria-describedby', 'find-hint');
    expect(input).toHaveAccessibleDescription('Try "food", "Ojai" or an EIN.');
    expect(screen.getByText('Find a nonprofit').tagName).toBe('LABEL');
  });
});

describe('SearchField form props and error', () => {
  it('submits under its name and passes autoComplete, required and form to the input', () => {
    render(
      <>
        <form id="claim-form" />
        <SearchField
          id="claim-search"
          label="Find your organization"
          name="q"
          autoComplete="off"
          required
          form="claim-form"
          defaultValue="food"
        />
      </>,
    );
    const input = screen.getByRole('searchbox', { name: 'Find your organization' });
    expect(input).toHaveAttribute('name', 'q');
    expect(input).toHaveAttribute('autocomplete', 'off');
    expect(input).toBeRequired();
    expect(input).toHaveAttribute('form', 'claim-form');
    expect(new FormData(document.getElementById('claim-form') as HTMLFormElement).get('q')).toBe(
      'food',
    );
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).not.toHaveAttribute('aria-describedby');
  });

  it('shows an error like FieldError, sets aria-invalid and links it after the hint', () => {
    render(
      <SearchField
        id="org-search"
        label="Find your organization"
        hint="Search by name or EIN."
        error="Choose your organization from the results."
        defaultValue=""
      />,
    );
    const input = screen.getByRole('searchbox', { name: 'Find your organization' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'org-search-hint org-search-error');
    expect(input).toHaveAccessibleDescription(
      'Search by name or EIN. Choose your organization from the results.',
    );
    const error = screen.getByText('Choose your organization from the results.').closest('p');
    expect(error).toHaveAttribute('id', 'org-search-error');
    expect(error).toHaveClass('vcn-form-error');
    expect(error?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(cssRule(".vcn-field-input[aria-invalid='true']")).toEqual({
      'border-color': 'var(--alert)',
    });
  });

  it('keeps an aria-describedby it is given ahead of its own ids', () => {
    render(
      <>
        <p id="search-status">Three organizations found.</p>
        <SearchField
          id="org-search"
          label="Find your organization"
          hint="Search by name or EIN."
          error="Choose one."
          aria-describedby="search-status"
          defaultValue=""
        />
      </>,
    );
    expect(screen.getByRole('searchbox')).toHaveAttribute(
      'aria-describedby',
      'search-status org-search-hint org-search-error',
    );
  });

  it('drops the error line and aria-invalid when the error is null', () => {
    render(<SearchField id="find" label="Find a nonprofit" error={null} defaultValue="" />);
    const input = screen.getByRole('searchbox', { name: 'Find a nonprofit' });
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).not.toHaveAttribute('aria-describedby');
    expect(document.getElementById('find-error')).toBeNull();
  });
});

describe('OrgCard', () => {
  it('shows at most three causes, the Verified tag and the Featured tag with its gold rule', () => {
    render(
      <OrgCard
        name="Food Share of Ventura County"
        city="Oxnard"
        revenueBand="Revenue over $10M"
        causes={['Food security', 'Human services', 'Health', 'Seniors']}
        mission="The regional food bank."
        verified
        featured
        href="/directory/food-share-of-ventura-county"
      />,
    );
    expect(screen.getByText('Verified')).toHaveClass('vcn-tag-kelp');
    expect(screen.getByText('Featured')).toHaveClass('vcn-tag-gold');
    expect(screen.getByText('Food security')).toBeInTheDocument();
    expect(screen.getByText('Health')).toBeInTheDocument();
    expect(screen.queryByText('Seniors')).toBeNull();
    expect(screen.getByText('Oxnard · Revenue over $10M')).toBeInTheDocument();
    expect(screen.getByText('View profile')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      '/directory/food-share-of-ventura-county',
    );
    expect(screen.getByRole('link')).toHaveClass('vcn-org', 'vcn-org-featured');
  });

  it('is a plain card without href and shows no status tags unless asked', () => {
    const { container } = render(
      <OrgCard name="Ojai Valley Land Conservancy" city="Ojai" cta="Open" />,
    );
    expect(screen.queryByRole('link')).toBeNull();
    expect(container.querySelector('.vcn-org')).not.toHaveClass('vcn-org-featured');
    expect(screen.queryByText('Verified')).toBeNull();
    expect(screen.queryByText('Featured')).toBeNull();
    expect(screen.queryByText('Open')).toBeNull();
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent(
      'Ojai Valley Land Conservancy',
    );
  });
});

describe('OrgCard head', () => {
  it('lets the head wrap only when the card carries both Verified and Featured', () => {
    const { container } = render(
      <>
        <OrgCard name="Food Share of Ventura County" verified featured />
        <OrgCard name="Ojai Valley Land Conservancy" verified />
        <OrgCard name="New West Symphony" featured />
      </>,
    );
    const heads = Array.from(container.querySelectorAll('.vcn-org-head'));
    expect(heads.map((head) => head.classList.contains('vcn-org-head-wrap'))).toEqual([
      true,
      false,
      false,
    ]);
    expect(cssRule('.vcn-org-head-wrap')).toEqual({ 'flex-wrap': 'wrap' });
    // The name block is the first item and the Tags the second, so a wrapped line puts them below.
    const [name, tags] = Array.from(heads[0]?.children ?? []);
    expect(name).toContainElement(
      screen.getByRole('heading', { name: 'Food Share of Ventura County' }),
    );
    expect(tags).toHaveClass('vcn-org-tags');
  });

  it('keeps the gold top rule on a featured card under the hover border', () => {
    expect(cssRule('a.vcn-org:hover')['border-color']).toBe('var(--line-strong)');
    expect(cssRule('a.vcn-org.vcn-org-featured:hover')).toEqual({
      'border-top-color': 'var(--gold)',
    });
    expect(UI_CSS.indexOf('a.vcn-org.vcn-org-featured:hover')).toBeGreaterThan(
      UI_CSS.indexOf('a.vcn-org:hover'),
    );
  });
});

describe('NewsItem', () => {
  it('opens external stories in a new tab with rel noopener', () => {
    render(
      <NewsItem
        source="Ventura Land Trust"
        date="Oct 22, 2026"
        category="Environment"
        headline="Harmon Canyon trail reopens after winter repairs"
        href="https://example.org/story"
        external
      />,
    );
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener');
    expect(screen.getByText('Environment')).toHaveClass('vcn-tag');
  });

  it('tells screen readers an external story opens in a new tab, and an internal one does not', () => {
    render(
      <>
        <NewsItem
          source="Ventura Land Trust"
          headline="Harmon Canyon trail reopens after winter repairs"
          href="https://example.org/story"
          external
        />
        <NewsItem
          source="Startup Ventura"
          headline="Twelve founders finish the program"
          href="/news/twelve-founders-finish-the-program"
        />
        <NewsItem
          source="Ventura County Nonprofits"
          headline="Read the policy letter"
          href="https://example.org/letter"
        />
      </>,
    );
    const external = screen.getByRole('link', { name: /Harmon Canyon trail/ });
    expect(external).toHaveAccessibleName(/\(opens in a new tab\)$/);
    expect(screen.getByText('(opens in a new tab)')).toHaveClass('sr-only');
    expect(screen.getAllByText('(opens in a new tab)')).toHaveLength(1);

    const internal = screen.getByRole('link', { name: /Twelve founders/ });
    expect(internal).not.toHaveAccessibleName(/opens in a new tab/);
    expect(internal).not.toHaveAttribute('target');
    // An absolute address without external opens in the same tab, so it carries no cue either.
    const sameTab = screen.getByRole('link', { name: /Read the policy letter/ });
    expect(sameTab).not.toHaveAccessibleName(/opens in a new tab/);
    expect(sameTab).not.toHaveAttribute('target');
  });

  it('renders an article without href and the gold Featured tag on a featured card', () => {
    const { container } = render(
      <NewsItem
        card
        featured
        source="Ventura County Nonprofits"
        headline="County supervisors adopt nonprofit indirect cost policy"
      />,
    );
    const article = container.querySelector('article');
    expect(article).toHaveClass('vcn-news', 'vcn-news-card', 'vcn-news-featured');
    expect(screen.getByText('Featured')).toHaveClass('vcn-tag-gold');
  });
});

describe('QuizOption', () => {
  it('is a radio that reports aria-checked and calls onSelect', async () => {
    const onSelect = vi.fn();
    render(
      <QuizOption
        label="Kids and families"
        description="Youth programs, early childhood, family stability"
        onSelect={onSelect}
        name="q1"
        value="kids"
      />,
    );
    const radio = screen.getByRole('radio', { name: /Kids and families/ });
    expect(radio).toHaveAttribute('aria-checked', 'false');
    expect(radio).toHaveAttribute('value', 'kids');
    await userEvent.click(radio);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('reads as checked when selected', () => {
    render(<QuizOption label="Land, water and coast" selected />);
    expect(screen.getByRole('radio', { name: /Land, water and coast/ })).toBeChecked();
  });
});

describe('Stat', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('renders its value, label and source', () => {
    render(<Stat value="1,948" label="Registered nonprofits" source="IRS EO BMF, Sept 2026" />);
    expect(screen.getByText('1,948')).toHaveClass('vcn-stat-value');
    expect(screen.getByText('Registered nonprofits')).toHaveClass('vcn-stat-label');
    expect(screen.getByText('IRS EO BMF, Sept 2026')).toHaveClass('vcn-stat-source');
  });

  it('throws in development when the source is missing', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Stat value="10" label="Cities, one voice" />)).toThrow(/has no source/);
  });

  it('renders nothing outside development when the source is missing', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { container } = render(<Stat value="10" label="Cities, one voice" />);
    expect(container).toBeEmptyDOMElement();
  });
});
