import type { Metadata } from 'next';
import { Footer, Header, SkipLink } from '@/components/site';
import { PlausibleAnalytics } from '@/components/site/PlausibleAnalytics';
import { THEME_INIT_SCRIPT } from '@/components/site/theme';
import { site } from '@/config/site';
import { serializeJsonLd, siteOrganizationJsonLd } from '@/lib/seo/organization';
import { newsreader, publicSans } from './fonts';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: {
    template: `%s | ${site.name}`,
    default: site.name,
  },
  description: site.tagline,
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    // suppressHydrationWarning: the inline script may set data-theme before React hydrates.
    <html
      lang="en"
      className={`${newsreader.variable} ${publicSans.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* The coalition's Organization, once per page from here, never from a page itself. */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(siteOrganizationJsonLd()) }}
        />
      </head>
      <body className="relative flex min-h-dvh flex-col">
        <SkipLink />
        <Header />
        <main id="main" className="flex-1">
          {children}
        </main>
        <Footer />
        <PlausibleAnalytics />
      </body>
    </html>
  );
}
