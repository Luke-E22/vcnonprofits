import { Container, Section } from '@/components/site';
import { Button } from '@/components/ui';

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
