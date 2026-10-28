import { composeEmail, paragraph, type EmailContent } from '../compose';

export type OrganizationRevokedInput = { orgName: string };

/** Sent when the monthly IRS refresh no longer lists the organization as active (SPEC 12). */
export function organizationRevoked({ orgName }: OrganizationRevokedInput): EmailContent {
  return composeEmail({
    subject: `Your profile for ${orgName} is hidden for now`,
    blocks: [
      paragraph(
        `The latest IRS Exempt Organizations Business Master File no longer lists ${orgName} as active.`,
      ),
      paragraph(
        'We hid the profile from the Directory and Donor Match. Nothing was deleted, and your claim stays yours.',
      ),
      paragraph(
        'If the IRS record is wrong or has since been corrected, reply to this email with your determination letter or the IRS notice and we will review it.',
      ),
    ],
  });
}
