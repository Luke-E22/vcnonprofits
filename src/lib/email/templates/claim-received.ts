import { composeEmail, paragraph, type EmailContent } from '../compose';

export type ClaimReceivedInput = { orgName: string; name: string };

/** Sent when a document claim is submitted and waits for review (SPEC 5.10). */
export function claimReceived({ orgName, name }: ClaimReceivedInput): EmailContent {
  const greeting = name.trim() ? `Hi ${name.trim()},` : 'Hello,';
  return composeEmail({
    subject: `We received your claim for ${orgName}`,
    blocks: [
      paragraph(greeting),
      paragraph(
        `We received your claim for ${orgName}. We review every claim by hand and will email you when it is decided.`,
      ),
      paragraph('Nothing on the profile changes until the claim is approved.'),
      paragraph('If you have a question, reply to this email.'),
    ],
  });
}
