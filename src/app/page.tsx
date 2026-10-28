import { Container, NavyBand, Section } from '@/components/site';
import { Button } from '@/components/ui';

// A provisional home. Phase 7 adds the generated Stats, the three latest News items and the
// Policy Agenda teaser (SPEC 5.1). No Stat ships here until its source line is generated.
export default function Home() {
  return (
    <>
      <NavyBand>
        <Container className="py-space-8 md:py-space-10">
          <h1 className="t-display-xl max-w-3xl">
            One voice for every nonprofit in Ventura County.
          </h1>
          <p className="t-lead mt-space-5 max-w-2xl text-on-navy-muted">
            A Policy Agenda that speaks for the sector, a Directory of the county&apos;s nonprofits,
            a News feed of what they publish, and Donor Match for the people who give.
          </p>
          <div className="mt-space-6 flex flex-wrap gap-space-3">
            <Button href="/match" size="lg" icon="arrow">
              Take the quiz
            </Button>
            <Button href="/directory" variant="secondary" size="lg">
              Browse the directory
            </Button>
          </div>
        </Container>
      </NavyBand>

      <Section aria-labelledby="claim-heading">
        <Container>
          <h2 id="claim-heading" className="t-heading-1">
            Claim your profile
          </h2>
          <p className="t-body vcn-prose mt-space-3">
            Claim your organization&apos;s profile to update its mission, website and cause areas,
            post to News and sign the Policy Agenda.
          </p>
          <div className="mt-space-5">
            {/* SPEC 5.1 sends this button to /claim, but SPEC 3 defines only /claim/[slug], which
                needs an organization first. Until a /claim index exists the button goes to the
                Directory, where every unclaimed profile carries "Claim this profile" (SPEC 5.5).
                Recorded under Assumptions in CHANGELOG.md. */}
            <Button href="/directory" variant="secondary" icon="arrow">
              Find your organization
            </Button>
          </div>
        </Container>
      </Section>
    </>
  );
}
