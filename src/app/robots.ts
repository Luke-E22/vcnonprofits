import type { MetadataRoute } from 'next';
import { site } from '@/config/site';

/** Signed-in areas, the API, the styleguide and the private quiz results stay out of search. */
const DISALLOWED_PATHS = ['/admin', '/dashboard', '/api', '/styleguide', '/match/results'] as const;

export default function robots(): MetadataRoute.Robots {
  const origin = site.url.replace(/\/+$/, '');
  return {
    rules: { userAgent: '*', allow: '/', disallow: [...DISALLOWED_PATHS] },
    sitemap: `${origin}/sitemap.xml`,
  };
}
