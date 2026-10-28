import { button, composeEmail, paragraph, type EmailContent } from '../compose';

export type ClaimApprovedInput = { orgName: string; joinUrl: string };

/** The sentence SPEC 5.10 asks for after approval. */
export const CLAIM_APPROVED_CLOSING =
  'Your profile is verified. Join to post news and sign the agenda.';

/** Sent when a claim is approved, by domain match or by an admin. */
export function claimApproved({ orgName, joinUrl }: ClaimApprovedInput): EmailContent {
  return composeEmail({
    subject: `Your claim for ${orgName} is approved`,
    blocks: [
      paragraph(
        `Your claim for ${orgName} is approved. The profile now shows as verified by the organization, and you can update it from your dashboard.`,
      ),
      button('Join the coalition', joinUrl),
      paragraph(CLAIM_APPROVED_CLOSING),
    ],
  });
}
