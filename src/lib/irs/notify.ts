// The SPEC 12 notice to the member of a claimed profile that an IRS refresh hid: the profile is
// hidden, nothing is deleted, the claim stays theirs. The monthly cron route
// (src/app/api/cron/irs-refresh) and the admin Data screen's manual refresh (src/lib/admin/imports.ts)
// both pass it to runImport as notify. scripts/seed-irs.ts runs outside Next.js and sends the same
// template through Resend itself.

import 'server-only';

import { organizationRevoked, sendEmail } from '@/lib/email';
import type { HiddenOrganization } from './run-import';

/** Resolves true when the notice went out; false without an address, a key, or on a failed send. */
export async function notifyHiddenProfile(organization: HiddenOrganization): Promise<boolean> {
  if (!organization.email) return false;
  const result = await sendEmail({
    to: organization.email,
    ...organizationRevoked({ orgName: organization.name }),
  });
  return 'sent' in result && result.sent;
}
