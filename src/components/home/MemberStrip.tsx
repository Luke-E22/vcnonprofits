import { Container, Section } from '@/components/site';
import { Button } from '@/components/ui';

export const MEMBER_STRIP_HEADING_ID = 'claim-heading';

/** The member strip at the foot of the home page (SPEC 5.1), in the second person. */
export function MemberStrip() {
  return (
    <Section
      aria-labelledby={MEMBER_STRIP_HEADING_ID}
      className="border-t border-line bg-surface-sunken"
    >
      <Container>
        <h2 id={MEMBER_STRIP_HEADING_ID} className="t-heading-1">
          Claim your profile
        </h2>
        <p className="t-body vcn-prose mt-space-3">
          Claim your organization&apos;s profile to keep its mission, website and cause areas up to
          date in the Directory.
        </p>
        <div className="mt-space-5">
          <Button href="/claim" variant="secondary" icon="arrow">
            Find your organization
          </Button>
        </div>
      </Container>
    </Section>
  );
}
