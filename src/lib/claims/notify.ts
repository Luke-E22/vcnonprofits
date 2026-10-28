// The emails a new claim sends (SPEC 8.3): claimReceived to the claimant when a claim waits for
// review, and a plain notice to the coalition when an admin address is configured. Neither ever
// throws; sendEmail skips quietly without a Resend key.

import 'server-only';

import { site, type SiteConfig } from '@/config/site';
import { claimReceived, composeEmail, sendEmail, siteUrl } from '@/lib/email';
import { paragraph } from '@/lib/email/compose';
import type { ClaimMethod } from '@/lib/supabase/types';

import type { SendDecisionEmail } from './review';

/**
 * [CONFIRM] SPEC 8.3 and 14 item 8: the address that receives the admin digest and claim notices.
 * src/config/site.ts has no such field yet, so this is null and admin notices are skipped. Once
 * the config gains adminEmail, notices start without a change here.
 */
export function adminNoticeAddress(
  config: SiteConfig & { adminEmail?: string | null } = site,
): string | null {
  return config.adminEmail?.trim() || null;
}

const METHOD_LABELS: Record<ClaimMethod, string> = {
  email_domain: 'Email domain match',
  document: 'Document upload',
};

/** The plain notice an admin gets for a claim that needs review. */
export function adminClaimNotice(input: {
  orgName: string;
  method: ClaimMethod;
  dispute: boolean;
}) {
  return composeEmail({
    subject: `New claim to review: ${input.orgName}`,
    blocks: [
      paragraph(`A claim for ${input.orgName} is waiting for review.`),
      paragraph(`Method: ${METHOD_LABELS[input.method]}.`),
      ...(input.dispute
        ? [paragraph('Someone else already holds this profile, so this claim is a dispute.')]
        : []),
      paragraph(`Review it at ${siteUrl()}/admin/claims.`),
    ],
  });
}

/** claimReceived to the claimant and, when configured, the admin notice. */
export async function notifyClaimPending(input: {
  to: string | null;
  name: string | null;
  orgName: string;
  method: ClaimMethod;
  dispute: boolean;
  send?: SendDecisionEmail;
}): Promise<{ claimant: boolean; admin: boolean }> {
  const send = input.send ?? sendEmail;
  let claimant = false;
  if (input.to) {
    const result = await send({
      to: input.to,
      ...claimReceived({ orgName: input.orgName, name: input.name ?? '' }),
    });
    claimant = 'sent' in result;
  }
  let admin = false;
  const adminTo = adminNoticeAddress();
  if (adminTo) {
    const result = await send({ to: adminTo, ...adminClaimNotice(input) });
    admin = 'sent' in result;
  }
  return { claimant, admin };
}
