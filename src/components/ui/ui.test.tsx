/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, NewsItem, OrgCard, QuizOption, SearchField, Stat, Tag } from '@/components/ui';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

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
