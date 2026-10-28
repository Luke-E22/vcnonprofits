import type { Metadata } from 'next';
import { Pagination } from '@/components/content';
import { SubmitButton } from '@/components/form';
import { AdminActionForm } from '@/components/admin/AdminActionForm';
import { AdminCell, AdminRowHeader, AdminTable } from '@/components/admin/AdminTable';
import { AdminUnavailable } from '@/components/admin/AdminUnavailable';
import { formatCount, formatEin } from '@/lib/data/format';
import { getAdminContext } from '@/lib/admin/guard';
import {
  countLines,
  IMPORT_LOG_LIMIT,
  irsRefreshRunsInBackground,
  listImportLogs,
  listPendingReviews,
  REVIEW_PAGE_SIZE,
} from '@/lib/admin/imports';
import type { SearchParamsRecord } from '@/lib/admin/organizations';
import { pageParam, queryString, totalPages } from '@/lib/admin/rows';
import { resolveReview, runIrsRefreshNow } from './actions';

export const metadata: Metadata = {
  title: 'Data',
  description: 'The IRS import log, a manual IRS refresh and the rows waiting for review.',
};

const DATE_TIME = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Los_Angeles',
  timeZoneName: 'short',
});

function dateTime(value: string | null): string {
  if (!value) return 'Not finished';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : DATE_TIME.format(date);
}

export default async function AdminDataPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}) {
  const context = await getAdminContext('/admin/data');
  const heading = (
    <h2 id="data-heading" className="t-heading-1">
      IRS data
    </h2>
  );
  if (context.kind !== 'ready') {
    return (
      <section aria-labelledby="data-heading" className="flex flex-col gap-space-5">
        {heading}
        <AdminUnavailable reason={context.kind} />
      </section>
    );
  }

  const page = pageParam((await searchParams).page);
  const [logs, reviews] = await Promise.all([
    listImportLogs(context.admin),
    listPendingReviews(context.admin, page),
  ]);
  const pages = totalPages(reviews.total, REVIEW_PAGE_SIZE);
  // On a Netlify deploy the button starts the irs-refresh-background function; locally it runs
  // the refresh in the action and reports when it is done (./actions.ts).
  const inBackground = irsRefreshRunsInBackground();

  return (
    <div className="flex flex-col gap-space-7">
      <section aria-labelledby="data-heading" className="flex flex-col gap-space-5">
        {heading}
        <p className="t-body vcn-prose text-ink-muted">
          The monthly refresh re-reads the IRS Exempt Organizations Business Master File, adds new
          county organizations, updates the IRS columns of existing ones and hides the ones that
          left the file. Member-edited fields are never overwritten, and neither is an admin hide or
          merge: the refresh writes the IRS status, never the admin hide.
        </p>
        <AdminActionForm
          action={runIrsRefreshNow}
          className="flex flex-col items-start gap-space-3"
          aria-label="Run the IRS refresh"
        >
          <p className="t-body-sm text-ink-muted">
            {inBackground
              ? 'The run downloads the file in the background and takes a few minutes, one run at a time. While it runs, the import log below shows it as not finished; reload the page to see its counts when it is done.'
              : 'The run downloads the file and can take a few minutes. Keep this page open until it reports.'}
          </p>
          <SubmitButton
            variant="secondary"
            pendingLabel={inBackground ? 'Starting the refresh' : 'Running the refresh'}
          >
            Run the IRS refresh now
          </SubmitButton>
        </AdminActionForm>
      </section>

      <section aria-labelledby="log-heading" className="flex flex-col gap-space-4">
        <h3 id="log-heading" className="t-heading-2">
          Import log
        </h3>
        <p className="t-body-sm text-ink-muted">The last {IMPORT_LOG_LIMIT} runs, newest first.</p>
        {logs.length === 0 ? (
          <p className="t-body">No imports have run yet.</p>
        ) : (
          <AdminTable
            caption="Import log"
            columns={['Started', 'Finished', 'Source', 'Counts', 'Note']}
          >
            {logs.map((log) => {
              const lines = countLines(log.counts);
              return (
                <tr key={log.id}>
                  <AdminRowHeader className="whitespace-nowrap font-normal">
                    {dateTime(log.started_at)}
                  </AdminRowHeader>
                  <AdminCell className="whitespace-nowrap">{dateTime(log.finished_at)}</AdminCell>
                  <AdminCell>{log.source ?? 'Not recorded'}</AdminCell>
                  <AdminCell className="min-w-48">
                    {lines.length > 0 ? (
                      <ul>
                        {lines.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    ) : (
                      'None'
                    )}
                  </AdminCell>
                  <AdminCell className="min-w-60 whitespace-pre-line">
                    {log.note ?? 'None'}
                  </AdminCell>
                </tr>
              );
            })}
          </AdminTable>
        )}
      </section>

      <section aria-labelledby="review-heading" className="flex flex-col gap-space-4">
        <h3 id="review-heading" className="t-heading-2">
          Waiting for review
        </h3>
        <p className="t-body-sm text-ink-muted">
          Rows that matched the county on ZIP but not city, or the reverse.{' '}
          {reviews.total === 1 ? '1 row is' : `${formatCount(reviews.total)} rows are`} unresolved,{' '}
          {REVIEW_PAGE_SIZE} to a page. Resolve a row once you have looked at it.
        </p>
        {reviews.rows.length === 0 ? (
          <p className="t-body">Nothing is waiting for review.</p>
        ) : (
          <AdminTable
            caption="Import review rows"
            columns={['Name', 'EIN', 'City', 'ZIP', 'Reason', 'Resolve']}
          >
            {reviews.rows.map((row) => (
              <tr key={row.id}>
                <AdminRowHeader>{row.name ?? 'No name'}</AdminRowHeader>
                <AdminCell className="whitespace-nowrap font-mono">
                  {row.ein ? formatEin(row.ein) : 'None'}
                </AdminCell>
                <AdminCell>{row.city ?? 'None'}</AdminCell>
                <AdminCell className="font-mono">{row.zip ?? 'None'}</AdminCell>
                <AdminCell>{row.reason ?? 'None'}</AdminCell>
                <AdminCell>
                  <AdminActionForm action={resolveReview} showSuccess={false}>
                    <input type="hidden" name="id" value={row.id} />
                    <SubmitButton
                      variant="quiet"
                      pendingLabel="Saving"
                      aria-label={`Resolve ${row.name ?? row.ein ?? 'this row'}`}
                    >
                      Resolve
                    </SubmitButton>
                  </AdminActionForm>
                </AdminCell>
              </tr>
            ))}
          </AdminTable>
        )}
        <Pagination
          page={page}
          totalPages={pages}
          label="Review pages"
          hrefFor={(target) => `/admin/data${queryString({ page: target > 1 ? target : null })}`}
        />
      </section>
    </div>
  );
}
