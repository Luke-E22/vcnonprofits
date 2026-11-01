import { Container, Section } from '@/components/site';
import { Button } from '@/components/ui';

export const MEMBER_STRIP_HEADING_ID = 'claim-heading';

/**
 * The member strip at the foot of the home page (SPEC 5.1), in the second person. The band carries
 * the sand wash gradient (tokens.json gradient-wash) and the words sit on a surface-raised feature
 * panel: the secondary button's pacific label holds 4.5:1 on surface, surface-raised and
 * pacific-soft, the colors the wash is made of.
 */
export function MemberStrip() {
  return (
    <Section
      aria-labelledby={MEMBER_STRIP_HEADING_ID}
      className="vcn-gradient-wash border-t border-line"
    >
      <Container>
        <div className="rounded-lg border border-line bg-surface-raised p-space-6 md:p-space-7">
          <h2 id={MEMBER_STRIP_HEADING_ID} className="t-heading-1">
            Claim your profile
          </h2>
          <p className="t-body vcn-prose mt-space-3">
            Claim your organization&apos;s profile to keep its mission, website and cause areas up
            to date in the Directory.
          </p>
          <div className="mt-space-5">
            <Button href="/claim" variant="secondary" icon="arrow">
              Find your organization
            </Button>
          </div>
        </div>
      </Container>
    </Section>
  );
}
