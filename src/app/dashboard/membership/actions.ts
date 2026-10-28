'use server';

// The Membership tab's actions (SPEC 5.11, 8.2): open the Stripe Customer Portal, add the Featured
// add-on after the member confirms the prorated charge, and join the Featured waitlist when the
// per-cause cap is reached. The membership row is read through the request client
// (memberships_member_select); Stripe calls go through src/lib/stripe/checkout.

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { site } from '@/config/site';
import { causeLabel } from '@/data/cause-areas';
import {
  StripeSetupError,
  addFeaturedToMembership,
  createPortalSession,
} from '@/lib/stripe/checkout';
import { featuredCausesFull } from '@/lib/stripe/featured';

import { SAVE_FAILED_MESSAGE } from '../_lib/errors';
import { requestFeaturedCapStore } from '../_lib/featured-cap';
import { resolveActionMember } from '../_lib/member';
import {
  FEATURED_ALREADY_GRANTED_MESSAGE,
  FEATURED_DECLINED_MESSAGE,
  FEATURED_NOT_ON_SALE_MESSAGE,
  NO_BILLING_MESSAGE,
  holdsFeaturedWithoutAddon,
} from '../_lib/membership';
import { featuredConfirmSchema, waitlistSchema } from '../_lib/schemas';
import {
  CHECK_FIELDS_MESSAGE,
  actionError,
  actionSuccess,
  fieldErrorsFrom,
  formValues,
  type ActionState,
  type FeaturedState,
} from '../_lib/state';

const MEMBERSHIP_PATH = '/dashboard/membership';

function returnUrl(): string {
  return `${site.url.replace(/\/+$/, '')}${MEMBERSHIP_PATH}`;
}

/**
 * Open the Customer Portal for upgrades, downgrades, card changes, invoices and cancellation. It
 * reads nothing from the form, so it ignores the arguments useActionState passes.
 */
export async function openBillingPortal(): Promise<ActionState> {
  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message);
  const { supabase, orgId } = resolved.member;

  const { data: membership, error } = await supabase
    .from('memberships')
    .select('tier, status, stripe_customer_id')
    .eq('org_id', orgId)
    .maybeSingle();
  if (error) return actionError(SAVE_FAILED_MESSAGE);
  const billable =
    membership?.stripe_customer_id &&
    membership.tier !== 'founding' &&
    membership.status !== 'comped';
  if (!membership || !billable) return actionError(NO_BILLING_MESSAGE);

  let url: string;
  try {
    ({ url } = await createPortalSession({
      customerId: membership.stripe_customer_id,
      returnUrl: returnUrl(),
    }));
  } catch (portalError) {
    if (portalError instanceof StripeSetupError && portalError.code === 'no_customer') {
      return actionError(NO_BILLING_MESSAGE);
    }
    if (portalError instanceof StripeSetupError) {
      return actionError(
        'Billing is not set up on this site yet, so the billing page cannot open.',
      );
    }
    return actionError('Stripe did not open the billing page. Try again in a minute.');
  }
  redirect(url);
}

/** The cause area labels among the organization's causes whose Featured cap is reached. */
async function fullCauseLabels(
  supabase: Parameters<typeof requestFeaturedCapStore>[0],
  orgId: string,
): Promise<string[]> {
  const { data: org } = await supabase
    .from('organizations')
    .select('cause_areas')
    .eq('id', orgId)
    .maybeSingle();
  const full = await featuredCausesFull(org?.cause_areas ?? [], requestFeaturedCapStore(supabase));
  return full.map(causeLabel);
}

/** Add Featured to the live subscription, charging the saved card now, after the confirm box. */
export async function addFeatured(
  _previous: FeaturedState,
  formData: FormData,
): Promise<FeaturedState> {
  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message);
  const { supabase, orgId } = resolved.member;

  const parsed = featuredConfirmSchema.safeParse({ confirm: formData.get('confirm') });
  if (!parsed.success) {
    return actionError(CHECK_FIELDS_MESSAGE, fieldErrorsFrom(parsed.error.issues));
  }

  const { data: membership, error } = await supabase
    .from('memberships')
    .select('status, featured_addon')
    .eq('org_id', orgId)
    .maybeSingle();
  if (error) return actionError(SAVE_FAILED_MESSAGE);
  if (membership?.featured_addon) return actionSuccess('Featured is already on your membership.');
  if (membership?.status !== 'active' && membership?.status !== 'trialing') {
    return actionError('The Featured add-on needs an active membership.');
  }

  // Founding partners and organizations with an admin comp are Featured already. Stripe knows
  // nothing about either, so the check is made here, before the card is charged.
  const { data: organization, error: orgError } = await supabase
    .from('organizations')
    .select('featured_comped, founding_partner')
    .eq('id', orgId)
    .maybeSingle();
  if (orgError || !organization) return actionError(SAVE_FAILED_MESSAGE);
  if (
    holdsFeaturedWithoutAddon({
      featured_comped: organization.featured_comped === true,
      founding_partner: organization.founding_partner === true,
    })
  ) {
    return actionSuccess(FEATURED_ALREADY_GRANTED_MESSAGE);
  }

  try {
    const result = await addFeaturedToMembership({ orgId });
    revalidatePath(MEMBERSHIP_PATH);
    return actionSuccess(
      result.added
        ? 'Featured is added and the prorated charge went through. The gold Featured tag appears on your profile and in Donor Match within a few minutes.'
        : 'Featured is already on your membership.',
    );
  } catch (featuredError) {
    if (!(featuredError instanceof StripeSetupError)) {
      return actionError('Stripe did not answer. Nothing changed. Try again in a minute.');
    }
    switch (featuredError.code) {
      case 'payment_failed':
        return actionError(FEATURED_DECLINED_MESSAGE);
      case 'featured_cap_reached': {
        const capFull = await fullCauseLabels(supabase, orgId).catch(() => []);
        return {
          ...actionError('Featured placement is full for your cause areas. Join the waitlist.'),
          capFull,
        };
      }
      case 'membership_not_active':
        return actionError('The Featured add-on needs an active membership.');
      case 'price_not_configured':
      case 'stripe_not_configured':
        return actionError(FEATURED_NOT_ON_SALE_MESSAGE);
      default:
        return actionError('Featured could not be added. Nothing changed.');
    }
  }
}

/** Join the Featured waitlist, one row per cause area that is full (SPEC 8.1). */
export async function joinFeaturedWaitlist(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const values = formValues(formData);
  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message, {}, values);
  const { supabase, orgId } = resolved.member;

  const parsed = waitlistSchema.safeParse({ email: formData.get('email') });
  if (!parsed.success) {
    return actionError(CHECK_FIELDS_MESSAGE, fieldErrorsFrom(parsed.error.issues), values);
  }

  const { data: org, error: readError } = await supabase
    .from('organizations')
    .select('cause_areas')
    .eq('id', orgId)
    .maybeSingle();
  if (readError || !org) return actionError(SAVE_FAILED_MESSAGE, {}, values);
  let full: string[];
  try {
    full = await featuredCausesFull(org.cause_areas ?? [], requestFeaturedCapStore(supabase));
  } catch {
    return actionError(SAVE_FAILED_MESSAGE, {}, values);
  }

  const causes: Array<string | null> = full.length > 0 ? full : [null];
  const rows = causes.map((cause) => ({
    org_id: orgId,
    email: parsed.data.email,
    cause_area: cause,
  }));
  const { error } = await supabase.from('featured_waitlist').insert(rows);
  if (error) return actionError(SAVE_FAILED_MESSAGE, {}, values);

  return actionSuccess(
    full.length > 0
      ? `You are on the Featured waitlist for ${full.map(causeLabel).join(', ')}.`
      : 'You are on the Featured waitlist.',
    values,
  );
}
