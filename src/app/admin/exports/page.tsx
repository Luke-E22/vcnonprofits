import type { Metadata } from 'next';
import { AdminUnavailable } from '@/components/admin/AdminUnavailable';
import { getAdminContext } from '@/lib/admin/guard';
import { MEMBERS_HEADER, PROSPECTS_HEADER } from '@/lib/admin/exports';

export const metadata: Metadata = {
  title: 'Exports',
  description: 'Download the Prospects CSV for the CRM and the members CSV.',
};

export default async function AdminExportsPage() {
  const context = await getAdminContext('/admin/exports');
  const heading = (
    <h2 id="exports-heading" className="t-heading-1">
      Exports
    </h2>
  );
  if (context.kind !== 'ready') {
    return (
      <section aria-labelledby="exports-heading" className="flex flex-col gap-space-5">
        {heading}
        <AdminUnavailable reason={context.kind} />
      </section>
    );
  }

  return (
    <section aria-labelledby="exports-heading" className="flex flex-col gap-space-5">
      {heading}
      <p className="t-body vcn-prose text-ink-muted">
        Each file is built when you download it, named with today&apos;s date, and opens in any
        spreadsheet or the Notion CSV import.
      </p>
      <ul className="vcn-prose flex flex-col gap-space-5">
        <li className="flex flex-col gap-space-2">
          {/*
            A plain anchor with the Button classes, for the 44px target: Button would render a
            next/link for this path, and a prefetch would run the export.
          */}
          <a
            href="/admin/exports/prospects.csv"
            download
            className="vcn-btn vcn-btn-secondary w-fit"
          >
            Download the Prospects CSV
          </a>
          <span className="t-body-sm text-ink-muted">
            Every active organization that has not verified its profile, for the Notion CRM.
            Columns: {PROSPECTS_HEADER.join(', ')}.
          </span>
        </li>
        <li className="flex flex-col gap-space-2">
          <a href="/admin/exports/members.csv" download className="vcn-btn vcn-btn-secondary w-fit">
            Download the members CSV
          </a>
          <span className="t-body-sm text-ink-muted">
            Every organization with a membership. Columns: {MEMBERS_HEADER.join(', ')}.
          </span>
        </li>
      </ul>
    </section>
  );
}
