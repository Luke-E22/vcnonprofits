import type { Metadata } from 'next';
import { Notice, SubmitButton } from '@/components/form';
import { Stat } from '@/components/ui';
import { AdminActionForm } from '@/components/admin/AdminActionForm';
import { AdminUnavailable } from '@/components/admin/AdminUnavailable';
import { ExtraStatForm } from '@/components/admin/ExtraStatForm';
import { MAX_EXTRA_STATS, type ExtraStatDirection } from '@/lib/admin/extra-stats';
import { readExtraStats } from '@/lib/admin/extra-stats-store';
import { getAdminContext } from '@/lib/admin/guard';
import type { ExtraStat } from '@/lib/data/types';
import { addExtraStat, moveExtraStat, removeExtraStat, updateExtraStat } from './actions';

export const metadata: Metadata = {
  title: 'Sector numbers',
  description:
    'Add, edit, order and remove the sourced numbers About shows under Sector numbers after the home page Stats.',
};

interface RowProps {
  stat: ExtraStat;
  index: number;
  count: number;
  version: string;
}

function MoveForm({
  stat,
  index,
  version,
  direction,
}: Omit<RowProps, 'count'> & {
  direction: ExtraStatDirection;
}) {
  return (
    <AdminActionForm action={moveExtraStat} showSuccess={false}>
      <input type="hidden" name="index" value={index} />
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="direction" value={direction} />
      <SubmitButton
        variant="quiet"
        pendingLabel="Moving"
        aria-label={`Move ${stat.label} ${direction}`}
      >
        {direction === 'up' ? 'Move up' : 'Move down'}
      </SubmitButton>
    </AdminActionForm>
  );
}

/**
 * One number, drawn with the Stat component as About draws it (one column of About's three at the
 * widest), then its actions. Rows are keyed by position: a move or a removal shows the number now
 * in that place, and an open edit keeps its message after a save.
 */
function StatRow({ stat, index, count, version }: RowProps) {
  return (
    <li className="grid gap-space-4 border-t border-line pt-space-5 lg:grid-cols-3">
      <div className="flex [&>.vcn-stat]:flex-1">
        <Stat value={stat.value} label={stat.label} source={stat.source} />
      </div>
      <div className="flex flex-col items-start gap-space-3 lg:col-span-2">
        <div className="flex flex-wrap items-start gap-space-2">
          {index > 0 ? (
            <MoveForm stat={stat} index={index} version={version} direction="up" />
          ) : null}
          {index < count - 1 ? (
            <MoveForm stat={stat} index={index} version={version} direction="down" />
          ) : null}
          <AdminActionForm action={removeExtraStat} showSuccess={false}>
            <input type="hidden" name="index" value={index} />
            <input type="hidden" name="version" value={version} />
            <SubmitButton
              variant="quiet"
              pendingLabel="Removing"
              aria-label={`Remove ${stat.label}`}
            >
              Remove
            </SubmitButton>
          </AdminActionForm>
        </div>
        <details className="w-full">
          <summary className="vcn-btn vcn-btn-quiet w-fit list-none [&::-webkit-details-marker]:hidden">
            Edit<span className="sr-only"> {stat.label}</span>
          </summary>
          <div className="pt-space-3">
            <ExtraStatForm
              action={updateExtraStat}
              edit={{ stat, index, version }}
              aria-label={`Edit ${stat.label}`}
              submitLabel="Save"
            />
          </div>
        </details>
      </div>
    </li>
  );
}

export default async function AdminStatsPage() {
  const context = await getAdminContext('/admin/stats');
  const heading = (
    <h2 id="stats-heading" className="t-heading-1">
      Sector numbers
    </h2>
  );
  if (context.kind !== 'ready') {
    return (
      <section aria-labelledby="stats-heading" className="flex flex-col gap-space-5">
        {heading}
        <AdminUnavailable reason={context.kind} />
      </section>
    );
  }

  const { stats, dropped, version } = await readExtraStats(context.admin);
  const full = stats.length >= MAX_EXTRA_STATS;
  // Entries a hand-written row holds that About leaves out (a label, number or source missing).
  const droppedTitle =
    dropped === 1
      ? '1 stored entry is missing a label, a number or a source, so About leaves it out.'
      : `${dropped} stored entries are missing a label, a number or a source, so About leaves them out.`;

  return (
    <div className="flex flex-col gap-space-7">
      <section aria-labelledby="stats-heading" className="flex flex-col gap-space-5">
        {heading}
        <p className="t-body vcn-prose text-ink-muted">
          About shows these under Sector numbers, after the home page numbers, in this order and
          exactly as they look here. Every number names its source and the date of the data.
        </p>
        {dropped > 0 ? (
          <Notice tone="gold" title={droppedTitle}>
            <p>
              Your next change on this screen saves the list without{' '}
              {dropped === 1 ? 'it.' : 'them.'}
            </p>
          </Notice>
        ) : null}
        {stats.length === 0 ? (
          <p className="t-body">
            You have not published any extra numbers. About shows the home page numbers until you
            add one.
          </p>
        ) : (
          <>
            <ol
              aria-label="Extra numbers, in the order About shows them"
              className="flex flex-col gap-space-5"
            >
              {stats.map((stat, index) => (
                <StatRow
                  key={index}
                  stat={stat}
                  index={index}
                  count={stats.length}
                  version={version}
                />
              ))}
            </ol>
            <p className="t-caption text-ink-muted">
              {stats.length} of {MAX_EXTRA_STATS} extra numbers published.
            </p>
          </>
        )}
      </section>

      <section aria-labelledby="add-stat-heading" className="flex flex-col gap-space-5">
        <h3 id="add-stat-heading" className="t-heading-2">
          Add a number
        </h3>
        {full ? (
          <p className="t-body">
            About shows at most {MAX_EXTRA_STATS} extra numbers. Remove one to add another.
          </p>
        ) : (
          <ExtraStatForm
            action={addExtraStat}
            aria-label="Add a number"
            submitLabel="Add the number"
          />
        )}
      </section>
    </div>
  );
}
