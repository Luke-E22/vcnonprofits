import { site } from '@/config/site';

/**
 * The coalition's own schema.org Organization, rendered once by the root layout. Organization,
 * not NGO: the legal entity is still open (SPEC 14 item 7). No sameAs: the codebase names no
 * official social profile yet, and none is invented. A Directory profile's JSON-LD describes the
 * listed organization (src/app/directory/[slug]/profile.ts) and is separate from this one.
 */
export function siteOrganizationJsonLd(origin: string = site.url) {
  const home = `${origin.replace(/\/+$/, '')}/`;
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${home}#organization`,
    name: site.name,
    url: home,
    founder: {
      '@type': 'Person',
      '@id': 'https://lukeerickson.com/#person',
      name: 'Luke Erickson',
      url: 'https://lukeerickson.com/',
    },
    areaServed: {
      '@type': 'AdministrativeArea',
      name: 'Ventura County, California',
    },
  };
}

/**
 * JSON for a script element. "<", ">" and "&" are escaped, so no value can close the element.
 */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}
