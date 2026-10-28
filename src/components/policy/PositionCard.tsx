import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import type { PolicyPositionSummary } from '@/lib/data/types';

import { positionHref, signOnLine } from './format';
import { PolicyTags } from './PolicyTags';

/**
 * One position in the About list (SPEC 5.8): title, the one-line summary, its Tags and the
 * sign-on count. The whole card links to the position, like an OrgCard, and rests on a line
 * border with the card shadow only on hover.
 */
export interface PositionCardProps {
  position: Pick<
    PolicyPositionSummary,
    'slug' | 'title' | 'summary' | 'status' | 'deadline' | 'signOnCount'
  >;
}

export function PositionCard({ position }: PositionCardProps) {
  return (
    <Link
      href={positionHref(position.slug)}
      className="flex h-full flex-col gap-space-3 rounded-md border border-line bg-surface-raised p-space-5 text-ink no-underline transition-[box-shadow,border-color] duration-150 ease-out hover:border-line-strong hover:shadow-[var(--shadow-card)]"
    >
      <PolicyTags status={position.status} deadline={position.deadline} />
      <h3 className="t-heading-3">{position.title}</h3>
      {position.summary ? <p className="t-body">{position.summary}</p> : null}
      <p className="t-body-sm text-ink-muted">{signOnLine(position.signOnCount)}</p>
      <span className="t-button mt-auto inline-flex items-center gap-space-1 text-pacific">
        Read the position
        <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
      </span>
    </Link>
  );
}
