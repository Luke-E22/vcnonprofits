import { composeEmail, paragraph, type EmailContent } from '../compose';

export type ClaimRejectedInput = { orgName: string; note?: string | null };

/** Sent when an admin rejects a claim, with the reviewer's note when there is one. */
export function claimRejected({ orgName, note }: ClaimRejectedInput): EmailContent {
  const reviewerNote = note?.trim();
  return composeEmail({
    subject: `Your claim for ${orgName} was not approved`,
    blocks: [
      paragraph(`We could not approve your claim for ${orgName}.`),
      ...(reviewerNote ? [paragraph(`Note from the reviewer: ${reviewerNote}`)] : []),
      paragraph(
        'You can claim again with an IRS determination letter or a board resolution that names you. If you think this is a mistake, reply to this email.',
      ),
    ],
  });
}
