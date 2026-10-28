import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('server-only', () => ({}));
vi.mock('@/app/join/actions', () => ({
  startCheckout: vi.fn(async () => ({ status: 'idle' })),
  joinFeaturedWaitlist: vi.fn(async () => ({ status: 'idle' })),
}));

import { startCheckout } from '@/app/join/actions';
import { ALREADY_FEATURED, checkoutErrorState, ORG_REQUIRED } from '@/app/join/_lib/messages';
import type { OrgPick } from '@/lib/data/types';
import type { DisplayPrice } from '@/lib/stripe/prices';
import { formatPrice, PAID_TIERS, TIERS, type PriceKey } from '@/lib/stripe/tiers';

import { FeaturedCard, capLine } from './FeaturedCard';
import { FeaturedWaitlistForm } from './FeaturedWaitlistForm';
import { JoinNotice } from './JoinNotice';
import { JoinStartForm } from './JoinStartForm';
import { OrgPicker, orgPickDescription } from './OrgPicker';
import { PLAN_INCLUDES, PlanCard, planButtonLabel, planPriceText } from './PlanCard';
import { PlanCards, RECOMMENDED_TIER } from './PlanCards';
import { PlanSummary } from './PlanSummary';
import { listOf } from './text';
import { PRICING_TO_BE_CONFIRMED } from './types';

// A made-up test amount, never shown on the site.
function price(key: PriceKey, unitAmount = 12345): DisplayPrice {
  return {
    key,
    priceId: `price_test_${key}`,
    unitAmount,
    currency: 'usd',
    interval: 'year',
    intervalCount: 1,
    formatted: formatPrice(unitAmount, 'usd', { interval: 'year' }),
  };
}

const NO_PRICES = { quarterly: null, monthly: null, weekly: null, featured: null };

const FOOD_BANK: OrgPick = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'food-bank-oxnard',
  name: 'Food Bank',
  ein: '123456789',
  city_normalized: 'Oxnard',
  verified: false,
  claimed: false,
};

const ARTS: OrgPick = {
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'arts-council-ojai',
  name: 'Arts Council',
  ein: '987654321',
  city_normalized: 'Ojai',
  verified: true,
  claimed: true,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PlanCard', () => {
  it('shows the Stripe price when one is set', () => {
    render(<PlanCard tier="monthly" price={price('monthly')} />);
    expect(screen.getByRole('heading', { name: 'Member monthly' })).toBeInTheDocument();
    expect(screen.getByText('$123.45 a year')).toBeInTheDocument();
    expect(screen.queryByText(PRICING_TO_BE_CONFIRMED)).not.toBeInTheDocument();
  });

  it('says "Pricing to be confirmed" without a price', () => {
    render(<PlanCard tier="weekly" price={null} />);
    expect(screen.getByText('Pricing to be confirmed')).toBeInTheDocument();
    expect(planPriceText(null)).toBe('Pricing to be confirmed');
    expect(planPriceText({ ...price('weekly'), formatted: null })).toBe('Pricing to be confirmed');
  });

  it('states the posting cadence once and lists what every plan includes', () => {
    render(<PlanCard tier="quarterly" price={null} />);
    expect(screen.getByText(TIERS.quarterly.cadence)).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Included in Member quarterly' });
    const items = within(list)
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(items).toEqual([...PLAN_INCLUDES]);
    expect(document.body.textContent).not.toMatch(/posts a year/);
  });

  it('lines the cards up on a subgrid from md up', () => {
    render(<PlanCard tier="monthly" price={null} recommended />);
    const card = screen.getByRole('article');
    expect(card).toHaveClass('md:grid', 'md:grid-rows-subgrid', 'md:row-span-4');
    expect(card.children).toHaveLength(4);
  });

  it('links its button to the start of the flow, secondary unless recommended', () => {
    const { rerender } = render(<PlanCard tier="weekly" price={null} />);
    let link = screen.getByRole('link', { name: 'Choose the weekly plan' });
    expect(link).toHaveAttribute('href', '/join/start?tier=weekly');
    expect(link).toHaveClass('vcn-btn-secondary');
    expect(screen.queryByText('Recommended')).not.toBeInTheDocument();

    rerender(<PlanCard tier="weekly" price={null} recommended />);
    link = screen.getByRole('link', { name: 'Choose the weekly plan' });
    expect(planButtonLabel('quarterly')).toBe('Choose the quarterly plan');
    expect(link).toHaveClass('vcn-btn-primary');
    expect(screen.getByText('Recommended')).toBeInTheDocument();
  });
});

describe('PlanCards', () => {
  it('renders one card per paid tier with exactly one primary button, on Monthly', () => {
    const { container } = render(<PlanCards prices={NO_PRICES} />);
    expect(screen.getAllByRole('article')).toHaveLength(PAID_TIERS.length);
    const primary = container.querySelectorAll('.vcn-btn-primary');
    expect(primary).toHaveLength(1);
    expect(RECOMMENDED_TIER).toBe('monthly');
    expect(primary[0]).toHaveTextContent('Choose the monthly plan');
    expect(container.querySelectorAll('.vcn-btn-secondary')).toHaveLength(2);
    expect(screen.getAllByText('Pricing to be confirmed')).toHaveLength(3);
  });

  it('keeps the single primary rule when every price is set', () => {
    const { container } = render(
      <PlanCards
        prices={{
          quarterly: price('quarterly', 1000),
          monthly: price('monthly', 2000),
          weekly: price('weekly', 3000),
        }}
      />,
    );
    expect(container.querySelectorAll('.vcn-btn-primary')).toHaveLength(1);
    expect(screen.getByText('$10 a year')).toBeInTheDocument();
    expect(screen.getByText('$20 a year')).toBeInTheDocument();
    expect(screen.getByText('$30 a year')).toBeInTheDocument();
  });
});

describe('FeaturedCard', () => {
  it('explains Featured with the gold Tag and says pricing is to be confirmed', () => {
    render(<FeaturedCard price={null} capPerCause={null} organization={null} fullCauses={[]} />);
    expect(screen.getByRole('heading', { name: 'Featured add-on' })).toBeInTheDocument();
    expect(screen.getByText('Featured')).toHaveClass('vcn-tag-gold');
    expect(screen.getByText(/top of Donor Match results/)).toBeInTheDocument();
    expect(screen.getByText('Pricing to be confirmed')).toBeInTheDocument();
    expect(screen.queryByText(/limited to/)).not.toBeInTheDocument();
    expect(screen.queryByText('Waitlist')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows the price and the cap per cause area when they are set', () => {
    render(
      <FeaturedCard
        price={price('featured')}
        capPerCause={3}
        organization={null}
        fullCauses={[]}
      />,
    );
    expect(screen.getByText('$123.45 a year')).toBeInTheDocument();
    expect(screen.getByText(capLine(3))).toBeInTheDocument();
    expect(capLine(1)).toBe('Featured is limited to 1 organization in each cause area.');
  });

  it('explains without a waitlist when no organization is chosen, even if causes are full', () => {
    render(
      <FeaturedCard price={null} capPerCause={2} organization={null} fullCauses={['youth']} />,
    );
    expect(screen.queryByText('Waitlist')).not.toBeInTheDocument();
  });

  it('shows the waitlist form for a chosen organization whose cause is full', () => {
    render(
      <FeaturedCard
        price={null}
        capPerCause={2}
        organization={{ id: FOOD_BANK.id, name: 'Food Bank' }}
        fullCauses={['basic_needs']}
      />,
    );
    expect(screen.getByText('Waitlist')).toBeInTheDocument();
    expect(screen.getByText(/Featured is full in Food, housing and crisis/)).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('type', 'email');
    expect(screen.getByRole('button', { name: 'Join the waitlist' })).toBeInTheDocument();
    const hidden = document.querySelector<HTMLInputElement>('input[name="cause"]');
    expect(hidden?.value).toBe('basic_needs');
  });

  it('never mentions tax deductibility', () => {
    render(
      <>
        <PlanCards prices={NO_PRICES} />
        <FeaturedCard price={null} capPerCause={3} organization={null} fullCauses={[]} />
      </>,
    );
    expect(document.body.textContent).not.toMatch(/deductib|tax/i);
  });
});

describe('FeaturedWaitlistForm', () => {
  it('asks which cause when more than one is full', () => {
    render(
      <FeaturedWaitlistForm
        orgId={null}
        causes={[
          { key: 'youth', label: 'Youth' },
          { key: 'education', label: 'Education' },
        ]}
      />,
    );
    const select = screen.getByLabelText('Cause area');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Choose a cause area', 'Youth', 'Education']);
  });

  it('offers all ten cause areas when none is given', () => {
    render(<FeaturedWaitlistForm orgId={null} causes={[]} />);
    expect(within(screen.getByLabelText('Cause area')).getAllByRole('option')).toHaveLength(11);
  });
});

describe('listOf', () => {
  it('joins one, two or three items in English', () => {
    expect(listOf(['Youth'])).toBe('Youth');
    expect(listOf(['Youth', 'Health'])).toBe('Youth and Health');
    expect(listOf(['Youth', 'Health', 'Animals'])).toBe('Youth, Health, and Animals');
  });
});

describe('JoinNotice', () => {
  it('puts the action button outside the notice', () => {
    render(
      <JoinNotice
        notice={{
          tone: 'pacific',
          title: 'Your organization already has a membership. Manage it from your dashboard.',
          action: { label: 'Go to your dashboard', href: '/dashboard' },
        }}
      />,
    );
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Manage it from your dashboard.');
    const link = screen.getByRole('link', { name: 'Go to your dashboard' });
    expect(link).toHaveAttribute('href', '/dashboard');
    expect(status).not.toContainElement(link);
  });
});

describe('PlanSummary', () => {
  it('names the plan and links back to the plans', () => {
    render(<PlanSummary tier="weekly" price={null} />);
    expect(screen.getByText('Member weekly')).toBeInTheDocument();
    expect(screen.getByText('Pricing to be confirmed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change plan' })).toHaveAttribute('href', '/join');
  });
});

describe('OrgPicker', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async (url: string) => {
      const q = new URL(url, 'http://localhost').searchParams.get('q') ?? '';
      const items = [FOOD_BANK, ARTS].filter((org) =>
        org.name.toLowerCase().includes(q.toLowerCase()),
      );
      return new Response(JSON.stringify({ items }), {
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  function hiddenValue(): string | undefined {
    return document.querySelector<HTMLInputElement>('input[type="hidden"][name="orgId"]')?.value;
  }

  it('waits for two characters before searching', async () => {
    const user = userEvent.setup();
    render(<OrgPicker debounceMs={0} />);
    expect(screen.getByLabelText('Find your organization')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Find your organization'), 'f');
    expect(screen.getByText('Type at least two characters.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(hiddenValue()).toBe('');
  });

  it('lists results with name, city and EIN, and submits the chosen id', async () => {
    const user = userEvent.setup();
    render(<OrgPicker debounceMs={0} />);
    await user.type(screen.getByLabelText('Find your organization'), 'food');
    const option = await screen.findByRole('radio', { name: /Food Bank/ });
    expect(fetchMock).toHaveBeenLastCalledWith('/join/search?q=food', expect.anything());
    expect(option).toHaveTextContent('Oxnard · EIN 12-3456789');
    expect(option).toHaveAttribute('aria-checked', 'false');
    await user.click(option);
    expect(option).toHaveAttribute('aria-checked', 'true');
    expect(hiddenValue()).toBe(FOOD_BANK.id);
  });

  it('says when nothing matches', async () => {
    const user = userEvent.setup();
    render(<OrgPicker debounceMs={0} />);
    await user.type(screen.getByLabelText('Find your organization'), 'zzz');
    expect(await screen.findByText(/No organizations match/)).toBeInTheDocument();
  });

  it('reports a failed search in text', async () => {
    fetchMock.mockImplementation(async () => new Response('nope', { status: 500 }));
    const user = userEvent.setup();
    render(<OrgPicker debounceMs={0} />);
    await user.type(screen.getByLabelText('Find your organization'), 'food');
    expect(await screen.findByText(/Search is not working right now/)).toBeInTheDocument();
  });

  it('preselects the initial organization and keeps it while searching again', async () => {
    const user = userEvent.setup();
    render(<OrgPicker debounceMs={0} initial={ARTS} />);
    const chosen = screen.getByRole('radio', { name: /Arts Council/ });
    expect(chosen).toHaveAttribute('aria-checked', 'true');
    expect(chosen).toHaveTextContent('Profile already claimed');
    expect(hiddenValue()).toBe(ARTS.id);
    await user.type(screen.getByLabelText('Find your organization'), 'food');
    await screen.findByRole('radio', { name: /Food Bank/ });
    expect(screen.getByRole('radio', { name: /Arts Council/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('moves the selection with the arrow keys and keeps one tab stop', async () => {
    const user = userEvent.setup();
    render(<OrgPicker debounceMs={0} initial={ARTS} />);
    await user.type(screen.getByLabelText('Find your organization'), 'food');
    const food = await screen.findByRole('radio', { name: /Food Bank/ });
    const arts = screen.getByRole('radio', { name: /Arts Council/ });
    await waitFor(() => expect(arts).toHaveAttribute('tabindex', '0'));
    expect(food).toHaveAttribute('tabindex', '-1');
    arts.focus();
    await user.keyboard('{ArrowDown}');
    expect(food).toHaveAttribute('aria-checked', 'true');
    expect(food).toHaveFocus();
    expect(hiddenValue()).toBe(FOOD_BANK.id);
  });

  it('does not submit the form when Enter is pressed in the search box', async () => {
    const onSubmit = vi.fn((event: Event) => event.preventDefault());
    const user = userEvent.setup();
    render(
      <form onSubmit={(event) => onSubmit(event.nativeEvent)}>
        <OrgPicker debounceMs={0} />
      </form>,
    );
    await user.type(screen.getByLabelText('Find your organization'), 'food{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows an error once, under the search box, linked to the search box and to the list', () => {
    render(<OrgPicker initial={FOOD_BANK} error="Choose your organization." idPrefix="t" />);
    expect(screen.getAllByText('Choose your organization.')).toHaveLength(1);
    const error = screen.getByText('Choose your organization.').closest('p');
    expect(error).toHaveAttribute('id', 't-search-error');
    expect(error).toHaveClass('vcn-form-error');
    const search = screen.getByLabelText('Find your organization');
    expect(search.closest('.vcn-field')).toContainElement(error);
    expect(search).toHaveAttribute('aria-describedby', 't-search-hint t-search-error');
    expect(search).toHaveAttribute('aria-invalid', 'true');
    expect(search).toHaveAccessibleDescription(/Choose your organization\./);
    const group = screen.getByRole('radiogroup');
    expect(group).toHaveAttribute('aria-invalid', 'true');
    expect(group).toHaveAttribute('aria-describedby', 't-search-error');
    expect(group).toHaveAccessibleDescription('Choose your organization.');
  });

  it('shows the error with no organization listed', () => {
    render(<OrgPicker error="Choose your organization." idPrefix="t" />);
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(screen.getAllByText('Choose your organization.')).toHaveLength(1);
    expect(screen.getByLabelText('Find your organization')).toHaveAttribute('aria-invalid', 'true');
  });

  it('unlinks the error from the search box and the list once it is gone', () => {
    const { rerender } = render(
      <OrgPicker initial={FOOD_BANK} error="Choose your organization." idPrefix="t" />,
    );
    rerender(<OrgPicker initial={FOOD_BANK} error={null} idPrefix="t" />);
    expect(screen.queryByText('Choose your organization.')).not.toBeInTheDocument();
    const search = screen.getByLabelText('Find your organization');
    expect(search).toHaveAttribute('aria-describedby', 't-search-hint');
    expect(search).not.toHaveAttribute('aria-invalid');
    const group = screen.getByRole('radiogroup');
    expect(group).not.toHaveAttribute('aria-describedby');
    expect(group).not.toHaveAttribute('aria-invalid');
  });

  it('describes an organization without a city', () => {
    expect(orgPickDescription({ ...FOOD_BANK, city_normalized: null })).toBe(
      'City not listed · EIN 12-3456789',
    );
  });
});

describe('JoinStartForm', () => {
  beforeEach(() => {
    vi.mocked(startCheckout).mockClear();
  });

  it('announces a missing organization: focus moves to the search box, which carries the error', async () => {
    vi.mocked(startCheckout).mockResolvedValueOnce(checkoutErrorState('org_required'));
    const user = userEvent.setup();
    render(<JoinStartForm tier="monthly" initialOrganization={null} featuredPriceText={null} />);
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue to payment' }));
    const search = screen.getByLabelText('Find your organization');
    await waitFor(() => expect(search).toHaveFocus());
    expect(search).toHaveAttribute('aria-invalid', 'true');
    expect(search.getAttribute('aria-describedby')?.split(' ')).toContain('join-org-search-error');
    expect(search).toHaveAccessibleDescription(new RegExp(ORG_REQUIRED.replace('.', '\\.')));
  });

  it('moves focus back to the search box when the same error comes back', async () => {
    vi.mocked(startCheckout)
      .mockResolvedValueOnce(checkoutErrorState('org_required'))
      .mockResolvedValueOnce(checkoutErrorState('org_required'));
    const user = userEvent.setup();
    render(<JoinStartForm tier="monthly" initialOrganization={null} featuredPriceText={null} />);
    const button = screen.getByRole('button', { name: 'Continue to payment' });
    const search = screen.getByLabelText('Find your organization');
    await user.click(button);
    await waitFor(() => expect(search).toHaveFocus());
    await user.click(button);
    await waitFor(() => expect(startCheckout).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(search).toHaveFocus());
  });

  it('shows the Notice for an organization that is Featured already next to the button', async () => {
    vi.mocked(startCheckout).mockResolvedValueOnce(
      checkoutErrorState('already_featured', {
        values: { orgId: FOOD_BANK.id, featured: true },
      }),
    );
    const user = userEvent.setup();
    render(
      <JoinStartForm
        tier="monthly"
        initialOrganization={FOOD_BANK}
        featuredPriceText="$123.45 a year"
      />,
    );
    await user.click(
      screen.getByRole('checkbox', { name: 'Add Featured placement in Donor Match' }),
    );
    await user.click(screen.getByRole('button', { name: 'Continue to payment' }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent(ALREADY_FEATURED);
    expect(status).toHaveTextContent('Clear the Featured box to continue with your plan alone.');
    expect(status).toHaveClass('vcn-notice-gold');
    // Placement: the JoinNotice wrapper sits directly before the row that holds the button.
    expect(status.parentElement?.nextElementSibling).toContainElement(
      screen.getByRole('button', { name: 'Continue to payment' }),
    );
    expect(
      screen.getByRole('checkbox', { name: 'Add Featured placement in Donor Match' }),
    ).toBeChecked();
    expect(screen.queryByRole('heading', { name: 'Featured waitlist' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Find your organization')).not.toHaveAttribute('aria-invalid');
  });

  it('shows the Featured checkbox only when the Featured price exists', () => {
    const { rerender } = render(
      <JoinStartForm tier="monthly" initialOrganization={null} featuredPriceText={null} />,
    );
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue to payment' })).toHaveAttribute(
      'type',
      'submit',
    );
    expect(document.querySelector<HTMLInputElement>('input[name="tier"]')?.value).toBe('monthly');

    rerender(
      <JoinStartForm
        tier="monthly"
        initialOrganization={null}
        featuredPriceText="$123.45 a year"
      />,
    );
    const box = screen.getByRole('checkbox', { name: 'Add Featured placement in Donor Match' });
    expect(box).not.toBeChecked();
    expect(screen.getByText(/\$123\.45 a year, on top of your plan/)).toBeInTheDocument();
  });
});
