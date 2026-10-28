// What the join flow says when checkout cannot start, in the coalition's voice. Pure: the server
// action builds its state from these and the tests read them.

import type {
  CheckoutErrorCode,
  CheckoutState,
  CheckoutValues,
  JoinNoticeContent,
  WaitlistOffer,
} from '@/components/join/types';
import { listOf } from '@/components/join/text';

export const PAYMENT_NOT_SET_UP = 'Payment is not set up yet.';
export const MEMBERSHIP_EXISTS =
  'Your organization already has a membership. Manage it from your dashboard.';
export const CHOOSE_A_PLAN = 'Choose one of the member plans.';
export const CHECKOUT_FAILED = 'We could not open checkout.';
export const SIGN_IN_TO_CONTINUE = 'Sign in to continue.';
export const ORG_REQUIRED = 'Choose your organization.';
/** A founding partner or an organization with a coalition Featured comp asked for the add-on. */
export const ALREADY_FEATURED = 'Your organization is Featured already.';
/** Checkout reported a full cause, but the recount could not say which. */
export const FEATURED_FULL_UNNAMED = 'Featured is full in a cause area your organization lists.';
export const ORG_NOT_FOUND =
  'We could not find that organization. Search again and choose it from the list.';

export interface CheckoutMessageContext {
  /** Where "Sign in" goes, with the plan kept in next. */
  loginHref?: string;
  /** Labels of the cause areas a recount found full, for featured_cap_reached. */
  fullCauseLabels?: readonly string[];
}

/** The Notice for a code, or null when the message belongs under the organization picker. */
export function checkoutNotice(
  code: CheckoutErrorCode,
  context: CheckoutMessageContext = {},
): JoinNoticeContent | null {
  switch (code) {
    case 'stripe_not_configured':
    case 'price_not_configured':
      return {
        tone: 'gold',
        title: PAYMENT_NOT_SET_UP,
        body: 'Nothing was charged. Come back to this page once membership pricing is published.',
      };
    case 'membership_exists':
      return {
        tone: 'pacific',
        title: MEMBERSHIP_EXISTS,
        action: { label: 'Go to your dashboard', href: '/dashboard' },
      };
    case 'already_featured':
      return {
        tone: 'gold',
        title: ALREADY_FEATURED,
        body: 'It carries the Featured tag through the coalition, so there is no add-on to buy. Clear the Featured box to continue with your plan alone.',
      };
    case 'featured_cap_reached': {
      const labels = context.fullCauseLabels ?? [];
      return {
        tone: 'gold',
        title: labels.length > 0 ? `Featured is full in ${listOf(labels)}.` : FEATURED_FULL_UNNAMED,
        body: 'Clear the Featured box to continue with your plan alone, or join the waitlist below.',
      };
    }
    case 'invalid_tier':
      return {
        tone: 'alert',
        title: CHOOSE_A_PLAN,
        action: { label: 'See the plans', href: '/join' },
      };
    case 'signed_out':
      return {
        tone: 'pacific',
        title: SIGN_IN_TO_CONTINUE,
        body: 'Your sign-in has ended. Sign in again and you come back to this plan.',
        action: { label: 'Sign in', href: context.loginHref ?? '/login' },
      };
    case 'org_required':
    case 'org_not_found':
      return null;
    case 'membership_not_active':
    case 'payment_failed':
    case 'no_customer':
    case 'unexpected':
      return {
        tone: 'alert',
        title: CHECKOUT_FAILED,
        body: 'Nothing was charged. Try again in a moment.',
      };
  }
}

/** The line under the organization picker, or null. */
export function checkoutOrgError(code: CheckoutErrorCode): string | null {
  if (code === 'org_required') return ORG_REQUIRED;
  if (code === 'org_not_found') return ORG_NOT_FOUND;
  return null;
}

export interface CheckoutErrorOptions extends CheckoutMessageContext {
  values?: CheckoutValues;
  waitlist?: WaitlistOffer | null;
}

/** The action's state for a code. */
export function checkoutErrorState(
  code: CheckoutErrorCode,
  options: CheckoutErrorOptions = {},
): CheckoutState {
  return {
    status: 'error',
    code,
    notice: checkoutNotice(code, options),
    orgError: checkoutOrgError(code),
    waitlist: options.waitlist ?? null,
    values: options.values ?? { orgId: null, featured: false },
  };
}

export const WAITLIST_NOT_SET_UP = 'The waitlist is not set up yet. Nothing was saved.';
export const WAITLIST_FAILED = 'We could not add you to the waitlist. Try again in a moment.';
export const WAITLIST_EMAIL_ERROR = 'Enter an email address, like name@example.org.';
export const WAITLIST_CAUSE_ERROR = 'Choose a cause area.';

export function waitlistSuccess(causeLabel: string): string {
  return `You are on the Featured waitlist for ${causeLabel}.`;
}
