import { describe, expect, it } from 'vitest';

import { serializeJsonLd, siteOrganizationJsonLd } from './organization';

describe('siteOrganizationJsonLd', () => {
  it('describes the coalition with its home page, founder and area served', () => {
    expect(siteOrganizationJsonLd('https://vcnonprofits.org')).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      '@id': 'https://vcnonprofits.org/#organization',
      name: 'Ventura County Nonprofits',
      url: 'https://vcnonprofits.org/',
      founder: {
        '@type': 'Person',
        '@id': 'https://lukeerickson.com/#person',
        name: 'Luke Erickson',
        url: 'https://lukeerickson.com/',
      },
      areaServed: { '@type': 'AdministrativeArea', name: 'Ventura County, California' },
    });
  });

  it('gives the home page one trailing slash whatever the origin ends with', () => {
    expect(siteOrganizationJsonLd('https://vcnonprofits.org/').url).toBe(
      'https://vcnonprofits.org/',
    );
    expect(siteOrganizationJsonLd('http://localhost:3300').url).toBe('http://localhost:3300/');
  });

  it('names no social profile, since the codebase has none', () => {
    expect(siteOrganizationJsonLd()).not.toHaveProperty('sameAs');
  });
});

describe('serializeJsonLd', () => {
  it('escapes markup so a value cannot close the script element, and still parses', () => {
    const value = { name: '</script><b>A & B</b>' };
    const json = serializeJsonLd(value);
    expect(json).not.toMatch(/[<>&]/);
    expect(JSON.parse(json)).toEqual(value);
  });
});
