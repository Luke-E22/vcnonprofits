'use client';

import { useEffect } from 'react';
// ErrorMessage comes from its own file, not the site barrel: this is a client component, and the
// barrel reaches Header and its server-only account link.
import { ErrorMessage } from '@/components/site/ErrorMessage';

interface ErrorPageProps {
  error: unknown;
  /** Clears the error and re-renders the segment. */
  reset: () => void;
  /** Re-fetches the segment before re-rendering it. Newer Next.js versions pass this too. */
  retry?: () => void;
}

export default function ErrorPage({ error, reset, retry }: ErrorPageProps) {
  // Nothing reports this error anywhere yet, so the copy makes no claim that it was logged.
  useEffect(() => {
    console.error(error);
  }, [error]);

  return <ErrorMessage onRetry={() => (retry ?? reset)()} />;
}
