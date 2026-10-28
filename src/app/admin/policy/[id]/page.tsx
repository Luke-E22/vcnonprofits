import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Notice, SubmitButton } from '@/components/form';
import { Button } from '@/components/ui';
import { AdminActionForm } from '@/components/admin/AdminActionForm';
import { AdminUnavailable } from '@/components/admin/AdminUnavailable';
import { PolicyDeleteForm } from '@/components/admin/PolicyDeleteForm';
import { PolicyForm } from '@/components/admin/PolicyForm';
import { isUuid } from '@/lib/data/shared';
import { getAdminContext } from '@/lib/admin/guard';
import { POLICY_STATUS_LABELS, publishBlockers } from '@/lib/admin/policy';
import type { PolicyPosition, PolicyStatus } from '@/lib/supabase/types';
import {
  deletePolicyPosition,
  markPolicyAdopted,
  publishPolicyPosition,
  updatePolicyPosition,
} from '../actions';

export const metadata: Metadata = {
  title: 'Edit position',
  description: 'Edit one Policy Agenda position, publish it, mark it adopted or delete it.',
};

export default async function AdminPolicyPositionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const context = await getAdminContext(`/admin/policy/${encodeURIComponent(id)}`);
  if (context.kind !== 'ready') {
    return (
      <section aria-labelledby="position-heading" className="flex flex-col gap-space-5">
        <h2 id="position-heading" className="t-heading-1">
          Edit position
        </h2>
        <AdminUnavailable reason={context.kind} />
      </section>
    );
  }
  if (!isUuid(id)) notFound();
  const { data, error } = await context.admin
    .from('policy_positions')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(`Could not read the position: ${error.message}`);
  if (!data) notFound();
  const position = data as PolicyPosition;
  const blockers = publishBlockers(position);
  const status = POLICY_STATUS_LABELS[position.status as PolicyStatus] ?? position.status;
  const isPublic = position.status === 'published' || position.status === 'adopted';

  return (
    <div className="flex flex-col gap-space-7">
      <section aria-labelledby="position-heading" className="flex flex-col gap-space-5">
        <div>
          <Button variant="quiet" href="/admin/policy">
            Back to the Policy Agenda
          </Button>
        </div>
        <h2 id="position-heading" className="t-heading-1">
          {position.title}
        </h2>
        <p className="t-body">
          Status: {status}.{' '}
          {isPublic ? (
            <a
              href={`/about/policy/${position.slug}`}
              className="text-link underline underline-offset-2"
            >
              Open the public page
            </a>
          ) : (
            'The public cannot see it yet.'
          )}
        </p>
        {blockers.length > 0 ? (
          <Notice tone="gold" title="Not ready to publish">
            <ul className="list-disc pl-space-5">
              {blockers.map((blocker) => (
                <li key={blocker.field}>{blocker.message}</li>
              ))}
            </ul>
          </Notice>
        ) : null}
        <div className="flex flex-wrap items-start gap-space-4">
          {/* Publish takes a draft or archived position public; an adopted one stays adopted. */}
          {!isPublic ? (
            <AdminActionForm
              action={publishPolicyPosition}
              aria-label={`Publish ${position.title}`}
            >
              <input type="hidden" name="id" value={position.id} />
              <SubmitButton variant="secondary" pendingLabel="Publishing">
                Publish
              </SubmitButton>
            </AdminActionForm>
          ) : null}
          {position.status !== 'adopted' ? (
            <AdminActionForm
              action={markPolicyAdopted}
              aria-label={`Mark ${position.title} adopted`}
            >
              <input type="hidden" name="id" value={position.id} />
              <SubmitButton variant="quiet" pendingLabel="Saving">
                Mark adopted
              </SubmitButton>
            </AdminActionForm>
          ) : null}
        </div>
      </section>

      <section aria-labelledby="edit-position-heading" className="flex flex-col gap-space-5">
        <h3 id="edit-position-heading" className="t-heading-2">
          Edit
        </h3>
        <PolicyForm
          action={updatePolicyPosition}
          submitLabel="Save changes"
          position={{
            id: position.id,
            slug: position.slug,
            title: position.title,
            summary: position.summary,
            position_md: position.position_md,
            evidence_md: position.evidence_md,
            ask_md: position.ask_md,
            deadline: position.deadline,
            status: position.status,
          }}
        />
      </section>

      <section aria-labelledby="delete-position-heading" className="flex flex-col gap-space-5">
        <h3 id="delete-position-heading" className="t-heading-2">
          Delete
        </h3>
        <p className="t-body vcn-prose text-ink-muted">
          {isPublic
            ? 'The public can read this position. Set its status to archived to take it off the site; an archived position nobody signed can then be deleted.'
            : 'Deleting removes the position for good. A position any organization signed is kept, archived, so the record of who signed stays.'}
        </p>
        {isPublic ? null : (
          <PolicyDeleteForm
            action={deletePolicyPosition}
            positionId={position.id}
            title={position.title}
          />
        )}
      </section>
    </div>
  );
}
