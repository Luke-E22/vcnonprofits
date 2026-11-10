// The email domain path of a claim (SPEC 5.10): the signed-in person's email domain must equal
// the organization's website domain. Pure functions, safe on the server and in the browser.
//
// This path approves a claim with no person looking at it, so it only opens when the website
// plainly belongs to the organization alone:
// - the website is the registrable domain itself (the name a registrar sells, such as example.org
//   or example.co.uk), or www. in front of it. A website on a subdomain (a chapter page on a
//   national organization's site, a store on a hosting platform, a page on a city or college
//   site) sits on a domain other people share, so an address at that domain proves nothing. The same
//   goes for a website that is a page further in than the home page: example.org/chapters/ventura
//   is one chapter on a site that belongs to someone else;
// - the domain is not a shared host (a mail provider, a site builder, a social profile);
// - the domain is not a government, military or school name (.gov, .mil, .edu, the state and city
//   names under .us), whose staff and students all hold addresses there.
// The email side is reduced to its registrable domain, so jane@mail.example.org still matches
// example.org. The email always comes from the verified auth user (getUser().email), never from
// profiles.email.

/**
 * Second-level suffixes under which a name is registered one label deeper, so that
 * "foodbank.org.uk" is the registrable domain of "www.foodbank.org.uk" rather than "org.uk". A
 * short list, not the Public Suffix List; the US state names under .us follow a rule instead (see
 * publicSuffixLength). A suffix missing here can only make a name look shorter than it is, and a
 * website that is not its own registrable domain never opens this path.
 */
const MULTI_LABEL_SUFFIXES = new Set([
  // Common country second levels
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.au',
  'org.au',
  'net.au',
  'co.nz',
  'org.nz',
  'com.mx',
  'org.mx',
  'co.jp',
  'or.jp',
  'com.br',
  'org.br',
  'gov.au',
  'edu.au',
  'ac.nz',
  'govt.nz',
  'gob.mx',
  'edu.mx',
  'gov.br',
  'edu.br',
]);

/** The .us second levels for city, county, school and library names: k12.ca.us and the like. */
const US_LOCALITY_KINDS = new Set(['k12', 'cc', 'lib', 'tec', 'gen', 'state', 'dst', 'cog', 'mus']);

/** Labels that mark a public suffix as government, military or education. */
const INSTITUTIONAL_LABELS = new Set(['gov', 'mil', 'edu', 'ac', 'gob', 'govt']);

/**
 * Domains many unrelated people share. A website hosted on one of these, or a mailbox at one, is
 * not evidence that a person runs an organization (SPEC 12: no claim is approved on a say-so), so
 * the email domain path is unavailable and the person uploads a document instead.
 */
export const SHARED_DOMAINS: ReadonlySet<string> = new Set([
  // Mail providers
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'aol.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'mail.com',
  'zoho.com',
  'yandex.com',
  'fastmail.com',
  'comcast.net',
  'att.net',
  'sbcglobal.net',
  'verizon.net',
  'cox.net',
  'charter.net',
  'earthlink.net',
  'roadrunner.com',
  'frontier.com',
  // Site builders, social profiles and fundraising pages people use as a website
  'google.com',
  'facebook.com',
  'fb.com',
  'instagram.com',
  'linkedin.com',
  'x.com',
  'twitter.com',
  'youtube.com',
  'tiktok.com',
  'linktr.ee',
  'wixsite.com',
  'wix.com',
  'squarespace.com',
  'wordpress.com',
  'blogspot.com',
  'weebly.com',
  'godaddysites.com',
  'square.site',
  'webflow.io',
  'carrd.co',
  'github.io',
  'netlify.app',
  'vercel.app',
  'business.site',
  'myshopify.com',
  'shopify.com',
  'mystrikingly.com',
  'jimdosite.com',
  'site123.me',
  'yolasite.com',
  'webs.com',
  'tumblr.com',
  'medium.com',
  'substack.com',
  'blogger.com',
  'canva.site',
  'framer.website',
  'herokuapp.com',
  'web.app',
  'firebaseapp.com',
  'pages.dev',
  'azurewebsites.net',
  'eventbrite.com',
  'gofundme.com',
  'givebutter.com',
  'paypal.com',
]);

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** No real web address is longer, and these values can come from a filing anyone can write. */
const WEBSITE_MAX_LENGTH = 2048;

const HOME_PATH =
  /^\/(?:(?:en|es|fr|de|it|pt|zh|ko|ja|vi|tl)(?:-[a-z]{2})?\/?)?(?:(?:index|default|home)(?:\.[a-z]+)?\/?)?$/i;

/** True for a site's home page: /, /index.html, /home, /en/. */
export function isHomePath(pathname: string): boolean {
  return HOME_PATH.test(pathname);
}

/**
 * A website value as a URL, or null for a blank, an overlong value, a non-web scheme or embedded
 * credentials.
 */
function websiteUrl(value: string | null | undefined): URL | null {
  const raw = (value ?? '').trim();
  if (!raw || raw.length > WEBSITE_MAX_LENGTH) return null;
  if (/^(?:mailto|tel|sms|javascript|data|file|ftp):/i.test(raw)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    // A user name or password in a website value is a trick, not a site.
    return url.username || url.password ? null : url;
  } catch {
    return null;
  }
}

/** Walks back from the end, because a regex for a trailing run takes quadratic time on many dots. */
function withoutTrailingDots(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === '.') end -= 1;
  return text.slice(0, end);
}

/**
 * The lowercase host name of a website value as the IRS file or a member typed it: "www.Example.org",
 * "https://example.org/about" and "example.org:8080/x" all give "example.org" or "www.example.org".
 * Null for a blank value, an IP address, a single-label name or anything that is not a host.
 */
export function hostName(value: string | null | undefined): string | null {
  const url = websiteUrl(value);
  if (!url) return null;
  const host = withoutTrailingDots(url.hostname.toLowerCase());
  if (!host || host.startsWith('[')) return null;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return null;
  if (!/[a-z]/.test(labels[labels.length - 1])) return null;
  return host;
}

/**
 * True for a state, city, county or school name under .us, such as ci.oxnard.ca.us. Two-letter
 * names under .us are reserved for the states, so ca.us itself is one too.
 */
function isUsLocality(labels: readonly string[]): boolean {
  return labels.at(-1) === 'us' && /^[a-z]{2}$/.test(labels.at(-2) ?? '');
}

/** How many trailing labels of a host are the public suffix: 1 for .org, 2 for .org.uk. */
function publicSuffixLength(labels: readonly string[]): number {
  for (let take = Math.min(3, labels.length); take >= 2; take -= 1) {
    if (MULTI_LABEL_SUFFIXES.has(labels.slice(-take).join('.'))) return take;
  }
  // <state>.us, and k12.<state>.us and its kin, are registered one label deeper.
  if (isUsLocality(labels)) {
    return labels.length >= 4 && US_LOCALITY_KINDS.has(labels.at(-3) ?? '') ? 3 : 2;
  }
  return 1;
}

/** The registrable domain of a host name: "www.news.example.org" gives "example.org". */
export function registrableDomain(host: string | null | undefined): string | null {
  const name = hostName(host);
  if (!name) return null;
  const labels = name.split('.');
  const take = publicSuffixLength(labels);
  return labels.length > take ? labels.slice(-(take + 1)).join('.') : null;
}

/**
 * True when a host is a government, military or education name (.gov, .mil, .edu, gov.uk and
 * the like) or a state, city or school name under .us. Many unrelated people hold addresses at
 * these, so they never open the email domain path.
 */
export function isInstitutionalHost(host: string | null | undefined): boolean {
  const name = hostName(host);
  if (!name) return false;
  const labels = name.split('.');
  if (isUsLocality(labels)) return true;
  return labels.slice(-publicSuffixLength(labels)).some((label) => INSTITUTIONAL_LABELS.has(label));
}

/**
 * The registrable domain of an organization's website, or null when there is no usable website
 * or it cannot stand for the organization: a shared host, a government or school name, a subdomain
 * of someone else's domain, or a page further in than the home page. Null means the email domain
 * path is unavailable.
 */
export function websiteDomain(website: string | null | undefined): string | null {
  const host = hostName(website);
  const domain = registrableDomain(host);
  if (!host || !domain) return null;
  if (SHARED_DOMAINS.has(domain) || isInstitutionalHost(host)) return null;
  const bare = host.startsWith('www.') ? host.slice('www.'.length) : host;
  if (bare !== domain) return null;
  return isHomePath(websiteUrl(website)?.pathname ?? '') ? domain : null;
}

/** The registrable domain of an email address: "Jane@Mail.Example.org" gives "example.org". */
export function emailDomain(email: string | null | undefined): string | null {
  const address = (email ?? '').trim();
  const at = address.lastIndexOf('@');
  if (at <= 0 || at === address.length - 1) return null;
  return registrableDomain(address.slice(at + 1));
}

/**
 * True when the email's registrable domain equals the website's domain, case-insensitively, the
 * website passes websiteDomain and the email is not at a shared domain. A missing website never
 * matches.
 */
export function domainsMatch(
  email: string | null | undefined,
  website: string | null | undefined,
): boolean {
  const fromWebsite = websiteDomain(website);
  const fromEmail = emailDomain(email);
  if (!fromWebsite || !fromEmail) return false;
  if (SHARED_DOMAINS.has(fromEmail)) return false;
  return fromWebsite === fromEmail;
}
