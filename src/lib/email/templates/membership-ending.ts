import { button, composeEmail, longDate, paragraph, type EmailContent } from '../compose';

export type MembershipEndingInput = {
  orgName: string;
  /** A Date, or a string already formatted as "October 24, 2026". */
  endsOn: Date | string;
  portalUrl: string;
};

/** Sent when a subscription is set to end at the period's close. */
export function membershipEnding({
  orgName,
  endsOn,
  portalUrl,
}: MembershipEndingInput): EmailContent {
  const date = longDate(endsOn);
  return composeEmail({
    subject: `Your membership ends on ${date}`,
    blocks: [
      paragraph(`The membership for ${orgName} ends on ${date}.`),
      paragraph(
        'After that date the profile stays listed and verified, but posting and Featured placement stop. To keep them, renew before then.',
      ),
      button('Manage your membership', portalUrl),
    ],
  });
}
