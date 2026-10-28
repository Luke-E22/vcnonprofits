import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/content';
import { AdminTabs } from '@/components/admin/AdminTabs';
import { site } from '@/config/site';

// Every admin screen reads the session and live rows, so none is ever prerendered.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: {
    template: `%s | Admin | ${site.name}`,
    default: 'Admin',
  },
  description:
    'The coalition admin for organizations, claims, News, the Policy Agenda, Donor Match and the sector numbers on About.',
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <PageHeader
        title="Admin"
        lead="Organizations, claims, News, the Policy Agenda, Donor Match settings, sector numbers, exports and the IRS data."
      />
      <div className="vcn-container pb-space-8 md:pb-space-9">
        <AdminTabs />
        <div className="mt-space-6">{children}</div>
      </div>
    </>
  );
}
