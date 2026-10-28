import { PolicyTags, positionHref, signOnLine } from '@/components/policy';
import { Container, Section } from '@/components/site';
import { Button } from '@/components/ui';
import type { PolicyPositionSummary } from '@/lib/data/types';

/**
 * The Policy Agenda teaser on the home page (SPEC 5.1): the current position's title, its Tags,
 * the sign-on count and a quiet Read the position button. Renders nothing without a position.
 */
export interface PolicyTeaserProps {
  position: Pick<
    PolicyPositionSummary,
    'slug' | 'title' | 'status' | 'deadline' | 'signOnCount'
  > | null;
}

export const POLICY_TEASER_HEADING_ID = 'policy-teaser-heading';

export function PolicyTeaser({ position }: PolicyTeaserProps) {
  if (!position) return null;
  return (
    <Section aria-labelledby={POLICY_TEASER_HEADING_ID} className="border-t border-line">
      <Container>
        <div className="flex flex-col items-start gap-space-4 rounded-lg border border-line bg-surface-raised p-space-6 md:p-space-7">
          <p className="t-label text-ink-muted">Policy Agenda</p>
          <h2 id={POLICY_TEASER_HEADING_ID} className="t-heading-1 max-w-3xl">
            {position.title}
          </h2>
          <PolicyTags status={position.status} deadline={position.deadline} />
          <p className="t-body-strong">{signOnLine(position.signOnCount)}</p>
          <Button href={positionHref(position.slug)} variant="quiet" icon="arrow">
            Read the position
          </Button>
        </div>
      </Container>
    </Section>
  );
}
