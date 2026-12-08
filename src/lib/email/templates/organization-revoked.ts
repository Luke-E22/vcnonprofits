import { composeEmail, paragraph, type EmailContent } from '../compose';

export type OrganizationRevokedInput = { orgName: string };

/** Sent when the monthly IRS refresh no longer lists the organization as active (SPEC 12). */
export function organizationRevoked({ orgName }: OrganizationRevokedInput): EmailContent {
  return composeEmail({
    subject: `We have hidden the ${orgName} profile for now`,
    blocks: [
      paragraph(
        `The latest IRS Exempt Organizations Business Master File no longer lists ${orgName} as active.`,
      ),
      paragraph(
        'We hid the profile from the Directory and Donor Match. We deleted nothing, and your claim stays yours.',
      ),
      paragraph(
        'If the IRS record is wrong, or the IRS has since corrected it, reply to this email with your determination letter or the IRS notice and we will review it.',
      ),
    ],
  });
}
