import { describe, expect, it } from 'vitest';

import {
  domainsMatch,
  emailDomain,
  hostName,
  isInstitutionalHost,
  registrableDomain,
  SHARED_DOMAINS,
  websiteDomain,
} from './domain';

describe('websiteDomain', () => {
  it('strips the protocol, www, the port and the home page', () => {
    expect(websiteDomain('https://www.venturafoodbank.org/?x=1#top')).toBe('venturafoodbank.org');
    expect(websiteDomain('https://www.venturafoodbank.org/index.html')).toBe('venturafoodbank.org');
    expect(websiteDomain('https://www.venturafoodbank.org/home')).toBe('venturafoodbank.org');
    expect(websiteDomain('http://venturafoodbank.org:8080')).toBe('venturafoodbank.org');
    expect(websiteDomain('www.VenturaFoodBank.ORG')).toBe('venturafoodbank.org');
    expect(websiteDomain('venturafoodbank.org/')).toBe('venturafoodbank.org');
    expect(websiteDomain('  https://venturafoodbank.org.  ')).toBe('venturafoodbank.org');
  });

  it('keeps a website on its own registrable domain, with or without www', () => {
    expect(websiteDomain('https://www.foodbank.org.uk')).toBe('foodbank.org.uk');
    expect(websiteDomain('https://foodbank.org.uk/')).toBe('foodbank.org.uk');
    expect(websiteDomain('https://www.venturafoodbank.us')).toBe('venturafoodbank.us');
  });

  it('is null for a page further in than the home page, which may be a chapter of someone else', () => {
    expect(websiteDomain('https://www.nationalgroup.org/chapters/ventura')).toBeNull();
    expect(websiteDomain('https://wish.org/cvs')).toBeNull();
    expect(websiteDomain('https://www.venturafoodbank.org/about/us?x=1#top')).toBeNull();
  });

  it('is null for a website on a subdomain, which sits on a domain others share', () => {
    expect(websiteDomain('https://give.chapter.example.org')).toBeNull();
    expect(websiteDomain('https://events.example.org')).toBeNull();
    expect(websiteDomain('https://ventura.nationalcharity.org')).toBeNull();
    expect(websiteDomain('https://ourstore.myshopify.com')).toBeNull();
    expect(websiteDomain('https://our-nonprofit.someplatform.example')).toBeNull();
  });

  it('is null for a government, military or school website', () => {
    expect(websiteDomain('https://www.parks.ca.gov/foundation')).toBeNull();
    expect(websiteDomain('https://www.cityofventura.ca.gov')).toBeNull();
    expect(websiteDomain('https://www.usa.gov')).toBeNull();
    expect(websiteDomain('https://www.navy.mil')).toBeNull();
    expect(websiteDomain('https://www.csuci.edu')).toBeNull();
    expect(websiteDomain('https://www.vcoe.k12.ca.us/')).toBeNull();
    expect(websiteDomain('https://ci.oxnard.ca.us')).toBeNull();
    expect(websiteDomain('https://www.oxnard.ca.us')).toBeNull();
    expect(websiteDomain('https://www.charity.gov.uk')).toBeNull();
  });

  it('is null for a missing or unusable website', () => {
    expect(websiteDomain(null)).toBeNull();
    expect(websiteDomain(undefined)).toBeNull();
    expect(websiteDomain('')).toBeNull();
    expect(websiteDomain('   ')).toBeNull();
    expect(websiteDomain('localhost')).toBeNull();
    expect(websiteDomain('http://192.168.1.10/')).toBeNull();
    expect(websiteDomain('mailto:info@example.org')).toBeNull();
    expect(websiteDomain('not a website')).toBeNull();
    expect(websiteDomain('ca.us')).toBeNull();
  });

  it('is null for a website on a shared host', () => {
    expect(websiteDomain('https://www.facebook.com/venturafoodbank')).toBeNull();
    expect(websiteDomain('https://venturafoodbank.wixsite.com/home')).toBeNull();
    expect(websiteDomain('sites.google.com/view/our-nonprofit')).toBeNull();
    expect(websiteDomain('https://myshopify.com')).toBeNull();
    expect(registrableDomain('venturafoodbank.wixsite.com')).toBe('wixsite.com');
  });

  it('is null for a site on a hosting platform subdomain, netlify.app beside vercel.app', () => {
    expect(SHARED_DOMAINS.has('netlify.app')).toBe(true);
    expect(SHARED_DOMAINS.has('vercel.app')).toBe(true);
    expect(registrableDomain('venturafoodbank.netlify.app')).toBe('netlify.app');
    expect(websiteDomain('https://venturafoodbank.netlify.app')).toBeNull();
    expect(websiteDomain('https://deploy-preview-3--venturafoodbank.netlify.app/about')).toBeNull();
    expect(websiteDomain('https://netlify.app')).toBeNull();
    expect(websiteDomain('https://venturafoodbank.vercel.app')).toBeNull();
  });
});

describe('registrableDomain', () => {
  it('goes one label deeper under a listed second level and the state names under .us', () => {
    expect(registrableDomain('www.foodbank.org.uk')).toBe('foodbank.org.uk');
    expect(registrableDomain('ci.oxnard.ca.us')).toBe('oxnard.ca.us');
    expect(registrableDomain('a.ny.us')).toBe('a.ny.us');
    expect(registrableDomain('www.vcoe.k12.ca.us')).toBe('vcoe.k12.ca.us');
    expect(registrableDomain('ca.us')).toBeNull();
    expect(registrableDomain('org.uk')).toBeNull();
  });

  it('marks government, military and school names', () => {
    expect(isInstitutionalHost('cdph.ca.gov')).toBe(true);
    expect(isInstitutionalHost('foundation.csuci.edu')).toBe(true);
    expect(isInstitutionalHost('ci.oxnard.ca.us')).toBe(true);
    expect(isInstitutionalHost('www.charity.gov.uk')).toBe(true);
    expect(isInstitutionalHost('venturafoodbank.org')).toBe(false);
    expect(isInstitutionalHost('venturafoodbank.us')).toBe(false);
    expect(isInstitutionalHost('www.edu-foundation.org')).toBe(false);
  });
});

describe('emailDomain', () => {
  it('reads the registrable domain after the last @', () => {
    expect(emailDomain('Jane@VenturaFoodBank.org')).toBe('venturafoodbank.org');
    expect(emailDomain('jane@mail.venturafoodbank.org')).toBe('venturafoodbank.org');
    expect(emailDomain('"odd@name"@example.org')).toBe('example.org');
  });

  it('is null for something that is not an address', () => {
    expect(emailDomain(null)).toBeNull();
    expect(emailDomain('')).toBeNull();
    expect(emailDomain('jane')).toBeNull();
    expect(emailDomain('jane@')).toBeNull();
    expect(emailDomain('@example.org')).toBeNull();
    expect(emailDomain('jane@localhost')).toBeNull();
  });
});

describe('domainsMatch', () => {
  it('matches the same registrable domain, case-insensitively, whatever the subdomains', () => {
    expect(domainsMatch('jane@venturafoodbank.org', 'https://www.venturafoodbank.org/')).toBe(true);
    expect(domainsMatch('JANE@VENTURAFOODBANK.ORG', 'venturafoodbank.org')).toBe(true);
    expect(domainsMatch('jane@staff.venturafoodbank.org', 'http://venturafoodbank.org')).toBe(true);
  });

  it('never matches unrelated people who share a parent domain', () => {
    expect(domainsMatch('jane@cdph.ca.gov', 'https://www.parks.ca.gov/foundation')).toBe(false);
    expect(domainsMatch('jane@cityofventura.ca.gov', 'https://www.cityofventura.ca.gov')).toBe(
      false,
    );
    expect(domainsMatch('jane@x.ny.us', 'https://y.ny.us')).toBe(false);
    expect(domainsMatch('jane@foo.myshopify.com', 'https://bar.myshopify.com')).toBe(false);
    expect(domainsMatch('student@my.csuci.edu', 'https://www.csuci.edu')).toBe(false);
    expect(domainsMatch('staff@nationalcharity.org', 'https://ventura.nationalcharity.org')).toBe(
      false,
    );
    expect(domainsMatch('jane@example.org', 'https://events.example.org')).toBe(false);
  });

  it('does not match a different domain, a lookalike or a different suffix', () => {
    expect(domainsMatch('jane@gmail.com', 'https://venturafoodbank.org')).toBe(false);
    expect(domainsMatch('jane@venturafoodbank.com', 'https://venturafoodbank.org')).toBe(false);
    expect(domainsMatch('jane@notventurafoodbank.org', 'venturafoodbank.org')).toBe(false);
    expect(domainsMatch('jane@venturafoodbank.org.evil.com', 'venturafoodbank.org')).toBe(false);
    expect(domainsMatch('jane@other.org.uk', 'https://foodbank.org.uk')).toBe(false);
  });

  it('never matches when the website is missing or shared', () => {
    expect(domainsMatch('jane@venturafoodbank.org', null)).toBe(false);
    expect(domainsMatch('jane@venturafoodbank.org', '')).toBe(false);
    expect(domainsMatch('someone@gmail.com', 'https://gmail.com')).toBe(false);
    expect(domainsMatch('someone@facebook.com', 'https://facebook.com/ourgroup')).toBe(false);
  });

  it('never auto-approves a claim for a nonprofit whose site is on a netlify.app subdomain', () => {
    // Anyone can publish a netlify.app site, so neither side of the match proves anything.
    expect(domainsMatch('jane@netlify.app', 'https://venturafoodbank.netlify.app')).toBe(false);
    expect(domainsMatch('jane@venturafoodbank.netlify.app', 'venturafoodbank.netlify.app')).toBe(
      false,
    );
    expect(domainsMatch('jane@venturafoodbank.org', 'https://venturafoodbank.netlify.app')).toBe(
      false,
    );
    expect(domainsMatch('jane@netlify.app', 'https://netlify.app')).toBe(false);
  });
});

describe('hostName', () => {
  it('keeps the full lowercase host', () => {
    expect(hostName('HTTPS://WWW.Example.org/path')).toBe('www.example.org');
    expect(hostName('example.org')).toBe('example.org');
    expect(hostName('ftp://example.org')).toBeNull();
  });

  it('takes every dot off the end of the host, and no other character', () => {
    expect(hostName('https://example.org.')).toBe('example.org');
    expect(hostName('https://example.org....')).toBe('example.org');
    expect(hostName(`example.org${'.'.repeat(2000)}`)).toBe('example.org');
    expect(hostName('https://....')).toBeNull();
  });

  it('reads a value of 2,048 characters and refuses a longer one', () => {
    const atTheLimit = `example.org/${'a'.repeat(2048 - 'example.org/'.length)}`;
    expect(atTheLimit).toHaveLength(2048);
    expect(hostName(atTheLimit)).toBe('example.org');
    expect(hostName(`${atTheLimit}a`)).toBeNull();
    expect(hostName(`${'.'.repeat(100_000)}example.org`)).toBeNull();
    expect(websiteDomain(`https://example.org/?q=${'a'.repeat(3000)}`)).toBeNull();
  });

  it('measures the value without the spaces around it', () => {
    const padded = `${' '.repeat(3000)}example.org${' '.repeat(3000)}`;
    expect(hostName(padded)).toBe('example.org');
  });
});
