import type { Metadata } from 'next';
import { Notice } from '@/components/form';
import { Button } from '@/components/ui';
import { AdminCell, AdminRowHeader, AdminTable } from '@/components/admin/AdminTable';
import { AdminUnavailable } from '@/components/admin/AdminUnavailable';
import { PolicyForm } from '@/components/admin/PolicyForm';
import { formatDateCard } from '@/lib/data/format';
import { getAdminContext } from '@/lib/admin/guard';
import type { SearchParamsRecord } from '@/lib/admin/organizations';
import { POLICY_STATUS_LABELS, publishBlockers } from '@/lib/admin/policy';
import { param } from '@/lib/admin/rows';
import type { PolicyPosition, PolicyStatus } from '@/lib/supabase/types';
import { createPolicyPosition } from './actions';

export const metadata: Metadata = {
  title: 'Policy',
  description: 'Write, publish, mark adopted and delete the positions on the Policy Agenda.',
};

export default async function AdminPolicyPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}) {
  const context = await getAdminContext('/admin/policy');
  const heading = (
    <h2 id="policy-heading" className="t-heading-1">
      Policy Agenda
    </h2>
  );
  if (context.kind !== 'ready') {
    return (
      <section aria-labelledby="policy-heading" className="flex flex-col gap-space-5">
        {heading}
        <AdminUnavailable reason={context.kind} />
      </section>
    );
  }

  const { data, error } = await context.admin
    .from('policy_positions')
    .select('*')
    .order('updated_at', { ascending: false });
  if (error) throw new Error(`Could not read policy positions: ${error.message}`);
  const positions = (data ?? []) as PolicyPosition[];
  // A delete redirects here, since the position it was on is gone.
  const deleted = param((await searchParams).deleted) === '1';

  return (
    <div className="flex flex-col gap-space-7">
      <section aria-labelledby="policy-heading" className="flex flex-col gap-space-5">
        {heading}
        {deleted ? <Notice tone="kelp" title="Position deleted." /> : null}
        <p className="t-body vcn-prose text-ink-muted">
          Every position, most recently changed first. Published and adopted positions are public. A
          position cannot be published while a section is empty or still marked [PLACEHOLDER or
          [CONFIRM.
        </p>
        {positions.length === 0 ? (
          <p className="t-body">No positions yet.</p>
        ) : (
          <AdminTable
            caption="Policy positions"
            columns={['Title', 'Status', 'Deadline', 'Ready to publish', 'Changed', 'Edit']}
          >
            {positions.map((position) => {
              const blockers = publishBlockers(position);
              return (
                <tr key={position.id}>
                  <AdminRowHeader>
                    {position.title}
                    <span className="t-caption block font-mono text-ink-muted">
                      {position.slug}
                    </span>
                  </AdminRowHeader>
                  <AdminCell>
                    {POLICY_STATUS_LABELS[position.status as PolicyStatus] ?? position.status}
                  </AdminCell>
                  <AdminCell className="whitespace-nowrap">
                    {position.deadline ? formatDateCard(position.deadline) : 'None'}
                  </AdminCell>
                  <AdminCell>
                    {blockers.length === 0
                      ? 'Yes'
                      : `No: ${blockers.map((blocker) => blocker.label).join(', ')}`}
                  </AdminCell>
                  <AdminCell className="whitespace-nowrap">
                    {formatDateCard(position.updated_at)}
                  </AdminCell>
                  <AdminCell>
                    <Button
                      variant="quiet"
                      href={`/admin/policy/${position.id}`}
                      aria-label={`Edit ${position.title}`}
                    >
                      Edit
                    </Button>
                  </AdminCell>
                </tr>
              );
            })}
          </AdminTable>
        )}
      </section>

      <section aria-labelledby="new-position-heading" className="flex flex-col gap-space-5">
        <h3 id="new-position-heading" className="t-heading-2">
          New position
        </h3>
        <PolicyForm action={createPolicyPosition} submitLabel="Create the position" />
      </section>
    </div>
  );
}
