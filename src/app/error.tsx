'use client';

import { useEffect } from 'react';
// Container and Section come from their own files, not the site barrel: this is a client
// component, and the barrel reaches Header and its server-only account link.
import { Container } from '@/components/site/Container';
import { Section } from '@/components/site/Section';
import { Button } from '@/components/ui';

interface ErrorPageProps {
  error: unknown;
  /** Clears the error and re-renders the segment. */
  reset: () => void;
  /** Re-fetches the segment before re-rendering it. Newer Next.js versions pass this too. */
  retry?: () => void;
}

export default function ErrorPage({ error, reset, retry }: ErrorPageProps) {
  // Nothing reports this error anywhere yet, so the copy below makes no claim that it was logged.
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <Section>
      <Container>
        <h1 className="t-display">Something went wrong on our side.</h1>
        <p className="t-lead vcn-prose mt-space-4 text-ink-muted">
          You can try the page again or head back to the start.
        </p>
        <div className="mt-space-5 flex flex-wrap gap-space-3">
          <Button variant="secondary" onClick={() => (retry ?? reset)()}>
            Try again
          </Button>
          <Button href="/" variant="quiet" icon="arrow">
            Return home
          </Button>
        </div>
      </Container>
    </Section>
  );
}
