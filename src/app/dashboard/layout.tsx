import type { ReactNode } from 'react';

import { PageHeader } from '@/components/content';
import { Tabs } from '@/components/dashboard/Tabs';
import { getProfile } from '@/lib/auth/session';

import { getDashboardOrganization } from './_lib/member';

// The member dashboard (SPEC 5.11): the one h1, the organization's name as the eyebrow, and the
// tab bar. The sign-in check lives in each page, not here, because a layout does not re-render on
// navigation between tabs and does not know which tab to send a signed-out visitor back to. The
// profile and organization reads are cached per request, so the page reuses them.
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const profile = await getProfile();
  const organization = profile?.org_id ? await getDashboardOrganization(profile.org_id) : null;
  return (
    <>
      <PageHeader
        eyebrow={organization?.name}
        title="Dashboard"
        className="pb-space-6 md:pb-space-6"
      />
      <div className="vcn-container">
        <Tabs />
      </div>
      <div className="vcn-container py-space-8 md:py-space-9">{children}</div>
    </>
  );
}
