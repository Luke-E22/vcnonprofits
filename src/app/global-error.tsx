'use client';

import { useEffect } from 'react';
// Everything comes from its own file, never the site barrel: this is a client component, and the
// barrel reaches Header and its server-only account link.
import { ErrorMessage } from '@/components/site/ErrorMessage';
import { applyStoredTheme } from '@/components/site/theme';
import { site } from '@/config/site';
import { newsreader, publicSans } from './fonts';
import './globals.css';

interface GlobalErrorProps {
  error: unknown;
  /** Clears the error and re-renders the app. */
  reset: () => void;
  /** Re-fetches the app before re-rendering it. Newer Next.js versions pass this too. */
  retry?: () => void;
}

/**
 * Shown when the root layout itself fails. It replaces the layout, so it brings its own html and
 * body, the global styles, the two brand faces and a title. Metadata exports do not work in an
 * error boundary, so the title is a React title element.
 */
export default function GlobalError({ error, reset, retry }: GlobalErrorProps) {
  // Nothing reports this error anywhere yet, so the copy makes no claim that it was logged.
  useEffect(() => {
    console.error(error);
  }, [error]);

  // The layout's inline theme script does not run here, so apply a stored theme choice once.
  useEffect(() => {
    applyStoredTheme();
  }, []);

  return (
    <html lang="en" className={`${newsreader.variable} ${publicSans.variable}`}>
      <body className="relative flex min-h-dvh flex-col">
        <title>{`Something went wrong | ${site.name}`}</title>
        <main id="main" className="flex-1">
          <ErrorMessage onRetry={() => (retry ?? reset)()} plainHomeLink />
        </main>
      </body>
    </html>
  );
}
