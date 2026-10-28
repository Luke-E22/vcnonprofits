// State the join flow's server actions (src/app/join/actions.ts) return to the client forms that
// show it. Plain serializable data only, and no server-only imports, so both sides can use it.

import type { NoticeTone } from '@/components/form';
import type { StripeSetupErrorCode } from '@/lib/stripe/checkout';

/** A Notice with an optional way forward: the dashboard, the plans or the sign-in page. */
export interface JoinNoticeContent {
  tone: NoticeTone;
  title: string;
  body?: string;
  action?: { label: string; href: string };
}

/** Every reason the checkout action can stop before Stripe Checkout opens. */
export type CheckoutErrorCode =
  StripeSetupErrorCode | 'signed_out' | 'org_required' | 'org_not_found' | 'unexpected';

/** A cause area as the waitlist form shows it: the cause key is stored, the label is read. */
export interface WaitlistCause {
  key: string;
  label: string;
}

/** What the waitlist form needs when Featured is full for the chosen organization (SPEC 8.1). */
export interface WaitlistOffer {
  orgId: string | null;
  causes: WaitlistCause[];
}

/** The submitted values, sent back so a form keeps them after React resets it. */
export interface CheckoutValues {
  orgId: string | null;
  featured: boolean;
}

export type CheckoutState =
  | { status: 'idle' }
  | {
      status: 'error';
      code: CheckoutErrorCode;
      notice: JoinNoticeContent | null;
      /** Shown under the organization picker. */
      orgError: string | null;
      /** Set only for featured_cap_reached. */
      waitlist: WaitlistOffer | null;
      values: CheckoutValues;
    };

export const INITIAL_CHECKOUT_STATE: CheckoutState = { status: 'idle' };

export interface WaitlistValues {
  email: string;
  cause: string;
}

export type WaitlistState =
  | { status: 'idle' }
  | {
      status: 'error';
      /** A form-level error, such as the waitlist not being set up. */
      message: string | null;
      emailError: string | null;
      causeError: string | null;
      values: WaitlistValues;
    }
  | { status: 'success'; message: string };

export const INITIAL_WAITLIST_STATE: WaitlistState = { status: 'idle' };

/** Shown wherever a price is not set in Stripe yet (SPEC 5.7, SPEC 14 item 1). */
export const PRICING_TO_BE_CONFIRMED = 'Pricing to be confirmed';
