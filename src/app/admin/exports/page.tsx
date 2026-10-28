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
            Plain anchors with the Button classes (the same look and 44px target), not the Button
            component: it renders next/link for a same-site path, and the client router turns a
            click on a file into a hard navigation that it skips for a URL it already loaded that
            way, so a second download of the same file in one visit would do nothing. The browser
            follows these anchors itself. The CSV comes back as an attachment, so the page stays
            put, and an error or a sign-in redirect shows in the tab instead of being saved as a
            file.
          */}
          <a className="vcn-btn vcn-btn-secondary w-fit" href="/admin/exports/prospects.csv">
            Download the Prospects CSV
          </a>
          <span className="t-body-sm text-ink-muted">
            Every organization in the public Directory that has not verified its profile, for the
            Notion CRM. Columns: {PROSPECTS_HEADER.join(', ')}.
          </span>
        </li>
        <li className="flex flex-col gap-space-2">
          <a className="vcn-btn vcn-btn-secondary w-fit" href="/admin/exports/members.csv">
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
