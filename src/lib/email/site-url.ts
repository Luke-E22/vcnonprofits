// The site name and URL every email signs off with, from the shared site config.

import { site } from '@/config/site';

export const SITE_NAME = site.name;

/** The site origin without a trailing slash. */
export function siteUrl(): string {
  return site.url.replace(/\/+$/, '');
}
