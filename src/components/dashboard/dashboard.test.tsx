/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { describeMembership, type MembershipRow } from '@/app/dashboard/_lib/membership';
import { quotaStatus } from '@/app/dashboard/_lib/news';
import { LOGO_SVG_ERROR, sliderFieldName } from '@/app/dashboard/_lib/schemas';
import {
  IDLE_STATE,
  actionError,
  actionSuccess,
  formValues,
  type ActionState,
} from '@/app/dashboard/_lib/state';
import { SLIDER_GROUPS, sliderValuesFrom } from '@/app/dashboard/_lib/vector';

import { ActionButton } from './ActionButton';
import { DashboardUnavailable, NOT_CONFIGURED_TITLE } from './DashboardUnavailable';
import { FeaturedPanel } from './FeaturedPanel';
import { MembershipSummary } from './MembershipSummary';
import { NewsComposeForm } from './NewsComposeForm';
import { ProfileForm, type ProfileFormValues } from './ProfileForm';
import { RangeField } from './RangeField';
import { DashboardTabList, Tabs, isCurrentTab } from './Tabs';
import { LOGO_UPLOAD_NOT_CONFIGURED, uploadLogo } from './logo-upload';

const route = vi.hoisted(() => ({ pathname: '/dashboard' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));

const ORG_ID = '22222222-2222-4222-8222-222222222222';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

describe('Tabs', () => {
  it('marks only the tab you are on with aria-current', () => {
    render(<DashboardTabList current="/dashboard/news" />);
    const nav = screen.getByRole('navigation', { name: 'Dashboard' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Profile',
      'News',
      'RSS',
      'Membership',
      'Agenda',
    ]);
    expect(screen.getByRole('link', { name: 'News' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Profile' })).not.toHaveAttribute('aria-current');
    expect(links.filter((link) => link.hasAttribute('aria-current'))).toHaveLength(1);
  });

  it('matches Profile only on /dashboard itself', () => {
    expect(isCurrentTab('/dashboard', '/dashboard')).toBe(true);
    expect(isCurrentTab('/dashboard/', '/dashboard')).toBe(true);
    expect(isCurrentTab('/dashboard/rss', '/dashboard')).toBe(false);
    expect(isCurrentTab('/dashboard/membership/anything', '/dashboard/membership')).toBe(true);
    expect(isCurrentTab('/dashboard/newsletter', '/dashboard/news')).toBe(false);
    expect(isCurrentTab(null, '/dashboard')).toBe(false);
  });

  it('reads the current path', () => {
    route.pathname = '/dashboard/agenda';
    render(<Tabs />);
    expect(screen.getByRole('link', { name: 'Agenda' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Agenda' })).toHaveAttribute(
      'href',
      '/dashboard/agenda',
    );
  });
});

describe('DashboardUnavailable', () => {
  it('says the dashboard needs Supabase in a pacific notice', () => {
    render(<DashboardUnavailable reason="not-configured" />);
    const notice = screen.getByRole('status');
    expect(notice).toHaveClass('vcn-notice-pacific');
    expect(notice).toHaveTextContent(NOT_CONFIGURED_TITLE);
    expect(NOT_CONFIGURED_TITLE).toBe(
      'The dashboard needs a Supabase project. This preview has none.',
    );
  });
});

const NOW = new Date('2026-10-28T19:00:00Z');

function membership(overrides: Partial<MembershipRow> = {}): MembershipRow {
  return {
    tier: 'monthly',
    status: 'active',
    featured_addon: false,
    posts_per_year: 12,
    current_period_end: '2027-10-24T19:00:00Z',
    status_changed_at: '2026-01-10T00:00:00Z',
    stripe_customer_id: 'cus_123',
    stripe_subscription_id: 'sub_123',
    ...overrides,
  };
}

describe('MembershipSummary', () => {
  const billing = <button type="button">Manage billing</button>;

  it('points to /join without a membership', () => {
    render(<MembershipSummary view={describeMembership(null, NOW)} billing={billing} />);
    expect(screen.getByRole('link', { name: 'See membership plans' })).toHaveAttribute(
      'href',
      '/join',
    );
    expect(screen.queryByRole('button', { name: 'Manage billing' })).toBeNull();
  });

  it('shows a founding partner with no billing button', () => {
    const view = describeMembership(
      membership({
        tier: 'founding',
        status: 'comped',
        posts_per_year: null,
        stripe_customer_id: null,
        current_period_end: null,
      }),
      NOW,
    );
    render(<MembershipSummary view={view} billing={billing} />);
    expect(screen.getAllByText('Founding partner').length).toBeGreaterThan(0);
    expect(screen.getByText('Unlimited posts')).toBeInTheDocument();
    expect(screen.getByText('Featured')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manage billing' })).toBeNull();
  });

  it('shows a founding comp an admin ended as ended, with no Featured tag and the join card', () => {
    const view = describeMembership(
      membership({
        tier: 'founding',
        status: 'canceled',
        posts_per_year: null,
        featured_addon: true,
        stripe_customer_id: null,
        stripe_subscription_id: null,
        current_period_end: null,
      }),
      NOW,
    );
    render(<MembershipSummary view={view} billing={billing} />);
    expect(screen.getByText('Founding partner')).toBeInTheDocument();
    expect(screen.getByText('Ended')).toBeInTheDocument();
    expect(screen.queryByText('Featured')).toBeNull();
    expect(screen.queryByText(/Founding partners hold every membership benefit/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Your membership has ended' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See membership plans' })).toHaveAttribute(
      'href',
      '/join',
    );
  });

  it('shows an active plan with Featured, its renewal date and Manage billing', () => {
    render(
      <MembershipSummary
        view={describeMembership(membership({ featured_addon: true }), NOW)}
        billing={billing}
      />,
    );
    expect(screen.getByText('Member monthly')).toBeInTheDocument();
    expect(screen.getByText('12 posts a year')).toBeInTheDocument();
    expect(screen.getByText('October 24, 2027')).toBeInTheDocument();
    expect(screen.getByText('Featured')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Manage billing' })).toBeInTheDocument();
  });

  it('shows the gold Featured tag and no upsell reason for an admin comp', () => {
    const view = describeMembership(membership(), NOW, {
      featured_comped: true,
      founding_partner: false,
    });
    render(<MembershipSummary view={view} billing={billing} />);
    expect(screen.getByText('Featured')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Featured placement is complimentary for your organization, so there is nothing to add.',
      ),
    ).toBeInTheDocument();
    expect(view.showFeaturedUpsell).toBe(false);
  });

  it('shows the grace notice when past due', () => {
    const view = describeMembership(
      membership({ status: 'past_due', status_changed_at: '2026-10-25T19:00:00Z' }),
      NOW,
    );
    render(<MembershipSummary view={view} billing={billing} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your last payment failed. Posting and Featured placement continue until November 8, 2026.',
    );
  });
});

describe('FeaturedPanel', () => {
  const add = vi.fn(async () => IDLE_STATE);
  const waitlist = vi.fn(async () => IDLE_STATE);

  it('shows "Pricing to be confirmed" and no charge form without a Stripe price', () => {
    render(
      <FeaturedPanel
        addAction={add}
        waitlistAction={waitlist}
        price={null}
        capFull={[]}
        defaultEmail={null}
      />,
    );
    expect(screen.getByText('Pricing to be confirmed.')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add Featured' })).toBeNull();
  });

  it('asks for the confirm box beside the price', () => {
    render(
      <FeaturedPanel
        addAction={add}
        waitlistAction={waitlist}
        price="$240 a year"
        capFull={[]}
        defaultEmail={null}
      />,
    );
    expect(screen.getByText('$240 a year')).toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', {
        name: 'Charge my saved card now, prorated to my renewal date',
      }),
    ).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Add Featured' })).toBeInTheDocument();
  });

  it('shows the waitlist instead when the cap is reached', () => {
    render(
      <FeaturedPanel
        addAction={add}
        waitlistAction={waitlist}
        price="$240 a year"
        capFull={['Youth']}
        defaultEmail="director@example.org"
      />,
    );
    expect(screen.getByText(/Full now: Youth\./)).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue('director@example.org');
    expect(screen.queryByRole('button', { name: 'Add Featured' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Join the waitlist' })).toBeInTheDocument();
  });

  it('turns into the waitlist when the action reports the cap', async () => {
    const capped = vi.fn(async () => ({ ...actionError('Full.'), capFull: ['Arts and culture'] }));
    render(
      <FeaturedPanel
        addAction={capped}
        waitlistAction={waitlist}
        price="$240 a year"
        capFull={[]}
        defaultEmail={null}
      />,
    );
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: 'Add Featured' }));
    await waitFor(() =>
      expect(screen.getByText(/Full now: Arts and culture\./)).toBeInTheDocument(),
    );
  });
});

describe('NewsComposeForm', () => {
  const categories = ['Food, housing and crisis', 'Health'];

  it('previews the excerpt from the first paragraph as you type', async () => {
    render(
      <NewsComposeForm
        action={vi.fn(async () => IDLE_STATE)}
        categories={categories}
        defaultCategory="Health"
        minScheduleAt="2026-10-28T12:00"
        disabledMessage={null}
      />,
    );
    expect(screen.getByTestId('excerpt-preview')).toHaveTextContent(
      'Your excerpt appears here once the story has a first paragraph.',
    );
    expect(screen.getByText('Excerpt, taken from your first paragraph')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Story'), {
      target: { value: '## Heading\n\nWe opened a **second** warehouse.\n\nMore.' },
    });
    expect(screen.getByTestId('excerpt-preview')).toHaveTextContent(
      'We opened a second warehouse.',
    );
    expect(screen.getByLabelText('Category')).toHaveValue('Health');
  });

  it('disables the compose button with the exact quota message', () => {
    const quota = quotaStatus(4, 4);
    render(
      <NewsComposeForm
        action={vi.fn(async () => IDLE_STATE)}
        categories={categories}
        defaultCategory={null}
        minScheduleAt="2026-10-28T12:00"
        disabledMessage={quota.blockedMessage}
      />,
    );
    const button = screen.getByRole('button', { name: 'Post story' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(
      'You have used your 4 posts for this year. Upgrade to post more.',
    );
  });

  it('shows the schedule field only when scheduling, and keeps the story after a refusal', async () => {
    const action = vi.fn(async (_state: ActionState, formData: FormData) =>
      actionError(
        'Check the fields marked above.',
        { schedule_at: 'Choose a date and time to publish.' },
        formValues(formData),
      ),
    );
    render(
      <NewsComposeForm
        action={action}
        categories={categories}
        defaultCategory="Health"
        minScheduleAt="2026-10-28T12:00"
        disabledMessage={null}
      />,
    );
    expect(screen.queryByLabelText('Schedule for')).toBeNull();
    await userEvent.click(screen.getByLabelText('Schedule for a later time'));
    const scheduleAt = screen.getByLabelText('Schedule for');
    expect(scheduleAt).toHaveAttribute('min', '2026-10-28T12:00');
    expect(scheduleAt).toHaveAttribute('type', 'datetime-local');
    expect(scheduleAt).toHaveAttribute('name', 'schedule_at');
    expect(scheduleAt).toBeRequired();
    expect(scheduleAt).toHaveAccessibleDescription(
      'Pacific time. The story stays off News until then.',
    );
    await userEvent.type(screen.getByLabelText('Headline'), 'Clinic adds Saturday hours');
    fireEvent.change(screen.getByLabelText('Story'), { target: { value: 'Open Saturdays now.' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Post a story' }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const sent = action.mock.calls[0][1];
    expect(sent.get('when')).toBe('schedule');
    expect(sent.get('category')).toBe('Health');
    await waitFor(() =>
      expect(screen.getByText('Choose a date and time to publish.')).toBeInTheDocument(),
    );
    expect(screen.getByLabelText('Schedule for')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Schedule for')).toHaveAccessibleDescription(
      'Pacific time. The story stays off News until then. Choose a date and time to publish.',
    );
    expect(screen.getByLabelText('Headline')).toHaveValue('Clinic adds Saturday hours');
    expect(screen.getByLabelText('Story')).toHaveValue('Open Saturdays now.');
    expect(screen.getByLabelText('Schedule for a later time')).toBeChecked();
    expect(screen.getByLabelText('Publish now')).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Schedule story' })).toBeInTheDocument();
  });

  it('clears the form after a story is posted', async () => {
    const action = vi.fn(async () => actionSuccess('Your story is published on News.'));
    render(
      <NewsComposeForm
        action={action}
        categories={categories}
        defaultCategory="Health"
        minScheduleAt="2026-10-28T12:00"
        disabledMessage={null}
      />,
    );
    await userEvent.type(screen.getByLabelText('Headline'), 'Clinic adds Saturday hours');
    fireEvent.change(screen.getByLabelText('Story'), { target: { value: 'Open Saturdays now.' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Post a story' }));
    await waitFor(() =>
      expect(screen.getByText('Your story is published on News.')).toBeInTheDocument(),
    );
    expect(screen.getByLabelText('Story')).toHaveValue('');
    expect(screen.getByLabelText('Headline')).toHaveValue('');
  });
});

function profileInitial(): ProfileFormValues {
  return {
    mission: 'We feed families.',
    description: '',
    website: 'https://foodshare.example.org',
    phone: '',
    donate_url: '',
    cause_areas: ['basic_needs'],
    cities_served: ['Oxnard'],
    countywide: false,
    vector: sliderValuesFrom({ 'cause.basic_needs': 1, 'horizon.relief': 0.9 }),
  };
}

describe('ProfileForm', () => {
  it('uploads the logo first, then sends its path instead of the file', async () => {
    const upload = vi.fn(async () => ({ ok: true as const, path: `${ORG_ID}/logo.png` }));
    const action = vi.fn(async () => actionSuccess('Your profile is saved.'));
    render(
      <ProfileForm
        action={action}
        orgId={ORG_ID}
        orgName="Food Share"
        initial={profileInitial()}
        sliderGroups={SLIDER_GROUPS}
        logoUrl={null}
        uploadLogo={upload}
      />,
    );
    const file = new File(['png'], 'logo.png', { type: 'image/png' });
    await userEvent.upload(screen.getByLabelText('Upload a logo'), file);
    fireEvent.submit(screen.getByRole('form', { name: 'Your profile' }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(upload).toHaveBeenCalledWith(ORG_ID, file);
    const sent = (action.mock.calls[0] as unknown as [ActionState, FormData])[1];
    expect(sent.get('logo')).toBeNull();
    expect(sent.get('logo_path')).toBe(`${ORG_ID}/logo.png`);
    expect(sent.get('mission')).toBe('We feed families.');
    expect(sent.getAll('cause_areas')).toEqual(['basic_needs']);
    expect(sent.get(sliderFieldName('cause.basic_needs'))).toBe('100');
    await waitFor(() => expect(screen.getByText('Your profile is saved.')).toBeInTheDocument());
  });

  it('stops before saving when the logo upload fails, and keeps what was typed', async () => {
    const upload = vi.fn(async () => ({ ok: false as const, message: LOGO_SVG_ERROR }));
    const action = vi.fn(async () => actionSuccess('saved'));
    render(
      <ProfileForm
        action={action}
        orgId={ORG_ID}
        orgName="Food Share"
        initial={profileInitial()}
        sliderGroups={SLIDER_GROUPS}
        logoUrl={null}
        uploadLogo={upload}
      />,
    );
    const mission = screen.getByLabelText('Mission');
    await userEvent.clear(mission);
    await userEvent.type(mission, 'We feed every family in Oxnard.');
    await userEvent.upload(
      screen.getByLabelText('Upload a logo'),
      new File(['<svg/>'], 'logo.png', { type: 'image/png' }),
    );
    fireEvent.submit(screen.getByRole('form', { name: 'Your profile' }));
    await waitFor(() => expect(screen.getByText(LOGO_SVG_ERROR)).toBeInTheDocument());
    expect(action).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Mission')).toHaveValue('We feed every family in Oxnard.');
  });

  it('checks the fields before uploading, so a refused save never replaces the logo', async () => {
    const upload = vi.fn(async () => ({ ok: true as const, path: `${ORG_ID}/logo.png` }));
    const action = vi.fn(async () => actionSuccess('saved'));
    render(
      <ProfileForm
        action={action}
        orgId={ORG_ID}
        orgName="Food Share"
        initial={{ ...profileInitial(), website: 'javascript:alert(1)' }}
        sliderGroups={SLIDER_GROUPS}
        logoUrl={null}
        uploadLogo={upload}
      />,
    );
    await userEvent.upload(
      screen.getByLabelText('Upload a logo'),
      new File(['png'], 'logo.png', { type: 'image/png' }),
    );
    fireEvent.submit(screen.getByRole('form', { name: 'Your profile' }));
    await waitFor(() =>
      expect(screen.getByText('Check the fields marked above.')).toBeInTheDocument(),
    );
    expect(upload).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Website')).toHaveAttribute('aria-invalid', 'true');
  });

  it('sends an uploaded logo again after the save is refused', async () => {
    const action = vi.fn(async (_state: ActionState, formData: FormData) =>
      actionError(
        'Your change was not saved. Try again in a minute.',
        {},
        {
          ...formValues(formData, ['cause_areas', 'cities_served']),
          logo_path: `${ORG_ID}/logo.png`,
        },
      ),
    );
    const { container } = render(
      <ProfileForm
        action={action}
        orgId={ORG_ID}
        orgName="Food Share"
        initial={profileInitial()}
        sliderGroups={SLIDER_GROUPS}
        logoUrl={null}
        uploadLogo={vi.fn()}
      />,
    );
    fireEvent.submit(screen.getByRole('form', { name: 'Your profile' }));
    await waitFor(() =>
      expect(
        screen.getByText('Your new logo is uploaded. It is attached when your profile saves.'),
      ).toBeInTheDocument(),
    );
    expect(container.querySelector('input[type="hidden"][name="logo_path"]')).toHaveValue(
      `${ORG_ID}/logo.png`,
    );
    fireEvent.submit(screen.getByRole('form', { name: 'Your profile' }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    const second = action.mock.calls[1][1];
    expect(second.get('logo_path')).toBe(`${ORG_ID}/logo.png`);
  });

  it('links the cause area error to every checkbox in the group', async () => {
    const action = vi.fn(async (_state: ActionState, formData: FormData) =>
      actionError(
        'Check the fields marked above.',
        { cause_areas: 'Choose up to five cause areas.' },
        formValues(formData, ['cause_areas', 'cities_served']),
      ),
    );
    render(
      <ProfileForm
        action={action}
        orgId={ORG_ID}
        orgName="Food Share"
        initial={profileInitial()}
        sliderGroups={SLIDER_GROUPS}
        logoUrl={null}
      />,
    );
    fireEvent.submit(screen.getByRole('form', { name: 'Your profile' }));
    await waitFor(() =>
      expect(screen.getByText('Choose up to five cause areas.')).toBeInTheDocument(),
    );
    expect(screen.getByRole('checkbox', { name: 'Youth' })).toHaveAccessibleDescription(
      'Choose up to five cause areas.',
    );
    expect(screen.getByRole('checkbox', { name: 'Oxnard' })).not.toHaveAttribute(
      'aria-describedby',
    );
    // The error shows once, under the group's legend, and describes the group itself too.
    expect(screen.getAllByText('Choose up to five cause areas.')).toHaveLength(1);
    const causes = screen.getByRole('group', { name: 'Cause areas' });
    expect(causes).toHaveAccessibleDescription('Choose up to five. Choose up to five cause areas.');
    expect(screen.getByRole('group', { name: 'Cities served' })).toHaveAccessibleDescription(
      'Every city where you run programs.',
    );
  });

  it('links the cities served error to every city in the group', async () => {
    const action = vi.fn(async (_state: ActionState, formData: FormData) =>
      actionError(
        'Check the fields marked above.',
        { cities_served: 'Choose cities from the list.' },
        formValues(formData, ['cause_areas', 'cities_served']),
      ),
    );
    render(
      <ProfileForm
        action={action}
        orgId={ORG_ID}
        orgName="Food Share"
        initial={profileInitial()}
        sliderGroups={SLIDER_GROUPS}
        logoUrl={null}
      />,
    );
    fireEvent.submit(screen.getByRole('form', { name: 'Your profile' }));
    await waitFor(() =>
      expect(screen.getByText('Choose cities from the list.')).toBeInTheDocument(),
    );
    expect(screen.getByRole('checkbox', { name: 'Ojai' })).toHaveAccessibleDescription(
      'Choose cities from the list.',
    );
    expect(screen.getByRole('group', { name: 'Cities served' })).toHaveAccessibleDescription(
      'Every city where you run programs. Choose cities from the list.',
    );
    expect(screen.getByRole('checkbox', { name: 'Youth' })).not.toHaveAttribute('aria-describedby');
  });

  it('labels every slider in plain words with its value in text', () => {
    render(
      <ProfileForm
        action={vi.fn(async () => IDLE_STATE)}
        orgId={ORG_ID}
        orgName="Food Share"
        initial={profileInitial()}
        sliderGroups={SLIDER_GROUPS}
        logoUrl="https://example.supabase.co/storage/v1/object/public/logos/x/logo.png"
      />,
    );
    expect(screen.getAllByRole('slider')).toHaveLength(18);
    const needs = screen.getByRole('slider', { name: 'Food, housing and crisis' });
    expect(needs).toHaveValue('100');
    expect(needs).toHaveAttribute('aria-valuetext', '100 of 100');
    expect(screen.getByRole('img', { name: 'Food Share logo' })).toBeInTheDocument();
    expect(screen.getByLabelText('Replace logo')).toHaveAttribute(
      'accept',
      'image/png,image/jpeg,image/webp',
    );
    expect(
      screen.getByText(/Giving money stays at 100 for every organization/),
    ).toBeInTheDocument();
  });
});

describe('RangeField', () => {
  it('shows the current value in text as the slider moves', () => {
    render(<RangeField id="r" name="vector.cause.youth" label="Youth" defaultValue={30} />);
    const slider = screen.getByRole('slider', { name: 'Youth' });
    expect(screen.getByText('30 of 100')).toBeInTheDocument();
    fireEvent.change(slider, { target: { value: '75' } });
    expect(screen.getByText('75 of 100')).toBeInTheDocument();
    expect(slider).toHaveAttribute('aria-valuetext', '75 of 100');
    expect(slider).toHaveAttribute('min', '0');
    expect(slider).toHaveAttribute('max', '100');
  });
});

describe('uploadLogo', () => {
  it('upserts to logos/<org id>/logo.<ext> with the file type', async () => {
    const upload = vi.fn(async () => ({ error: null }));
    const from = vi.fn(() => ({ upload }));
    const file = new File(['jpg'], 'photo.jpeg', { type: 'image/jpeg' });
    const result = await uploadLogo(ORG_ID, file, { storage: { from } });
    expect(result).toEqual({ ok: true, path: `${ORG_ID}/logo.jpg` });
    expect(from).toHaveBeenCalledWith('logos');
    expect(upload).toHaveBeenCalledWith(`${ORG_ID}/logo.jpg`, file, {
      upsert: true,
      contentType: 'image/jpeg',
      cacheControl: '3600',
    });
  });

  it('refuses an SVG before any request, and says when there is no Supabase', async () => {
    const from = vi.fn();
    const svg = new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' });
    expect(await uploadLogo(ORG_ID, svg, { storage: { from } })).toEqual({
      ok: false,
      message: LOGO_SVG_ERROR,
    });
    expect(from).not.toHaveBeenCalled();
    const png = new File(['png'], 'logo.png', { type: 'image/png' });
    expect(await uploadLogo(ORG_ID, png, null)).toEqual({
      ok: false,
      message: LOGO_UPLOAD_NOT_CONFIGURED,
    });
  });
});

describe('ActionButton', () => {
  it('sends its hidden fields and shows a refusal in words', async () => {
    const action = vi.fn(async () =>
      actionError('Your organization has already signed this position.'),
    );
    render(
      <ActionButton
        action={action}
        fields={{ position_id: 'abc' }}
        label="Sign on"
        pendingLabel="Signing"
        context="Fund the organizations already doing the work"
      />,
    );
    const button = screen.getByRole('button', {
      name: 'Sign on: Fund the organizations already doing the work',
    });
    await userEvent.click(button);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Your organization has already signed this position.',
      ),
    );
    const sent = (action.mock.calls[0] as unknown as [ActionState, FormData])[1];
    expect(sent.get('position_id')).toBe('abc');
  });
});
