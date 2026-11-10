import { describe, expect, it } from 'vitest';
import {
  checkSite,
  donatePageNamesOrganization,
  normalizeWebsiteField,
  pageNamesOrganization,
  pageTopNamesOrganization,
  robotsAllows,
  SITE_CHECK_ROBOTS_TOKEN,
  type SiteCheckResult,
} from './site-check';
import type { PageFetcher, PageResponse } from './site-fetch';

describe('normalizeWebsiteField', () => {
  it.each([
    ['WWW.ACTIONVC.ORG', 'https://www.actionvc.org'],
    ['mwb.org', 'https://mwb.org'],
    ['www.ReachEveryVillage.com', 'https://www.reacheveryvillage.com'],
    ['www.spiritisteducationalsociety. org', 'https://www.spiritisteducationalsociety.org'],
    ['https : gatherfor. org', 'https://gatherfor.org'],
    ['www . example . org', 'https://www.example.org'],
    ['https//www.sunhorse.org/', 'https://www.sunhorse.org'],
    ['http//example.org', 'http://example.org'],
    ['https:example.org', 'https://example.org'],
    ['HTTPS: WARRIORSINNEED.ORG', 'https://warriorsinneed.org'],
    ['Https:\\\\CCVF.org', 'https://ccvf.org'],
    ['http://https://example.org', 'https://example.org'],
    ['www,example.org', 'https://www.example.org'],
    ['venturacogensoc,org', 'https://venturacogensoc.org'],
    ['ww.capid.org', 'https://www.capid.org'],
    ['ww.com', 'https://ww.com'],
    ['www.example.org.', 'https://www.example.org'],
    ['www.example.org,', 'https://www.example.org'],
    ['(www.example.org)', 'https://www.example.org'],
    ['"www.example.org";', 'https://www.example.org'],
    ['NLCCventura.org; NLCCoxnard.org', 'https://nlccventura.org'],
    ['www.a.org, www.b.org', 'https://www.a.org'],
    ['www.a.org,www.b.org', 'https://www.a.org'],
    ['www.a.org and www.b.org', 'https://www.a.org'],
    ['www.a.org / www.b.org', 'https://www.a.org'],
    ['https://a.org https://b.org', 'https://a.org'],
    ['IS WWW.VENTURAFIRESAFE.ORG', 'https://www.venturafiresafe.org'],
    ['www.ojai rotary.org', 'https://www.ojairotary.org'],
    ['WWW.GUITAR CENTER FOUNDATION.ORG', 'https://www.guitarcenterfoundation.org'],
    ['https: atasc.org atamla', 'https://atasc.org/atamla'],
    ['https: a.org https: b.org', 'https://a.org'],
    [
      'WWW.MOORPARKCOLLEGE.EDU/COMMUNITY/FOUNDATION/',
      'https://www.moorparkcollege.edu/community/foundation/',
    ],
    ['WWW.PVSD.K12.CA.US//DOMAIN/90', 'https://www.pvsd.k12.ca.us/domain/90'],
    ['http://www.conejo.k12.ca.us/acacia/PTA.aspx', 'http://www.conejo.k12.ca.us/acacia/PTA.aspx'],
    ['https://medium.com/@acme', 'https://medium.com/@acme'],
    ['WWW.NEWCO.FOUNDATION', 'https://www.newco.foundation'],
    ['example.org:8080/x', 'https://example.org:8080/x'],
    ['https://example.org/?p=1#top', 'https://example.org/?p=1'],
  ])('repairs %j', (raw, expected) => {
    expect(normalizeWebsiteField(raw)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    '',
    '   ',
    'N/A',
    'n/a',
    'NA',
    'N A',
    'N.A.',
    'N/A.',
    'none',
    'NONE',
    'None',
    'no website',
    'No Web Site',
    'Cindy@LegacyofAbundance.org',
    'INFO@OXNARDROTARY.ORG',
    'mailto:someone@example.org',
    'Prinzing',
    'savetheknollscom',
    'DIRECTOR',
    'UNDER CONSTRUCTION',
    'UPON REQUEST',
    'Ventura County Resource Center',
    'Animal Rescue Volunteers. Inc.',
    'Genesis Programs Inc.',
    'A Heart of An Angel, Inc',
    'AI FINANCIAL, INC.',
    'Ojai Valley Pickleball Inc - 501(c)(3)',
    "St. Columba's Camarillo",
    '1215 East Meta St Apt D',
    '1650 E. Gonzales Rd. Suite 330',
    '77-0031586',
    'xxx-xx-xxxx',
    '192.168.1.1',
    'http://8.8.8.8/page',
    'https://[::1]/',
    'localhost',
    'http://localhost:3000',
    'printer.local',
    'intranet.internal',
    'WWW.GOLDENVCS',
    'www.vcsakj.org9',
    'index.html',
    'ftp://example.org',
    'https://user:secret@example.org',
  ])('gives null for %j', (raw) => {
    expect(normalizeWebsiteField(raw)).toBeNull();
  });

  it('stays fast on a long run of punctuation', () => {
    const started = Date.now();
    expect(normalizeWebsiteField(`${'.'.repeat(200_000)}x y`)).toBeNull();
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('robotsAllows', () => {
  it('allows everything when nothing applies', () => {
    expect(robotsAllows('', '/')).toBe(true);
    expect(robotsAllows('Sitemap: https://x.org/s.xml\n', '/')).toBe(true);
  });

  it('honors Disallow for User-agent: *', () => {
    expect(robotsAllows('User-agent: *\nDisallow: /', '/')).toBe(false);
    expect(robotsAllows('User-agent: *\nDisallow: /private', '/private/x')).toBe(false);
    expect(robotsAllows('User-agent: *\nDisallow: /private', '/public')).toBe(true);
  });

  it('ignores groups for other crawlers', () => {
    expect(robotsAllows('User-agent: GPTBot\nDisallow: /', '/')).toBe(true);
    expect(robotsAllows('User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /', '/')).toBe(
      true,
    );
  });

  it('reads a group that names several crawlers and also *', () => {
    expect(robotsAllows('User-agent: GPTBot\nUser-agent: *\nDisallow: /', '/')).toBe(false);
  });

  it('combines the groups for *', () => {
    const file =
      'User-agent: *\nDisallow: /a\n\nUser-agent: bot\nDisallow: /b\n\nUser-agent: *\nDisallow: /c';
    expect(robotsAllows(file, '/a')).toBe(false);
    expect(robotsAllows(file, '/b')).toBe(true);
    expect(robotsAllows(file, '/c')).toBe(false);
  });

  it('lets the longest match decide', () => {
    const file = 'User-agent: *\nDisallow: /docs\nAllow: /docs/public\nDisallow: /docs/public/old';
    expect(robotsAllows(file, '/docs/x')).toBe(false);
    expect(robotsAllows(file, '/docs/public/x')).toBe(true);
    expect(robotsAllows(file, '/docs/public/old/x')).toBe(false);
  });

  it('lets Allow beat Disallow on a tie, in either order', () => {
    expect(robotsAllows('User-agent: *\nDisallow: /page\nAllow: /page', '/page')).toBe(true);
    expect(robotsAllows('User-agent: *\nAllow: /page\nDisallow: /page', '/page')).toBe(true);
  });

  it('understands * and $', () => {
    const file = 'User-agent: *\nDisallow: /*.pdf$\nDisallow: /a*b/c';
    expect(robotsAllows(file, '/files/report.pdf')).toBe(false);
    expect(robotsAllows(file, '/files/report.pdf?x=1')).toBe(true);
    expect(robotsAllows(file, '/a123b/c/d')).toBe(false);
    expect(robotsAllows(file, '/a123/c')).toBe(true);
    expect(robotsAllows('User-agent: *\nDisallow: /$', '/')).toBe(false);
    expect(robotsAllows('User-agent: *\nDisallow: /$', '/about')).toBe(true);
  });

  it('reads an empty Disallow as allowing everything', () => {
    expect(robotsAllows('User-agent: *\nDisallow:', '/')).toBe(true);
  });

  it('keeps a query string in the comparison', () => {
    expect(robotsAllows('User-agent: *\nDisallow: /search?', '/search?q=a')).toBe(false);
    expect(robotsAllows('User-agent: *\nDisallow: /search?', '/search')).toBe(true);
  });

  it('takes comments, capitals, CRLF, a byte order mark and blank lines in stride', () => {
    const file = '\ufeff# hello\r\nUSER-AGENT: * # all\r\n\r\nDISALLOW: /x # no\r\n';
    expect(robotsAllows(file, '/x')).toBe(false);
    expect(robotsAllows(file, '/y')).toBe(true);
  });

  it('ignores rules that appear before any group', () => {
    expect(robotsAllows('Disallow: /\nUser-agent: *\nAllow: /x', '/')).toBe(true);
  });

  it('compares paths by what their percent-encoding means', () => {
    expect(robotsAllows('User-agent: *\nDisallow: /caf%C3%A9', '/caf\u00e9')).toBe(false);
    expect(robotsAllows('User-agent: *\nDisallow: /caf\u00e9', '/caf%C3%A9/x')).toBe(false);
  });

  describe('the group for this crawler', () => {
    const named = `User-agent: ${SITE_CHECK_ROBOTS_TOKEN}`;

    it('is closed by a group that names it', () => {
      expect(robotsAllows(`${named}\nDisallow: /`, '/')).toBe(false);
    });

    it('reads that group instead of the one for everyone', () => {
      const file = `User-agent: *\nDisallow: /a\n\n${named}\nDisallow: /b`;
      expect(robotsAllows(file, '/a')).toBe(true);
      expect(robotsAllows(file, '/b')).toBe(false);
    });

    it('is opened by a group that names it even when everyone else is closed out', () => {
      expect(robotsAllows(`User-agent: *\nDisallow: /\n\n${named}\nAllow: /`, '/')).toBe(true);
    });

    it('reads a group that names it with no rules as no rules', () => {
      expect(robotsAllows(`User-agent: *\nDisallow: /\n\n${named}\n`, '/')).toBe(true);
    });

    it('combines the groups that name it', () => {
      const file = `${named}\nDisallow: /a\n\nUser-agent: bot\nDisallow: /b\n\n${named}\nDisallow: /c`;
      expect(robotsAllows(file, '/a')).toBe(false);
      expect(robotsAllows(file, '/b')).toBe(true);
      expect(robotsAllows(file, '/c')).toBe(false);
    });

    it.each([
      ['in capitals', 'NONPROFIT-DIRECTORY-LINK-CHECK'],
      ['with a version', 'nonprofit-directory-link-check/1.0'],
      ['by the start of its name', 'nonprofit'],
    ])('finds it named %s', (_label, agent) => {
      expect(robotsAllows(`User-agent: ${agent}\nDisallow: /`, '/')).toBe(false);
    });

    it.each(['nonprofit-directory-link-checker', 'link-check', 'directory'])(
      'is not named by %s',
      (agent) => {
        expect(robotsAllows(`User-agent: ${agent}\nDisallow: /`, '/')).toBe(true);
      },
    );

    it('reads a group that names it and everyone else', () => {
      expect(robotsAllows(`${named}\nUser-agent: *\nDisallow: /x`, '/x')).toBe(false);
    });
  });

  it('stays fast on a pattern built to be slow', () => {
    const file = `User-agent: *\nDisallow: /${'*a'.repeat(5000)}b`;
    const started = Date.now();
    expect(robotsAllows(file, `/${'a'.repeat(5000)}`)).toBe(true);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

function page(title: string, body: string, meta = ''): string {
  return `<!doctype html><html><head><title>${title}</title>${meta}</head><body>${body}</body></html>`;
}

describe('pageNamesOrganization on what a visitor cannot read', () => {
  it.each([
    ['display none', '<div style="display:none">Furry Funding</div>'],
    ['visibility hidden', '<span style="visibility: hidden">Furry Funding</span>'],
    ['the hidden attribute', '<div hidden>Furry Funding</div>'],
    ['aria-hidden', '<span aria-hidden="true">Furry Funding</span>'],
    ['a hidden parent', '<section hidden><div><p>Furry Funding</p></div></section>'],
    ['a form field', '<textarea>Furry Funding</textarea>'],
  ])('does not count the name in %s', (_label, body) => {
    expect(pageNamesOrganization('Furry Funding Inc', page('Welcome', body))).toBe(false);
  });

  it('does not count a meta tag written in a comment', () => {
    const html = page('Welcome', '<!-- <meta name="description" content="Furry Funding"> -->');
    expect(pageNamesOrganization('Furry Funding Inc', html)).toBe(false);
  });

  it.each([
    ['aria-hidden false', '<span aria-hidden="false">Furry Funding</span>'],
    ['a class called hidden', '<span class="hidden">Furry Funding</span>'],
    ['after a hidden element', '<div hidden>Secret</div><p>Furry Funding</p>'],
    ['a page hidden until its scripts run', '<div>Furry Funding</div>'],
  ])('still counts the name with %s', (_label, body) => {
    expect(pageNamesOrganization('Furry Funding Inc', page('Welcome', body))).toBe(true);
  });

  it('reads a title and meta tags that a framework streamed into a hidden element', () => {
    const title = '<div hidden=""><title>Furry Funding</title></div><p>Hello</p>';
    const meta = '<div hidden><meta name="description" content="Furry Funding helps."></div>';
    expect(pageNamesOrganization('Furry Funding Inc', title)).toBe(true);
    expect(pageTopNamesOrganization('Furry Funding Inc', title)).toBe(true);
    expect(pageNamesOrganization('Furry Funding Inc', meta)).toBe(true);
    expect(pageTopNamesOrganization('Furry Funding Inc', meta)).toBe(true);
  });

  it('still counts the name on a body hidden until its scripts run', () => {
    const html =
      '<html><head><title>Welcome</title></head><body style="visibility:hidden"><p>Furry Funding</p></body></html>';
    expect(pageNamesOrganization('Furry Funding Inc', html)).toBe(true);
  });
});

describe('pageNamesOrganization on a page built to be slow', () => {
  it('drops a token too long to be a word', () => {
    const body = `<p>furry-funding-${'x'.repeat(200)}</p>`;
    expect(pageNamesOrganization('Furry Funding Inc', page('Welcome', body))).toBe(false);
  });

  it('keeps a long token that could still be a word', () => {
    const body = `<p>furry-funding-${'x'.repeat(100)}</p>`;
    expect(pageNamesOrganization('Furry Funding Inc', page('Welcome', body))).toBe(true);
  });

  it('reads only the first 200,000 characters of text', () => {
    const near = `<p>${'word '.repeat(30_000)}Furry Funding</p>`;
    const far = `<p>${'word '.repeat(45_000)}Furry Funding</p>`;
    expect(pageNamesOrganization('Furry Funding Inc', page('Welcome', near))).toBe(true);
    expect(pageNamesOrganization('Furry Funding Inc', page('Welcome', far))).toBe(false);
  });

  it.each([
    ['one token of dots', `<p>${'.'.repeat(200_000)}x</p>`],
    ['one token of hyphens and letters', `<p>${'a-'.repeat(200_000)}x</p>`],
    ['a run of combining marks', `<p>a${'\u0301\u0323'.repeat(200_000)}</p>`],
    ['a title of combining marks', `<title>a${'\u0301\u0323'.repeat(200_000)}</title>`],
    [
      'a description of combining marks',
      `<meta name="description" content="a${'\u0301\u0323'.repeat(200_000)}">`,
    ],
  ])('stays fast on %s', (_label, html) => {
    const started = Date.now();
    pageNamesOrganization('Furry Funding Inc', html);
    pageTopNamesOrganization('Furry Funding Inc', html);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('pageNamesOrganization on the run-together word that is the site itself', () => {
  const label = { siteLabel: 'furryfunding' };

  it('does not read the domain label in lower case as the two words of the name', () => {
    const html = page('furryfunding.org - furryfunding home', '<p>furryfunding</p>');
    expect(pageNamesOrganization('Furry Funding', html, label)).toBe(false);
    expect(pageNamesOrganization('Furry Funding', html)).toBe(true);
  });

  it('does not read a hyphenated domain label as the two words of the name', () => {
    const html = page('furry-funding', '<p>furry-funding</p>');
    expect(pageNamesOrganization('Furry Funding', html, { siteLabel: 'furry-funding' })).toBe(
      false,
    );
  });

  it('still reads a brand written with capitals on its own domain', () => {
    const html = page('FurryFunding: help for pets', '<p>Welcome to FurryFunding</p>');
    expect(pageNamesOrganization('Furry Funding', html, label)).toBe(true);
  });

  it('still reads the name written as two words', () => {
    const html = page('Furry Funding', '<p>furryfunding</p>');
    expect(pageNamesOrganization('Furry Funding', html, label)).toBe(true);
  });

  it('leaves a one-word name that happens to be its domain alone', () => {
    const html = page('narconon', '<p>narconon</p>');
    expect(pageNamesOrganization('Narconon', html, { siteLabel: 'narconon' })).toBe(true);
  });
});

describe('donatePageNamesOrganization', () => {
  const words = '<p>Lorem ipsum dolor sit amet consectetur adipiscing elit sed do.</p>'.repeat(10);

  it('finds the name anywhere a visitor can read it', () => {
    const html = page('Donate', `${words}<footer>Furry Funding is a 501(c)(3).</footer>`);
    expect(donatePageNamesOrganization('Furry Funding Inc', html)).toBe(true);
  });

  it('does not count a name in a hidden element', () => {
    const html = page('Donate', `${words}<footer hidden>Furry Funding</footer>`);
    expect(donatePageNamesOrganization('Furry Funding Inc', html)).toBe(false);
  });

  it.each([
    ['Acacia Elementary PTA', 'Your gift supports Acacia Elementary School.'],
    ['Foster Library Friends', 'Your gift supports the E.P. Foster Library.'],
    ['The Oxnard College Foundation', 'Your gift supports Oxnard College.'],
  ])('holds %s to its dependent word', (name, sentence) => {
    expect(donatePageNamesOrganization(name, page('Donate', `${words}<p>${sentence}</p>`))).toBe(
      false,
    );
  });

  it('accepts a dependent word found together with the rest of the name', () => {
    const html = page('Donate', `${words}<p>Give to the Acacia Elementary PTA today.</p>`);
    expect(donatePageNamesOrganization('Acacia Elementary PTA', html)).toBe(true);
  });

  it('finds nothing on a page it cannot read', () => {
    expect(donatePageNamesOrganization('Furry Funding Inc', '')).toBe(false);
  });
});

describe('pageTopNamesOrganization', () => {
  const words = '<p>Lorem ipsum dolor sit amet consectetur adipiscing elit sed do.</p>'.repeat(10);
  const meta = (attribute: string, value = 'Furry Funding') =>
    page('Welcome', words, `<meta ${attribute} content="${value}">`);

  it.each([
    ['the title', page('Furry Funding', words)],
    ['the meta title', meta('name="title"')],
    ['og:title', meta('property="og:title"')],
    ['og:site_name', meta('property="og:site_name"')],
    ['the description', meta('name="description"')],
    ['og:description', meta('property="og:description"')],
    ['the first words', page('Welcome', `<h1>Furry Funding</h1>${words}`)],
    ['a run-together brand', page('FurryFunding', words)],
  ])('finds the name in %s', (_label, html) => {
    expect(pageTopNamesOrganization('Furry Funding Inc', html)).toBe(true);
  });

  it('finds the name at word sixty and not at word sixty-one', () => {
    const lead = (count: number) => `<p>${'lorem '.repeat(count)}</p>`;
    const at = (count: number) => page('', `${lead(count)}<p>Furry Funding</p>${words}`);
    expect(pageTopNamesOrganization('Furry Funding Inc', at(58))).toBe(true);
    expect(pageTopNamesOrganization('Furry Funding Inc', at(61))).toBe(false);
  });

  it('finds the acronym at the top beside a distinctive word', () => {
    const name = 'Consumer Advocates Against Reverse Mortgage Abuse';
    expect(pageTopNamesOrganization(name, page('CAARMA: mortgage help', words))).toBe(true);
    expect(pageTopNamesOrganization(name, page('Welcome', `${words}<p>CAARMA mortgage</p>`))).toBe(
      false,
    );
  });

  it('takes the acronym at the top with a distinctive word further down the page', () => {
    const name = 'Association of Professors Scholars of Iranian Heritage';
    const html = page('APSIH', `${words}<p>Iranian scholars and their work.</p>`);
    expect(pageTopNamesOrganization(name, html)).toBe(true);
    expect(pageTopNamesOrganization(name, page('APSIH', words))).toBe(false);
  });

  it('still works for California Lutheran University on its own site', () => {
    const html = page('California Lutheran University', words);
    expect(pageTopNamesOrganization('California Lutheran University', html)).toBe(true);
  });

  it('still works for a name made of generic words at the top of its own site', () => {
    const html = page('Home - Museum of Ventura County', words);
    expect(pageTopNamesOrganization('Museum of Ventura County', html)).toBe(true);
  });

  it.each([
    ['only below the first words', page('Paws United', `${words}<p>Furry Funding</p>`)],
    ['only in a footer', page('Paws United', `${words}<footer>Thanks, Furry Funding</footer>`)],
    ['hidden in the first words', page('Welcome', `<p hidden>Furry Funding</p>${words}`)],
    ['in a meta tag that does not say who a site is', meta('name="keywords"')],
    ['nowhere', page('Paws United', words)],
  ])('does not find a name that is %s', (_label, html) => {
    expect(pageTopNamesOrganization('Furry Funding Inc', html)).toBe(false);
  });

  it('needs the place a name gives to be at the top too', () => {
    const name = "Alzheimer's Association of Ventura County";
    const html = page("Alzheimer's Association", `${words}<p>Ventura County office</p>`);
    expect(pageTopNamesOrganization(name, html)).toBe(false);
  });

  it('does not accept a name other Directory rows share through the top of the page', () => {
    const html = page('Museum of Ventura County', words);
    expect(pageTopNamesOrganization('Museum of Ventura County', html, { shared: true })).toBe(
      false,
    );
  });

  it('does not read the domain label in lower case as the name', () => {
    const html = page('furryfunding', words);
    expect(pageTopNamesOrganization('Furry Funding', html, { siteLabel: 'furryfunding' })).toBe(
      false,
    );
  });

  describe('a name with a dependent word', () => {
    it.each([
      ['Acacia Elementary PTA', 'Acacia Elementary School'],
      ['Acacia Elementary PTSA', 'Acacia Elementary School'],
      ['Acacia Elementary PTO', 'Acacia Elementary School'],
      ['Westlake Aquatics Boosters', 'Westlake Aquatics'],
      ['Westlake Aquatics Booster Club', 'Westlake Aquatics Club'],
      ['Foster Library Friends', 'E.P. Foster Library'],
      ['Friends of the Foster Library', 'E.P. Foster Library'],
      ['Sunrise Hospital Auxiliary', 'Sunrise Hospital'],
      ['Thacher School Alumni', 'Thacher School'],
      ['The Oxnard College Foundation', 'Home | Oxnard College'],
      ['Ventura County Library Foundation', 'Ventura County Library'],
      ['Foster Library Guild', 'Foster Library'],
    ])('%s does not speak through a page titled %s', (name, title) => {
      expect(pageTopNamesOrganization(name, page(title, words))).toBe(false);
    });

    it.each([
      ['Acacia Elementary PTA', 'Acacia Elementary PTA'],
      ['Acacia Elementary PTA', 'PTA of Acacia Elementary'],
      ['Westlake Aquatics Boosters', 'Westlake Aquatics Booster Club'],
      ['Foster Library Friends', 'Friends of the Foster Library'],
      ['The Oxnard College Foundation', 'Oxnard College Foundation | Oxnard College'],
      ['Kator Foundation', 'KatorFoundation'],
    ])('%s speaks through a page titled %s', (name, title) => {
      expect(pageTopNamesOrganization(name, page(title, words))).toBe(true);
    });

    it('still lets a website stand on the looser test for the whole page', () => {
      const html = page('Acacia Elementary School', words);
      expect(pageNamesOrganization('Acacia Elementary PTA', html)).toBe(true);
    });

    it('does not drop the dependent word when it shortens a long name', () => {
      const html = page('Ventura Music Festival', words);
      expect(pageNamesOrganization('Ventura Music Festival Foundation', html)).toBe(true);
      expect(pageTopNamesOrganization('Ventura Music Festival Foundation', html)).toBe(false);
    });
  });
});

describe('pageNamesOrganization on a name other Directory rows share', () => {
  it.each([
    [
      'only generic words',
      'Ventura County Foundation',
      page('Ventura County Foundation', '<p>Ventura County Foundation</p>'),
    ],
    [
      'one of the many PTA units',
      'PTA California Congress of Parents Teachers & Students Inc',
      page('California State PTA', '<p>Congress of Parents, Teachers and Students</p>'),
    ],
    ['the national body', 'Toastmasters International', page('Toastmasters International', '')],
  ])('does not accept %s', (_label, name, html) => {
    expect(pageNamesOrganization(name, html, { shared: true })).toBe(false);
  });
});

describe('pageNamesOrganization at the top of the page', () => {
  it.each([
    ['Museum of Ventura County', 'Welcome - Museum of Ventura County'],
    ['Ventura College Foundation', 'Home - Ventura College Foundation'],
    ['Ventura County Library Foundation', 'Ventura County Library Foundation |'],
  ])('accepts %s, all generic words, when its site leads with it', (name, title) => {
    expect(pageNamesOrganization(name, page(title, '<p>Hello</p>'))).toBe(true);
  });

  it('never accepts a name other Directory rows share that way', () => {
    const body = page('Rotary International', '<p>Service above self.</p>');
    expect(pageNamesOrganization('Rotary International', body, { shared: true })).toBe(false);
  });

  it('needs the words in order, not scattered across the top of a page', () => {
    const body =
      '<p>City of Oxnard</p><p>Police department news</p><p>Activities for residents</p>';
    expect(pageNamesOrganization('Oxnard Police Activities League', page('City', body))).toBe(
      false,
    );
  });

  it('needs the name at the top: lower down, generic words prove nothing', () => {
    const deep = `${'<p>Lorem ipsum dolor sit amet.</p>'.repeat(40)}<p>Museum of Ventura County</p>`;
    expect(pageNamesOrganization('Museum of Ventura County', page('Welcome', deep))).toBe(false);
  });

  it('leaves off a last word such as Association when three words remain', () => {
    const body = page('Ventura Music Festival', '<p>Hello</p>');
    expect(pageNamesOrganization('Ventura Music Festival Association Inc', body)).toBe(true);
  });

  it('does not shorten a name that would be left as little more than a place', () => {
    const body = page('Conejo Valley Tourism', '<p>Hello</p>');
    expect(pageNamesOrganization('Conejo Valley Foundation', body)).toBe(false);
  });

  it('does not leave off a last word that says what the organization is', () => {
    const body = page('Ventura County Senior', '<p>Hello</p>');
    expect(pageNamesOrganization('Ventura County Senior Concerns', body)).toBe(false);
  });

  it('ignores a California legal form written out in the name', () => {
    const name = 'Oak Park Education Foundation Nonprofit Public Benefit Corp';
    expect(pageNamesOrganization(name, page('Oak Park Education Foundation', ''))).toBe(true);
  });

  it('still needs the place the name gives', () => {
    const body = page('Community Arts Council', '<p>Hello</p>');
    expect(pageNamesOrganization('Ventura County Arts Council', body)).toBe(false);
  });
});

describe('pageNamesOrganization', () => {
  describe('finds the organization', () => {
    it.each([
      ['in the body', 'Furry Funding Inc', page('Home', '<p>Welcome to Furry Funding.</p>')],
      ['in the title', 'Furry Funding Inc', page('Furry Funding', '<p>Hello</p>')],
      [
        'in the meta description',
        'Furry Funding Inc',
        page('Home', '', '<meta name="description" content="Furry Funding helps pets.">'),
      ],
      [
        'in og:site_name',
        'Furry Funding Inc',
        page('Home', '', '<meta property="og:site_name" content="Furry Funding">'),
      ],
      ['in another case', 'FURRY FUNDING INC', page('Home', '<p>furry funding</p>')],
      ['across tags', 'Furry Funding', page('Home', '<h1><b>Furry</b> <i>Funding</i></h1>')],
      ['in plain text', 'Furry Funding Inc', 'Welcome to Furry Funding'],
    ])('%s', (_label, name, html) => {
      expect(pageNamesOrganization(name, html)).toBe(true);
    });

    it.each([
      ['entities', 'Arielles Light Foundation', 'Arielle&rsquo;s Light Foundation'],
      ['a numeric entity', 'Arielles Light Foundation', 'Arielle&#8217;s Light Foundation'],
      ['an ampersand', 'Music & Art for Youth', 'Music &amp; Art for Youth'],
      ['and for an ampersand', 'Music & Art for Youth', 'Music and Art for Youth'],
      ['a possessive', 'Sonny Horses 4 Kids', "Sonny's Horses 4 Kids"],
      ['an accent', 'Lideres Campesinas', 'L\u00edderes Campesinas'],
      ['a plural', 'Golden Hearts Rescues', 'Golden Hearts Rescue'],
      ['Saint for St', 'Saint Julie Billiart Conference', 'St. Julie Billiart Conference'],
      ['an abbreviation in the name', 'Conejo Swimming Assn', 'Conejo Swimming Association'],
      ['words run together on the page', 'Food Share Inc', 'Welcome to FoodShare'],
      ['words run together in the name', 'Foodshare Inc', 'Welcome to Food Share'],
      ['a word the filer split', 'Hopeful Founda Tion', 'Hopeful Foundation'],
      ['another word order', 'Oxnard Rotary Club', 'The Rotary Club of Oxnard'],
    ])('through %s', (_label, name, text) => {
      expect(pageNamesOrganization(name, page('Home', `<p>${text}</p>`))).toBe(true);
    });

    it('with half of a long name, a distinctive word among them', () => {
      const name = 'Ventura County Deputy Sheriffs Charitable Trust';
      const html = page("Ventura County Deputy Sheriffs' Association", '');
      expect(pageNamesOrganization(name, html)).toBe(true);
    });

    it('by acronym in capitals beside a distinctive word', () => {
      const name = 'Consumer Advocates Against Reverse Mortgage Abuse';
      const html = page('CAARMA', '<p>Fixing the mortgage program.</p>');
      expect(pageNamesOrganization(name, html)).toBe(true);
    });

    it.each([
      ['common words', 'Music & Art for Youth', 'Music and Art for Youth'],
      ['everyday words', 'All It Takes', 'All It Takes is a nonprofit'],
      ['a city and generic words', 'Rotary Club of Oxnard', 'Rotary Club of Oxnard meets Tuesdays'],
      ['two places', 'Thousand Oaks Art Association', 'Thousand Oaks Art Association'],
    ])('when the whole name of %s appears together', (_label, name, text) => {
      expect(pageNamesOrganization(name, page('Home', `<p>${text}</p>`))).toBe(true);
    });

    it('with an ordinary name deep in a page once it says what kind of organization it is', () => {
      const filler = '<p>Lorem ipsum dolor sit amet consectetur adipiscing.</p>'.repeat(20);
      const html = page('Transforming lives', `${filler}<p>For the Need Foundation</p>`);
      expect(pageNamesOrganization('For the Need Foundation', html)).toBe(true);
    });

    it('with a one-word name in the title', () => {
      expect(pageNamesOrganization('Narconon', page('Narconon Ojai', '<p>Help</p>'))).toBe(true);
    });
  });

  describe('does not accept a stranger', () => {
    it.each([
      ['an empty page', 'Furry Funding Inc', page('', '')],
      [
        'a different organization',
        'Furry Funding Inc',
        page('Paws United', '<p>We love pets.</p>'),
      ],
      [
        'one word of two',
        'Furry Funding Inc',
        page('Home', '<p>Funding for small businesses is available.</p>'),
      ],
      ['only part of a word', 'Lotus Rising', page('Blotus Uprisings', '<p>Bloom</p>')],
      [
        'a stray distinctive word with no second word',
        'Ventura Audubon Society',
        page('Audubon', '<p>Birds of North America</p>'),
      ],
      ['the name only in a script', 'Furry Funding', '<script>var n="Furry Funding";</script>'],
      ['the name only in a style', 'Furry Funding', '<style>.furry-funding{}</style><p>Hi</p>'],
      ['the name only in a comment', 'Furry Funding', '<!-- Furry Funding --><p>Hi</p>'],
      ['the name only in a tag attribute', 'Furry Funding', '<a title="Furry Funding">Hi</a>'],
      [
        'the name only as its own domain',
        'Furry Funding',
        page('furryfunding.org', '<p>This site is being set up.</p>'),
      ],
      ['the name only in an address', 'Furry Funding', '<p>www.furry-funding.org</p>'],
      ['the name only in an email', 'Furry Funding', '<p>help@furryfunding.org</p>'],
    ])('on %s', (_label, name, html) => {
      expect(pageNamesOrganization(name, html)).toBe(false);
    });

    it('when the words are scattered across the page', () => {
      const body =
        '<p>The morning paper is on the porch.</p>'.repeat(4) +
        '<p>A star over the desert.</p>'.repeat(4) +
        '<p>A shelter for the night.</p>';
      expect(pageNamesOrganization('Morning Star Shelter', page('Home', body))).toBe(false);
    });

    it('when ordinary words of the name meet by chance deep in a page', () => {
      const filler = '<p>Lorem ipsum dolor sit amet consectetur adipiscing.</p>'.repeat(20);
      const body = `${filler}<p>All it takes is one phone call.</p>`;
      expect(pageNamesOrganization('All It Takes', page('Welcome', body))).toBe(false);
    });

    it('when a chapter name lands on the national site', () => {
      const name = "Alzheimer's Association of Ventura County";
      const html = page("Alzheimer's Association", '<p>Research and care across the country.</p>');
      expect(pageNamesOrganization(name, html)).toBe(false);
    });

    it('when a program name lands on the city website', () => {
      const name = 'Oxnard Police Activities League';
      const body =
        '<p>City of Oxnard</p><p>Police department news</p><p>Activities for residents</p>' +
        '<p>Home of the National League of Cities conference</p>';
      expect(pageNamesOrganization(name, page('City of Oxnard', body))).toBe(false);
    });

    it('when a booster club lands on its school website', () => {
      const name = 'Westlake High School Aquatics Boosters';
      const html = page(
        'Westlake High School',
        '<p>Home of the Warriors. Students and parents.</p>',
      );
      expect(pageNamesOrganization(name, html)).toBe(false);
    });

    it('when a one-word name is only somewhere deep in the page', () => {
      const body = `${'<p>Lorem ipsum dolor sit amet.</p>'.repeat(40)}<p>Useful links</p>`;
      expect(pageNamesOrganization('Links Inc', page('Welcome', body))).toBe(false);
      const deep = `${'<p>Lorem ipsum dolor sit amet.</p>'.repeat(40)}<p>Narconon</p>`;
      expect(pageNamesOrganization('Narconon', page('Welcome', deep))).toBe(false);
    });

    it('from an acronym in lower case or with no distinctive word', () => {
      const name = 'Consumer Advocates Against Reverse Mortgage Abuse';
      expect(pageNamesOrganization(name, page('caarma', '<p>mortgage</p>'))).toBe(false);
      expect(pageNamesOrganization(name, page('CAARMA', '<p>Hello</p>'))).toBe(false);
    });

    it('for a name that is nothing but filler', () => {
      expect(pageNamesOrganization('The Inc', page('The Inc', ''))).toBe(false);
    });
  });
});

type Route = Partial<PageResponse> | { error: string };

function site(routes: Record<string, Route>) {
  const calls: string[] = [];
  const fetchPage: PageFetcher = async (url) => {
    calls.push(url);
    const route = routes[url];
    if (route === undefined) {
      return { status: 404, finalUrl: url, contentType: 'text/html', body: '' };
    }
    if ('error' in route) return route;
    return {
      status: 200,
      finalUrl: url,
      contentType: 'text/html; charset=utf-8',
      body: '',
      ...route,
    };
  };
  return { fetchPage, calls };
}

const NAME = 'Furry Funding Inc';
const WEBSITE = 'www.furryfunding.org';
const HOME_URL = 'https://www.furryfunding.org/';
const ROBOTS_URL = 'https://www.furryfunding.org/robots.txt';
const HTTP_HOME_URL = 'http://www.furryfunding.org/';
const HTTP_ROBOTS_URL = 'http://www.furryfunding.org/robots.txt';
const DOWN = { error: 'Could not connect to the host' };

const HOME = page(
  'Furry Funding | Help for pets',
  '<h1>Furry Funding</h1><a href="/donate">Donate</a>',
  '<meta name="description" content="Paying the vet bills of Ventura families.">',
);
const DONATE_PAGE = page('Donate', '<p>Your gift keeps a pet at home.</p>');

function check(routes: Record<string, Route>, name = NAME, website = WEBSITE) {
  const { fetchPage, calls } = site(routes);
  return { result: checkSite({ name, website }, { fetchPage }), calls };
}

async function rejection(result: Promise<SiteCheckResult>) {
  const settled = await result;
  return settled.status === 'rejected' ? settled.reason : 'ok';
}

describe('checkSite', () => {
  it('accepts a real site and finds its donate link', async () => {
    const { result, calls } = check({
      [HOME_URL]: { body: HOME },
      'https://www.furryfunding.org/donate': { body: DONATE_PAGE },
    });
    expect(await result).toEqual({
      status: 'ok',
      website: 'https://www.furryfunding.org',
      donateUrl: 'https://www.furryfunding.org/donate',
      donateVia: 'own_site',
      title: 'Furry Funding | Help for pets',
      description: 'Paying the vet bills of Ventura families.',
    });
    expect(calls).toEqual([ROBOTS_URL, HOME_URL, 'https://www.furryfunding.org/donate']);
  });

  it('is still ok when there is no donate link', async () => {
    const { result, calls } = check({
      [HOME_URL]: { body: page('Furry Funding', '<p>Hello</p>') },
    });
    expect(await result).toMatchObject({ status: 'ok', donateUrl: null, donateVia: null });
    expect(calls).toHaveLength(2);
  });

  it('gives null fields for a page with no title or description', async () => {
    const { result } = check({ [HOME_URL]: { body: '<p>Furry Funding</p>' } });
    expect(await result).toMatchObject({ status: 'ok', title: null, description: null });
  });

  it('takes the description from Open Graph when there is no meta description', async () => {
    const body = page('Furry Funding', '', '<meta property="og:description" content="From OG.">');
    const { result } = check({ [HOME_URL]: { body } });
    expect(await result).toMatchObject({ description: 'From OG.' });
  });

  describe('website', () => {
    it.each([
      ['https://www.furryfunding.org/', 'https://www.furryfunding.org'],
      ['https://www.furryfunding.org/?utm_source=x', 'https://www.furryfunding.org'],
      ['https://www.furryfunding.org/#top', 'https://www.furryfunding.org'],
      ['https://www.furryfunding.org/home?a=1#b', 'https://www.furryfunding.org/home?a=1'],
      ['https://www.furryfunding.org/about/', 'https://www.furryfunding.org/about/'],
      ['https://www.furryfunding.org/?page_id=42', 'https://www.furryfunding.org/?page_id=42'],
      [
        'https://www.furryfunding.org/?page_id=42&utm_source=x',
        'https://www.furryfunding.org/?page_id=42',
      ],
      ['https://www.furryfunding.org/page?fbclid=abc', 'https://www.furryfunding.org/page'],
    ])('reports %s as %s', async (finalUrl, website) => {
      const { result } = check({ [HOME_URL]: { finalUrl, body: HOME } });
      expect(await result).toMatchObject({ status: 'ok', website });
    });

    it('leaves off a query that would make an address the edit forms refuse', async () => {
      const finalUrl = `https://www.furryfunding.org/page?id=${'x'.repeat(500)}`;
      const { result } = check({ [HOME_URL]: { finalUrl, body: HOME } });
      expect(await result).toMatchObject({ website: 'https://www.furryfunding.org/page' });
    });

    it('keeps the query a filed address needs', async () => {
      const url = 'https://www.facebook.com/profile.php?id=100064123456789';
      const { result } = check({ [url]: { body: HOME } }, NAME, url);
      expect(await result).toMatchObject({ status: 'ok', website: url });
    });

    it('reports where a redirect landed', async () => {
      const finalUrl = 'https://furryfunding.org/';
      const { result } = check({ [HOME_URL]: { finalUrl, body: HOME } });
      expect(await result).toMatchObject({ website: 'https://furryfunding.org' });
    });

    it('asks for the filed path', async () => {
      const { result, calls } = check(
        { 'https://www.furryfunding.org/pets/index.html': { body: HOME } },
        NAME,
        'www.furryfunding.org/pets/index.html',
      );
      await result;
      expect(calls.slice(0, 2)).toEqual([
        ROBOTS_URL,
        'https://www.furryfunding.org/pets/index.html',
      ]);
    });
  });

  describe('invalid_url', () => {
    it.each(['N/A', 'someone@example.org', 'Prinzing', '192.168.1.1', ''])(
      'rejects %j without a request',
      async (website) => {
        const { result, calls } = check({}, NAME, website);
        expect(await rejection(result)).toBe('invalid_url');
        expect(calls).toHaveLength(0);
      },
    );
  });

  describe('robots', () => {
    it('rejects a disallowed site and never asks for the page', async () => {
      const { result, calls } = check({
        [ROBOTS_URL]: { contentType: 'text/plain', body: 'User-agent: *\nDisallow: /' },
        [HOME_URL]: { body: HOME },
      });
      expect(await rejection(result)).toBe('robots');
      expect(calls).toEqual([ROBOTS_URL]);
    });

    it('rejects when only the filed path is disallowed', async () => {
      const { result } = check(
        { [ROBOTS_URL]: { contentType: 'text/plain', body: 'User-agent: *\nDisallow: /pets' } },
        NAME,
        'www.furryfunding.org/pets/',
      );
      expect(await rejection(result)).toBe('robots');
    });

    it.each([500, 502, 503, 504])(
      'reads nothing while robots.txt answers HTTP %i, and says it was a server error',
      async (status) => {
        const { result, calls } = check({ [ROBOTS_URL]: { status }, [HOME_URL]: { body: HOME } });
        expect(await result).toEqual({
          status: 'rejected',
          reason: 'http_error',
          detail: `HTTP ${status}`,
        });
        expect(calls).toEqual([ROBOTS_URL]);
      },
    );

    it('does the same for the robots.txt of a host a redirect landed on', async () => {
      const finalUrl = 'https://new-host.example/';
      const { result, calls } = check({
        [HOME_URL]: { finalUrl, body: HOME },
        'https://new-host.example/robots.txt': { status: 503 },
      });
      expect(await result).toEqual({
        status: 'rejected',
        reason: 'http_error',
        detail: 'HTTP 503',
      });
      expect(calls).toEqual([ROBOTS_URL, HOME_URL, 'https://new-host.example/robots.txt']);
    });

    it('rejects a filed page that forwards to a closed path on the same host', async () => {
      const finalUrl = 'https://www.furryfunding.org/members/portal';
      const { result } = check({
        [ROBOTS_URL]: { contentType: 'text/plain', body: 'User-agent: *\nDisallow: /members' },
        [HOME_URL]: { finalUrl, body: HOME },
      });
      expect(await rejection(result)).toBe('robots');
    });

    it('rejects a forward to a closed path on the same host without www', async () => {
      const finalUrl = 'https://furryfunding.org/members/portal';
      const { result } = check({
        [ROBOTS_URL]: { contentType: 'text/plain', body: 'User-agent: *\nDisallow: /members' },
        [HOME_URL]: { finalUrl, body: HOME },
      });
      expect(await rejection(result)).toBe('robots');
    });

    it('honors a group that names this crawler', async () => {
      const { result } = check({
        [ROBOTS_URL]: {
          contentType: 'text/plain',
          body: `User-agent: ${SITE_CHECK_ROBOTS_TOKEN}\nDisallow: /`,
        },
        [HOME_URL]: { body: HOME },
      });
      expect(await rejection(result)).toBe('robots');
    });

    it('applies the rules to a Donate link even when robots.txt was forwarded elsewhere', async () => {
      const { result, calls } = check({
        [ROBOTS_URL]: {
          finalUrl: 'https://cdn.example.net/robots.txt',
          contentType: 'text/plain',
          body: 'User-agent: *\nDisallow: /donate',
        },
        [HOME_URL]: { body: HOME },
      });
      expect(await result).toMatchObject({ status: 'ok', donateUrl: null });
      expect(calls).toEqual([ROBOTS_URL, HOME_URL]);
    });

    it('does not read the rules again because robots.txt was forwarded elsewhere', async () => {
      const { calls } = check({
        [ROBOTS_URL]: { finalUrl: 'https://cdn.example.net/robots.txt', body: '' },
        [HOME_URL]: { body: page('Furry Funding', '<p>Hello</p>') },
      });
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(calls).toEqual([ROBOTS_URL, HOME_URL]);
    });

    it('does not read robots.txt again when it forwarded to where the page landed', async () => {
      const finalUrl = 'https://new-host.example/';
      const { result, calls } = check({
        [ROBOTS_URL]: {
          finalUrl: 'https://new-host.example/robots.txt',
          contentType: 'text/plain',
          body: 'User-agent: *\nDisallow: /private',
        },
        [HOME_URL]: { finalUrl, body: HOME },
        'https://new-host.example/donate': { body: DONATE_PAGE },
      });
      expect(await result).toMatchObject({ donateUrl: 'https://new-host.example/donate' });
      expect(calls).toEqual([ROBOTS_URL, HOME_URL, 'https://new-host.example/donate']);
    });

    it('applies the file it already read to the host both forwarded to', async () => {
      const finalUrl = 'https://new-host.example/private/page';
      const { result } = check({
        [ROBOTS_URL]: {
          finalUrl: 'https://new-host.example/robots.txt',
          contentType: 'text/plain',
          body: 'User-agent: *\nDisallow: /private',
        },
        [HOME_URL]: { finalUrl, body: HOME },
      });
      expect(await rejection(result)).toBe('robots');
    });

    it('turns down a Donate link that forwards to a closed path', async () => {
      const { result } = check({
        [ROBOTS_URL]: { contentType: 'text/plain', body: 'User-agent: *\nDisallow: /private' },
        [HOME_URL]: { body: HOME },
        'https://www.furryfunding.org/donate': {
          finalUrl: 'https://www.furryfunding.org/private/form',
          body: DONATE_PAGE,
        },
      });
      expect(await result).toMatchObject({ status: 'ok', donateUrl: null });
    });

    it('keeps one verification request to a donation platform out of the rules', async () => {
      const body = page('Furry Funding', '<a href="https://donorbox.org/furry">Donate</a>');
      const { result, calls } = check({
        [HOME_URL]: { body },
        'https://donorbox.org/robots.txt': {
          contentType: 'text/plain',
          body: 'User-agent: *\nDisallow: /',
        },
        'https://donorbox.org/furry': { body: DONATE_PAGE },
      });
      expect(await result).toMatchObject({ donateUrl: 'https://donorbox.org/furry' });
      expect(calls).toEqual([ROBOTS_URL, HOME_URL, 'https://donorbox.org/furry']);
    });

    it.each([
      ['missing', { status: 404 }],
      ['an HTML page', { body: '<html>User-agent: *\nDisallow: /</html>' }],
      ['HTML without a content type', { contentType: null, body: '<!doctype html>Disallow: /' }],
      ['empty', { contentType: 'text/plain', body: '' }],
    ])('allows when robots.txt is %s', async (_label, route) => {
      const { result } = check({ [ROBOTS_URL]: route, [HOME_URL]: { body: HOME } });
      expect(await rejection(result)).toBe('ok');
    });

    it('does not fetch a donate link the rules disallow', async () => {
      const { result, calls } = check({
        [ROBOTS_URL]: { contentType: 'text/plain', body: 'User-agent: *\nDisallow: /donate' },
        [HOME_URL]: { body: HOME },
      });
      expect(await result).toMatchObject({ status: 'ok', donateUrl: null });
      expect(calls).toEqual([ROBOTS_URL, HOME_URL]);
    });

    it('applies the rules of a host a redirect landed on', async () => {
      const finalUrl = 'https://new-host.example/';
      const { result, calls } = check({
        [HOME_URL]: { finalUrl, body: HOME },
        'https://new-host.example/robots.txt': {
          contentType: 'text/plain',
          body: 'User-agent: *\nDisallow: /',
        },
      });
      expect(await rejection(result)).toBe('robots');
      expect(calls).toEqual([ROBOTS_URL, HOME_URL, 'https://new-host.example/robots.txt']);
    });

    it('does not read robots.txt twice for www and the bare domain', async () => {
      const finalUrl = 'https://furryfunding.org/';
      const { result, calls } = check({ [HOME_URL]: { finalUrl, body: HOME } });
      await result;
      expect(calls).toEqual([ROBOTS_URL, HOME_URL, 'https://furryfunding.org/donate']);
    });
  });

  describe('unreachable and the fallback to http', () => {
    it('falls back to http when https will not connect', async () => {
      const { result, calls } = check({
        [ROBOTS_URL]: DOWN,
        [HTTP_HOME_URL]: { body: page('Furry Funding', '<p>Old server</p>') },
      });
      expect(await result).toMatchObject({
        status: 'ok',
        website: 'http://www.furryfunding.org',
      });
      expect(calls).toEqual([ROBOTS_URL, HTTP_ROBOTS_URL, HTTP_HOME_URL]);
    });

    it('falls back to http when only the https page fails', async () => {
      const { result, calls } = check({
        [HOME_URL]: DOWN,
        [HTTP_HOME_URL]: { body: page('Furry Funding', '<p>Old server</p>') },
      });
      expect(await rejection(result)).toBe('ok');
      expect(calls).toEqual([ROBOTS_URL, HOME_URL, HTTP_ROBOTS_URL, HTTP_HOME_URL]);
    });

    it('tries https first even when the filing says http', async () => {
      const { result, calls } = check(
        { [HOME_URL]: { body: HOME } },
        NAME,
        'http://www.furryfunding.org',
      );
      expect(await result).toMatchObject({ website: 'https://www.furryfunding.org' });
      expect(calls[0]).toBe(ROBOTS_URL);
    });

    it('rejects when neither scheme answers and keeps the reason', async () => {
      const { result, calls } = check({
        [ROBOTS_URL]: { error: 'Could not resolve the host' },
        [HTTP_ROBOTS_URL]: { error: 'Could not resolve the host' },
      });
      expect(await result).toEqual({
        status: 'rejected',
        reason: 'unreachable',
        detail: 'Could not resolve the host',
      });
      expect(calls).toEqual([ROBOTS_URL, HTTP_ROBOTS_URL]);
    });

    it('does not fall back on an HTTP error', async () => {
      const { result, calls } = check({ [HOME_URL]: { status: 500 } });
      expect(await result).toEqual({
        status: 'rejected',
        reason: 'http_error',
        detail: 'HTTP 500',
      });
      expect(calls).toEqual([ROBOTS_URL, HOME_URL]);
    });
  });

  describe('http_error', () => {
    it.each([403, 404, 410, 500, 503, 301])('rejects HTTP %i', async (status) => {
      const { result } = check({ [HOME_URL]: { status } });
      expect(await rejection(result)).toBe('http_error');
    });
  });

  describe('not_html', () => {
    it.each(['application/pdf', 'image/png', 'application/json', 'text/plain'])(
      'rejects %s',
      async (contentType) => {
        const { result } = check({ [HOME_URL]: { contentType, body: HOME } });
        expect(await rejection(result)).toBe('not_html');
      },
    );

    it('rejects no content type and a body that is not markup', async () => {
      const { result } = check({ [HOME_URL]: { contentType: null, body: 'Furry Funding' } });
      expect(await rejection(result)).toBe('not_html');
    });

    it('accepts no content type and a body that is markup', async () => {
      const { result } = check({ [HOME_URL]: { contentType: null, body: HOME } });
      expect(await rejection(result)).toBe('ok');
    });

    it('accepts XHTML', async () => {
      const { result } = check({
        [HOME_URL]: { contentType: 'application/xhtml+xml', body: HOME },
      });
      expect(await rejection(result)).toBe('ok');
    });
  });

  describe('parked', () => {
    // Each page carries the name, so nothing but the placeholder check can reject it.
    const named = (body: string) => page('Furry Funding', `<p>Furry Funding</p>${body}`);

    it.each([
      ['domain for sale', 'This domain is for sale.'],
      ['a named domain for sale', 'The domain furryfunding.org is for sale.'],
      ['may be for sale', 'This domain may be for sale. Contact the owner.'],
      ['buy this domain', 'Buy this domain today.'],
      ['make an offer', 'Make an offer on this domain.'],
      ['expired', 'This domain has expired and is pending renewal.'],
      ['domain parking', 'Free domain parking from Example.'],
      ['parked free', 'This web page is parked FREE, courtesy of GoDaddy.'],
      ['parked for free', 'This page is parked for free.'],
      ['account suspended', 'Account Suspended. Contact your hosting provider.'],
      ['site suspended', 'This website has been suspended.'],
      ['Apache on Ubuntu', 'Apache2 Ubuntu Default Page. It works.'],
      ['Apache test page', 'Apache HTTP Server Test Page powered by CentOS'],
      ['nginx', 'Welcome to nginx. If you see this page, the web server is working.'],
      ['IIS', 'IIS Windows Server'],
      ['Plesk', 'Domain Default page. This page was generated by Plesk.'],
      ['no site configured', 'There is no website configured at this address.'],
      ['a site not connected', 'This domain is not connected to a website.'],
      ['a directory listing', 'Index of / Parent Directory'],
      ['coming soon, thin', 'Coming soon.'],
      ['under construction, thin', 'Our website is under construction. Check back.'],
      ['launching soon, thin', 'Launching soon. Sign up for news.'],
      ['maintenance, thin', 'Site under maintenance.'],
      ['future home, thin', 'Future home of something quite cool.'],
    ])('rejects a page that says: %s', async (_label, text) => {
      const { result } = check({ [HOME_URL]: { body: named(`<p>${text}</p>`) } });
      expect(await rejection(result)).toBe('parked');
    });

    it('rejects the bare script a parking service serves', async () => {
      const body = '<html><head><script>window.location.href="/lander"</script></head></html>';
      const { result } = check({ [HOME_URL]: { body } });
      expect(await result).toEqual({
        status: 'rejected',
        reason: 'parked',
        detail: 'window.location.href="/lander',
      });
    });

    it.each(['sedoparking', 'https://www.hugedomains.com/x', 'https://dan.com/buy'])(
      'rejects a page that loads from %s',
      async (signature) => {
        const body = named(`<script src="${signature}"></script>`);
        const { result } = check({ [HOME_URL]: { body } });
        expect(await rejection(result)).toBe('parked');
      },
    );

    it('rejects a forward to a domain marketplace', async () => {
      const finalUrl = 'https://www.hugedomains.com/domain_profile.cfm?d=furryfunding.org';
      const { result } = check({
        [HOME_URL]: { finalUrl, body: named('') },
        'https://www.hugedomains.com/robots.txt': { contentType: 'text/plain', body: '' },
      });
      expect(await rejection(result)).toBe('parked');
    });

    it('rejects a resold domain with a gambling title, even one that kept the name', async () => {
      const body = page('Furry Funding: Slot Online Terbaik', '<p>Furry Funding</p>');
      const { result } = check({ [HOME_URL]: { body } });
      expect(await rejection(result)).toBe('parked');
    });

    it.each([
      'Furry Funding: Best Online Slots 2026',
      'Furry Funding | Online Casinos',
      'Furry Funding | Agen Judi Terbaik',
      'Furry Funding | Situs Slot Terpercaya',
      'Furry Funding | Slots Online',
      'Furry Funding | Casinos Online',
      'Furry Funding | Real Money Slot Games',
    ])('rejects a gambling title: %s', async (title) => {
      const { result } = check({ [HOME_URL]: { body: page(title, '<p>Furry Funding</p>') } });
      expect(await rejection(result)).toBe('parked');
    });

    it.each([
      ['several gambling terms', 'Best online casino bonus. Slot gacor. Togel. Judi bola.'],
      ['the ones a spam footer shows', 'Situs Slot Gacor. Agen Judi.'],
    ])('rejects a page whose body has %s', async (_label, spam) => {
      const body = named(`<p>We pay vet bills.</p><footer>${spam}</footer>`);
      const { result } = check({ [HOME_URL]: { body } });
      expect(await result).toEqual({
        status: 'rejected',
        reason: 'parked',
        detail: 'gambling text on the page',
      });
    });

    it('reads gambling text that is hidden, since that is where injected text sits', async () => {
      const spam = 'Slot gacor. Togel. Judi bola. Agen judi.';
      const { result } = check({ [HOME_URL]: { body: named(`<div hidden>${spam}</div>`) } });
      expect(await rejection(result)).toBe('parked');
    });

    it.each([
      'Join us for casino night, our biggest fundraiser of the year.',
      'Our casino night has an online casino theme.',
      'We warn families about payday loans and online casinos.',
    ])('keeps a charity that says: %s', async (sentence) => {
      const { result } = check({ [HOME_URL]: { body: named(`<p>${sentence}</p>`) } });
      expect(await rejection(result)).toBe('ok');
    });

    it('counts different terms, not the same term over and over', async () => {
      const body = named('<p>Online casino. Online casino. Online casino.</p>');
      const { result } = check({ [HOME_URL]: { body } });
      expect(await rejection(result)).toBe('ok');
    });

    it.each([
      ['this website is for sale', 'This website is for sale.'],
      ['this site is for sale', 'This site is for sale.'],
      ['website for sale', 'Website for sale.'],
      ['the address is for sale', 'furryfunding.org is for sale.'],
      ['may be for sale', 'furryfunding.org may be for sale.'],
      ['this domain name is available', 'This domain name is available for purchase.'],
      ['this premium domain is available', 'This premium domain is available.'],
      ['get this domain', 'Get this domain.'],
      ['related searches', '<h2>Related searches</h2>'],
      ['sponsored listings', '<h2>Sponsored Listings</h2>'],
      ['this website has expired', 'This website has expired. Renew now.'],
      ['this site has expired', 'This site has expired.'],
      ['your hosting plan has expired', 'Your hosting plan has expired.'],
      ['hosting has expired', 'Your hosting has expired.'],
    ])('rejects a lander that says: %s', async (_label, phrase) => {
      const { result } = check({ [HOME_URL]: { body: named(`<p>${phrase}</p>`) } });
      expect(await rejection(result)).toBe('parked');
    });

    it.each([
      'A campsite with a view',
      'Tickets for sale at the door',
      'Our website is new',
      'Our domain expertise is in animal care',
    ])('keeps a page that says: %s', async (phrase) => {
      const { result } = check({ [HOME_URL]: { body: named(`<p>${phrase}.</p>`) } });
      expect(await rejection(result)).toBe('ok');
    });

    it.each([
      'furryfunding.org - furryfunding Resources and Information.',
      'furryfunding Resources and Information',
      'Furry Funding Resources and Information.',
    ])('rejects a thin page with the classic lander title: %s', async (title) => {
      const body = page(title, '<h1>Furry Funding</h1><p>Your first and best source.</p>');
      const { result } = check({ [HOME_URL]: { body } });
      expect(await result).toEqual({
        status: 'rejected',
        reason: 'parked',
        detail: 'resources and information',
      });
    });

    it('keeps a real site whose title reads that way', async () => {
      const filler = '<p>We pay vet bills for families across the county every single week.</p>';
      const body = page('Furry Funding Resources and Information', filler.repeat(20));
      const { result } = check({ [HOME_URL]: { body: `${body}<h1>Furry Funding</h1>` } });
      expect(await rejection(result)).toBe('ok');
    });

    it('keeps a thin page about resources that is not named for its own domain', async () => {
      const body = page('Caregiver Resources and Information', '<h1>Furry Funding</h1>');
      const { result } = check({ [HOME_URL]: { body } });
      expect(await rejection(result)).toBe('ok');
    });

    it('does not let a lander name the organization with its own domain label', async () => {
      const body = page('furryfunding.org', '<h1>furryfunding</h1><p>Welcome.</p>');
      const { result } = check({ [HOME_URL]: { body } }, 'Furry Funding Inc');
      expect(await rejection(result)).toBe('name_missing');
    });

    it('keeps an organization that writes its name run together', async () => {
      const body = page('FurryFunding', '<h1>FurryFunding</h1><p>Help for pets.</p>');
      const { result } = check({ [HOME_URL]: { body } }, 'Furry Funding Inc');
      expect(await rejection(result)).toBe('ok');
    });

    it.each(['https://stranger.example/', 'http://stranger.example/x'])(
      'rejects a filed page with a meta refresh to %s',
      async (target) => {
        const body = named(`<meta http-equiv="refresh" content="0;url=${target}">`);
        const { result } = check({ [HOME_URL]: { body } });
        expect(await result).toEqual({
          status: 'rejected',
          reason: 'parked',
          detail: `forwards to ${new URL(target).hostname}`,
        });
      },
    );

    it.each([
      ['a known donation platform', 'https://donorbox.org/furry'],
      ['the same site', 'https://www.furryfunding.org/home'],
      ['a page on a subdomain of the site', 'https://new.furryfunding.org/'],
    ])('does not call a meta refresh to %s parked', async (_label, target) => {
      const body = named(`<meta http-equiv="refresh" content="0;url=${target}">`);
      const { result } = check({ [HOME_URL]: { body } });
      expect(await rejection(result)).toBe('ok');
    });

    it('does not read a meta refresh out of a comment or a noscript block', async () => {
      const tag = '<meta http-equiv="refresh" content="0;url=https://stranger.example/">';
      for (const wrapped of [`<!-- ${tag} -->`, `<noscript>${tag}</noscript>`]) {
        const { result } = check({ [HOME_URL]: { body: named(wrapped) } });
        expect(await rejection(result)).toBe('ok');
      }
    });

    it('stays fast on a page of hyphens, which a loose pattern would crawl over', async () => {
      const body = named(`<p>${'a-'.repeat(500_000)}</p>`);
      const started = Date.now();
      await check({ [HOME_URL]: { body } }).result;
      expect(Date.now() - started).toBeLessThan(1000);
    });

    it('keeps a real page that mentions coming soon among plenty else', async () => {
      const filler = '<p>We pay vet bills for families across the county every single week.</p>';
      const body = named(`${filler.repeat(20)}<p>New programs coming soon.</p>`);
      const { result } = check({ [HOME_URL]: { body } });
      expect(await rejection(result)).toBe('ok');
    });

    it('does not read a parked phrase out of a script', async () => {
      const body = named('<script>var m = "this domain is for sale";</script>');
      const { result } = check({ [HOME_URL]: { body } });
      expect(await rejection(result)).toBe('ok');
    });
  });

  describe('sites that say they are gone or have been taken over', () => {
    it('treats a site that says it is no longer active as a placeholder', async () => {
      const body = page(
        'Furry Funding',
        '<h1>Furry Funding</h1><p>This web site is no longer active.</p>',
      );
      const { result } = check({ [HOME_URL]: { body } });
      expect(await rejection(result)).toBe('parked');
    });

    it('treats injected gambling copy in the description as a takeover', async () => {
      const meta =
        '<meta name="description" content="Australians researching online gaming can learn more.">';
      const body = page('Furry Funding', '<h1>Furry Funding</h1>', meta);
      const { result } = check({ [HOME_URL]: { body } });
      expect(await rejection(result)).toBe('parked');
    });
  });

  describe('name_missing', () => {
    it('rejects a live page that does not name the organization', async () => {
      const { result, calls } = check({
        [HOME_URL]: { body: page('Paws United', '<a href="/donate">Donate</a>') },
      });
      expect(await rejection(result)).toBe('name_missing');
      expect(calls).toEqual([ROBOTS_URL, HOME_URL]);
    });

    it('rejects a page that is all script', async () => {
      const body = '<html><head><script src="/challenge.js"></script></head><body></body></html>';
      const { result } = check({ [HOME_URL]: { body } });
      expect(await rejection(result)).toBe('name_missing');
    });
  });

  describe('donate links and the request budget', () => {
    const THREE = page(
      'Furry Funding',
      `<a href="/donate">Donate</a><a href="/give">Give now</a><a href="/contribute">Contribute</a>`,
    );

    it('keeps the first candidate that verifies', async () => {
      const { result, calls } = check({
        [HOME_URL]: { body: THREE },
        'https://www.furryfunding.org/donate': { status: 404 },
        'https://www.furryfunding.org/give': { body: DONATE_PAGE },
      });
      expect(await result).toMatchObject({
        donateUrl: 'https://www.furryfunding.org/give',
        donateVia: 'own_site',
      });
      expect(calls).toHaveLength(4);
    });

    it('takes no second link to the same section once a section admits nothing', async () => {
      const url = 'https://www.furryfunding.org/index.php?page=furry';
      const { result, calls } = check(
        { [url]: { body: page('Furry Funding', '<a href="/donate">Donate</a>') } },
        NAME,
        url,
      );
      expect(await result).toMatchObject({ status: 'ok', donateUrl: null });
      expect(calls).toEqual([ROBOTS_URL, url]);
    });

    it('takes no link when a filed section forwards to the root of a host', async () => {
      const { result } = check(
        {
          'https://www.oldschool.org/furry/': {
            finalUrl: 'https://www.newschool.org/',
            body: page('Furry Funding', '<a href="/giving">Give</a>'),
          },
          'https://www.newschool.org/giving': { body: DONATE_PAGE },
        },
        NAME,
        'https://www.oldschool.org/furry/',
      );
      expect(await result).toMatchObject({ status: 'ok', donateUrl: null });
    });

    it('takes no link when a filed subdomain forwards to the root of its domain', async () => {
      const { result } = check(
        {
          'https://furry.school.org/': {
            finalUrl: 'https://www.school.org/',
            body: page('Furry Funding', '<a href="/giving">Give</a>'),
          },
          'https://www.school.org/giving': { body: DONATE_PAGE },
        },
        NAME,
        'furry.school.org',
      );
      expect(await result).toMatchObject({ status: 'ok', donateUrl: null });
    });

    it('takes a link when a filed subdomain moved to a domain of its own', async () => {
      const { result } = check(
        {
          'https://furry.oldhost.org/': {
            finalUrl: 'https://www.furrynew.org/',
            body: page('Furry Funding', '<a href="/donate">Donate</a>'),
          },
          'https://www.furrynew.org/donate': { body: DONATE_PAGE },
        },
        NAME,
        'furry.oldhost.org',
      );
      expect(await result).toMatchObject({ donateUrl: 'https://www.furrynew.org/donate' });
    });

    it('takes no own-site link from a shared host where the path is the tenant', async () => {
      const url = 'https://www.facebook.com/furryfunding';
      const { result, calls } = check(
        { [url]: { body: page('Furry Funding', '<a href="/donate/999">Donate</a>') } },
        NAME,
        url,
      );
      expect(await result).toMatchObject({ status: 'ok', donateUrl: null });
      expect(calls).toHaveLength(2);
    });

    it('takes a link from a tenant subdomain of a shared host', async () => {
      const url = 'https://furryfunding.wixsite.com/home';
      const { result } = check(
        {
          [url]: { body: page('Furry Funding', '<a href="/home/donate">Donate</a>') },
          'https://furryfunding.wixsite.com/home/donate': { body: DONATE_PAGE },
        },
        NAME,
        url,
      );
      expect(await result).toMatchObject({
        donateUrl: 'https://furryfunding.wixsite.com/home/donate',
      });
    });

    it('takes no Donate page that forwards a browser to a stranger', async () => {
      const refresh = '<meta http-equiv="refresh" content="0;url=https://stranger.example/pay">';
      const { result } = check({
        [HOME_URL]: { body: HOME },
        'https://www.furryfunding.org/donate': { body: `${refresh}${DONATE_PAGE}` },
      });
      expect(await result).toMatchObject({ status: 'ok', donateUrl: null });
    });

    it('reports a platform link as a platform', async () => {
      const body = page(
        'Furry Funding',
        '<a href="https://donorbox.org/furry?utm_source=site">Donate</a>',
      );
      const { result } = check({
        [HOME_URL]: { body },
        'https://donorbox.org/furry': { status: 403 },
      });
      expect(await result).toMatchObject({
        donateUrl: 'https://donorbox.org/furry',
        donateVia: 'platform',
      });
    });

    it('stays ok and leaves donateUrl empty when no candidate verifies', async () => {
      const { result } = check({ [HOME_URL]: { body: THREE } });
      expect(await result).toMatchObject({ status: 'ok', donateUrl: null, donateVia: null });
    });

    it('never makes more than four requests', async () => {
      const links = Array.from({ length: 12 }, (_, i) => `<a href="/donate-${i + 100}">Donate</a>`);
      const { result, calls } = check({
        [HOME_URL]: { body: page('Furry Funding', links.join('')) },
      });
      await result;
      expect(calls).toHaveLength(4);
    });

    it('never makes more than four requests when falling back to http', async () => {
      const { result, calls } = check({
        [HOME_URL]: DOWN,
        [HTTP_HOME_URL]: { body: THREE },
      });
      expect(await result).toMatchObject({ status: 'ok', donateUrl: null });
      expect(calls).toHaveLength(4);
    });

    it('spends one of the four on the rules of a host a redirect landed on', async () => {
      const { result, calls } = check({
        [HOME_URL]: { finalUrl: 'https://new-host.example/', body: THREE },
      });
      await result;
      expect(calls).toHaveLength(4);
      expect(calls[2]).toBe('https://new-host.example/robots.txt');
    });

    it('does not take the giving page of a larger site a filed address forwards into', async () => {
      const landed = 'https://www.bigcollege.edu/student-life/furry-funding/';
      const { result } = check(
        {
          'https://furryfunding.bigcollege.edu/robots.txt': { body: '' },
          'https://furryfunding.bigcollege.edu/': {
            finalUrl: landed,
            body: page(
              'Furry Funding',
              '<h1>Furry Funding</h1><a href="https://www.bigcollege.edu/giving/">Give</a>',
            ),
          },
          'https://www.bigcollege.edu/robots.txt': { body: '' },
          'https://www.bigcollege.edu/giving/': { body: DONATE_PAGE },
        },
        NAME,
        'furryfunding.bigcollege.edu',
      );
      expect(await result).toMatchObject({ status: 'ok', website: landed, donateUrl: null });
    });

    it('takes a link on the site when the filed root forwards to a named page', async () => {
      const { result } = check({
        [HOME_URL]: {
          finalUrl: 'https://www.furryfunding.org/welcome',
          body: page('Furry Funding', '<h1>Furry Funding</h1><a href="/donate">Donate</a>'),
        },
        'https://www.furryfunding.org/donate': { body: DONATE_PAGE },
      });
      expect(await result).toMatchObject({
        donateUrl: 'https://www.furryfunding.org/donate',
        donateVia: 'own_site',
      });
    });

    it('accepts the name on the filing when the Directory carries the national body', async () => {
      const site_ = site({
        'https://moorparkrotary.org/': {
          body: page('Moorpark Rotary', '<h1>Rotary Club of Moorpark</h1>'),
        },
      });
      const result = await checkSite(
        {
          name: 'Rotary International',
          nameIsShared: true,
          filerName: 'ROTARY CLUB OF MOORPARK',
          website: 'moorparkrotary.org',
        },
        { fetchPage: site_.fetchPage },
      );
      expect(result).toMatchObject({ status: 'ok' });
    });

    it('does not accept a filer name that other organizations also use', async () => {
      const site_ = site({
        'https://capta-example.org/': {
          body: page('Our State Congress', '<h1>Our State Congress</h1>'),
        },
      });
      const result = await checkSite(
        {
          name: 'Example Unit',
          filerName: 'Our State Congress',
          filerNameIsShared: true,
          website: 'capta-example.org',
        },
        { fetchPage: site_.fetchPage },
      );
      expect(await rejection(Promise.resolve(result))).toBe('name_missing');
    });

    describe('the organization has to speak for the link', () => {
      const words = '<p>Lorem ipsum dolor sit amet consectetur adipiscing elit sed do.</p>'.repeat(
        10,
      );
      const DONATE_URL = 'https://www.furryfunding.org/donate';
      const mentionsIt = page(
        'Paws United',
        `<h1>Paws United</h1>${words}<p>Thanks to our sponsor Furry Funding.</p><a href="/donate">Donate</a>`,
      );

      it('keeps the website and takes no link when the name is only deep in the page', async () => {
        const { result, calls } = check({
          [HOME_URL]: { body: mentionsIt },
          [DONATE_URL]: { body: DONATE_PAGE },
        });
        expect(await result).toMatchObject({
          status: 'ok',
          website: 'https://www.furryfunding.org',
          donateUrl: null,
          donateVia: null,
        });
        expect(calls).toEqual([ROBOTS_URL, HOME_URL, DONATE_URL]);
      });

      it('takes the link when the donate page itself names the organization', async () => {
        const { result } = check({
          [HOME_URL]: { body: mentionsIt },
          [DONATE_URL]: { body: page('Donate to Furry Funding', '<p>Your gift feeds a pet.</p>') },
        });
        expect(await result).toMatchObject({ donateUrl: DONATE_URL, donateVia: 'own_site' });
      });

      it('takes the link when the donate page names the organization only in its footer', async () => {
        const { result } = check({
          [HOME_URL]: { body: mentionsIt },
          [DONATE_URL]: {
            body: page('Donate', `${words}<footer>Furry Funding is a 501(c)(3).</footer>`),
          },
        });
        expect(await result).toMatchObject({ donateUrl: DONATE_URL });
      });

      it('does not take a name hidden on the donate page', async () => {
        const { result } = check({
          [HOME_URL]: { body: mentionsIt },
          [DONATE_URL]: { body: page('Donate', '<p hidden>Furry Funding</p><p>Your gift.</p>') },
        });
        expect(await result).toMatchObject({ status: 'ok', donateUrl: null });
      });

      it('takes a platform form that names the organization', async () => {
        const body = page(
          'Paws United',
          `${words}<p>Furry Funding</p><a href="https://donorbox.org/f">Donate</a>`,
        );
        const { result } = check({
          [HOME_URL]: { body },
          'https://donorbox.org/f': {
            body: page('Furry Funding spring drive', '<p>Give now.</p>'),
          },
        });
        expect(await result).toMatchObject({ donateVia: 'platform' });
      });

      it('takes no platform form when it cannot read whose it is', async () => {
        const body = page(
          'Paws United',
          `${words}<p>Furry Funding</p><a href="https://donorbox.org/f">Donate</a>`,
        );
        const { result } = check({
          [HOME_URL]: { body },
          'https://donorbox.org/f': { status: 403 },
        });
        expect(await result).toMatchObject({ status: 'ok', donateUrl: null });
      });

      it('takes a platform form it cannot read when the top of the site names the organization', async () => {
        const body = page('Furry Funding', '<a href="https://donorbox.org/f">Donate</a>');
        const { result } = check({
          [HOME_URL]: { body },
          'https://donorbox.org/f': { status: 403 },
        });
        expect(await result).toMatchObject({ donateUrl: 'https://donorbox.org/f' });
      });

      it('tries the next link when the first page does not name the organization', async () => {
        const body = page(
          'Paws United',
          `${words}<p>Furry Funding</p><a href="/donate">Donate</a><a href="/give">Give now</a>`,
        );
        const { result } = check({
          [HOME_URL]: { body },
          [DONATE_URL]: { body: DONATE_PAGE },
          'https://www.furryfunding.org/give': {
            body: page('Give to Furry Funding', '<p>Your gift.</p>'),
          },
        });
        expect(await result).toMatchObject({ donateUrl: 'https://www.furryfunding.org/give' });
      });

      it('takes the link when the filing name is at the top of the site', async () => {
        const fetched = site({
          'https://moorparkrotary.org/': {
            body: page('Rotary Club of Moorpark', '<a href="/donate">Donate</a>'),
          },
          'https://moorparkrotary.org/donate': { body: DONATE_PAGE },
        });
        const result = await checkSite(
          {
            name: 'Rotary International',
            nameIsShared: true,
            filerName: 'ROTARY CLUB OF MOORPARK',
            website: 'moorparkrotary.org',
          },
          { fetchPage: fetched.fetchPage },
        );
        expect(result).toMatchObject({ donateUrl: 'https://moorparkrotary.org/donate' });
      });

      it('gives a PTA that files its school no link from the school', async () => {
        const { result } = check(
          {
            'https://www.acaciaschool.org/': {
              body: page(
                'Acacia Elementary School',
                `<h1>Acacia Elementary School</h1><a href="/foundation/donate">Donate</a>
                 <a href="https://donorbox.org/acacia">Give</a>`,
              ),
            },
            'https://www.acaciaschool.org/foundation/donate': { body: DONATE_PAGE },
            'https://donorbox.org/acacia': { body: DONATE_PAGE },
          },
          'Acacia Elementary PTA',
          'www.acaciaschool.org',
        );
        expect(await result).toMatchObject({ status: 'ok', donateUrl: null });
      });

      it('gives a foundation that files its college no link from the college', async () => {
        const { result } = check(
          {
            'https://www.oxnardcollege.edu/': {
              body: page(
                'Home | Oxnard College',
                `${words}<p>Oxnard College Foundation</p><a href="/give">Give</a>`,
              ),
            },
            'https://www.oxnardcollege.edu/give': { body: DONATE_PAGE },
          },
          'The Oxnard College Foundation',
          'www.oxnardcollege.edu',
        );
        expect(await result).toMatchObject({ status: 'ok', donateUrl: null });
      });

      it('gives a foundation the page on its college site that is its own', async () => {
        const { result } = check(
          {
            'https://www.oxnardcollege.edu/': {
              body: page(
                'Home | Oxnard College',
                `${words}<p>Oxnard College Foundation</p><a href="/give">Give</a>`,
              ),
            },
            'https://www.oxnardcollege.edu/give': {
              body: page('Oxnard College Foundation | Oxnard College', '<p>Your gift matters.</p>'),
            },
          },
          'The Oxnard College Foundation',
          'www.oxnardcollege.edu',
        );
        expect(await result).toMatchObject({ donateUrl: 'https://www.oxnardcollege.edu/give' });
      });

      it('leaves California Lutheran University its own link', async () => {
        const { result } = check(
          {
            'https://www.callutheran.edu/': {
              body: page('California Lutheran University', '<a href="/giving/">Give</a>'),
            },
            'https://www.callutheran.edu/giving/': {
              body: page('Give to Cal Lutheran', '<p>Your gift matters.</p>'),
            },
          },
          'California Lutheran University',
          'www.callutheran.edu',
        );
        expect(await result).toMatchObject({ donateUrl: 'https://www.callutheran.edu/giving/' });
      });
    });

    it('rejects a page body with an address it cannot read', async () => {
      const { result } = check({ [HOME_URL]: { finalUrl: 'not a url', body: HOME } });
      expect(await rejection(result)).toBe('invalid_url');
    });
  });
});
