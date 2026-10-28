import { ArrowRight } from 'lucide-react';
import { Button } from '../ui/Button';
import { Container } from './Container';
import { Section } from './Section';

export interface ErrorMessageProps {
  /** Runs when the person presses Try again. */
  onRetry: () => void;
  /**
   * Render Return home as a plain anchor, a full page load, instead of a next/link Button. The root
   * error page uses it, since the client router may be part of what failed.
   */
  plainHomeLink?: boolean;
}

/**
 * The error copy in voice, shared by src/app/error.tsx and src/app/global-error.tsx so the two
 * pages never drift apart. Nothing reports errors anywhere yet, so it makes no claim that one was
 * logged. Only client components render it: onRetry is a function.
 */
export function ErrorMessage({ onRetry, plainHomeLink = false }: ErrorMessageProps) {
  return (
    <Section>
      <Container>
        <h1 className="t-display">Something went wrong on our side.</h1>
        <p className="t-lead vcn-prose mt-space-4 text-ink-muted">
          You can try the page again or head back to the start.
        </p>
        <div className="mt-space-5 flex flex-wrap gap-space-3">
          <Button variant="secondary" onClick={onRetry}>
            Try again
          </Button>
          {plainHomeLink ? (
            // A full page load on purpose: the client router may be part of what failed.
            // eslint-disable-next-line @next/next/no-html-link-for-pages
            <a href="/" className="vcn-btn vcn-btn-quiet">
              Return home
              <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
            </a>
          ) : (
            <Button href="/" variant="quiet" icon="arrow">
              Return home
            </Button>
          )}
        </div>
      </Container>
    </Section>
  );
}
