import type { Metadata } from 'next';
// Container and Section come from their own files, not the site barrel, so this page renders
// without the header's server-only account link (and can be tested the same way).
import { Container } from '@/components/site/Container';
import { Section } from '@/components/site/Section';
import { Button } from '@/components/ui';

// The layout's title template makes this "Page not found | Ventura County Nonprofits", so a screen
// reader or a tab strip says the page is missing instead of showing only the site name.
export const metadata: Metadata = {
  title: 'Page not found',
};

export default function NotFound() {
  return (
    <Section>
      <Container>
        <h1 className="t-display">We can&apos;t find that page.</h1>
        <p className="t-lead vcn-prose mt-space-4 text-ink-muted">
          The address may have a typo, or the page may have moved.
        </p>
        <div className="mt-space-5">
          <Button href="/" variant="quiet" icon="arrow">
            Return home
          </Button>
        </div>
      </Container>
    </Section>
  );
}
