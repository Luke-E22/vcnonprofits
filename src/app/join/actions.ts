'use server';

// Server actions for the join flow (SPEC 5.7, 8.1, 8.2).
//
// startCheckout re-reads everything the form sent: the tier, the signed-in person and the
// organization, then asks src/lib/stripe for a Checkout Session and redirects to it. A
// StripeSetupError becomes a Notice in voice; nothing is created in Stripe in that case.
//
// joinFeaturedWaitlist records an email for a full cause area in featured_waitlist through the
// request client. The table's policy (featured_waitlist_public_insert) lets anon and authenticated
// insert, so no privileged client is needed, and the dashboard's waitlist insert does the same.
// The unique index featured_waitlist_org_cause_email_key keeps one row per organization, cause
// area and email, whatever its case, so a repeat request for an organization fails with a unique
// violation that means the person is on the list already. It answers with the same success as the
// first, which also keeps the form from saying whether an address was on the list before. The
// index treats a null org_id as distinct, so a request whose organization id was dropped (it no
// longer matches an active profile) is recorded again on every repeat.

import { redirect } from 'next/navigation';
import { z } from 'zod';

import type { CheckoutState, CheckoutValues, WaitlistState } from '@/components/join/types';
import { site } from '@/config/site';
import { causeLabel, isCauseKey } from '@/data/cause-areas';
import { getUser, loginPath } from '@/lib/auth/session';
import { data, type MatchResultOrganization } from '@/lib/data';
import { isUuid } from '@/lib/data/shared';
import { createMembershipCheckout, StripeSetupError } from '@/lib/stripe/checkout';
import { isPaidTier } from '@/lib/stripe/tiers';
import { createClient } from '@/lib/supabase/server';

import { fullCausesFor, readFeaturedCap, waitlistCauses } from './_lib/featured';
import {
  checkoutErrorState,
  WAITLIST_CAUSE_ERROR,
  WAITLIST_EMAIL_ERROR,
  WAITLIST_FAILED,
  WAITLIST_NOT_SET_UP,
  waitlistSuccess,
} from './_lib/messages';

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === 'string' ? value.trim() : '';
}

function absoluteUrl(path: string): string {
  return new URL(path, site.url).toString();
}

function logFailure(what: string, error: unknown): void {
  console.error(`[join] ${what}:`, error instanceof Error ? error.message : error);
}

/**
 * The waitlist for the full cause areas. When the recount fails or finds none, the form offers
 * every cause the organization lists, but only causes the recount found are named as full.
 */
async function waitlistOffer(organization: MatchResultOrganization) {
  let full: string[] = [];
  try {
    full = await fullCausesFor(organization.cause_areas, await readFeaturedCap());
  } catch (error) {
    logFailure('Could not read the Featured cap', error);
  }
  return {
    waitlist: {
      orgId: organization.id,
      causes: waitlistCauses(full.length > 0 ? full : organization.cause_areas),
    },
    fullCauseLabels: full.map(causeLabel),
  };
}

export async function startCheckout(
  _previous: CheckoutState,
  formData: FormData,
): Promise<CheckoutState> {
  const tier = field(formData, 'tier');
  const orgField = field(formData, 'orgId');
  const values: CheckoutValues = {
    orgId: orgField || null,
    featured: formData.get('featured') === 'on',
  };
  if (!isPaidTier(tier)) return checkoutErrorState('invalid_tier', { values });

  const user = await getUser();
  if (!user) {
    return checkoutErrorState('signed_out', {
      values,
      loginHref: loginPath(`/join/start?tier=${tier}`),
    });
  }

  if (!isUuid(orgField)) return checkoutErrorState('org_required', { values });
  const [organization] = await data.getOrganizationsByIds([orgField]);
  if (!organization) return checkoutErrorState('org_not_found', { values });

  let url: string | null = null;
  try {
    const session = await createMembershipCheckout({
      orgId: organization.id,
      userId: user.id,
      tier,
      featured: values.featured,
      successUrl: absoluteUrl('/join/success'),
      cancelUrl: absoluteUrl('/join'),
      customerEmail: user.email ?? null,
    });
    url = session.url;
  } catch (error) {
    if (error instanceof StripeSetupError) {
      if (error.code === 'featured_cap_reached') {
        const { waitlist, fullCauseLabels } = await waitlistOffer(organization);
        return checkoutErrorState('featured_cap_reached', { values, waitlist, fullCauseLabels });
      }
      return checkoutErrorState(error.code, {
        values,
        loginHref: loginPath(`/join/start?tier=${tier}`),
      });
    }
    logFailure('Checkout could not start', error);
    return checkoutErrorState('unexpected', { values });
  }

  if (!url) {
    logFailure('Checkout could not start', 'Stripe returned a session without a url');
    return checkoutErrorState('unexpected', { values });
  }
  // Outside the try: redirect throws to end the action.
  redirect(url);
}

const emailSchema = z.email().max(254);

/** Postgres unique_violation, which PostgREST passes through as the error code. */
const UNIQUE_VIOLATION = '23505';

export async function joinFeaturedWaitlist(
  _previous: WaitlistState,
  formData: FormData,
): Promise<WaitlistState> {
  const email = field(formData, 'email');
  const cause = field(formData, 'cause');
  const orgField = field(formData, 'orgId');
  const values = { email, cause };

  const emailError = emailSchema.safeParse(email).success ? null : WAITLIST_EMAIL_ERROR;
  const causeError = isCauseKey(cause) ? null : WAITLIST_CAUSE_ERROR;
  if (emailError || causeError) {
    return { status: 'error', message: null, emailError, causeError, values };
  }

  const supabase = await createClient();
  if (!supabase) {
    return {
      status: 'error',
      message: WAITLIST_NOT_SET_UP,
      emailError: null,
      causeError: null,
      values,
    };
  }

  try {
    // An organization id that no longer matches an active profile is dropped, not refused.
    let orgId: string | null = null;
    if (isUuid(orgField)) {
      const [organization] = await data.getOrganizationsByIds([orgField]);
      orgId = organization?.id ?? null;
    }
    const { error } = await supabase
      .from('featured_waitlist')
      .insert({ email, cause_area: cause, org_id: orgId });
    // Already on the list for this organization and cause: nothing more to record.
    if (error && error.code !== UNIQUE_VIOLATION) throw new Error(error.message);
  } catch (error) {
    logFailure('Could not add to the Featured waitlist', error);
    return {
      status: 'error',
      message: WAITLIST_FAILED,
      emailError: null,
      causeError: null,
      values,
    };
  }

  return { status: 'success', message: waitlistSuccess(causeLabel(cause)) };
}
