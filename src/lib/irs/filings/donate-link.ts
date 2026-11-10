// Find the link a donor should follow on an organization's website. A wrong link sends someone's
// money to the wrong place, so this errs toward finding nothing. A link counts only when it says
// it takes money, leads to the organization's own site or to a platform built for donations, and
// answers when we try it. The caller also makes the organization speak for it (site-check.ts).
// The site never processes a donation: this only picks where "Donate" goes.

import { isHomePath, registrableDomain, SHARED_DOMAINS } from '@/lib/claims/domain';
import {
  collapseToLine,
  decodeHtmlEntities,
  dropElements,
  stripComments,
} from '@/lib/news/plain-text';
import type { PageFetcher, PageResponse } from './site-fetch';

export interface DonateCandidate {
  url: string;
  via: 'own_site' | 'platform';
  score: number;
}

/**
 * Services whose pages exist to take money for the account holder, matched on the registrable
 * domain so that givebutter.com.example.org is not Givebutter. Conservative on purpose: nothing
 * here lets one person collect from strangers under a name they chose, which is why Venmo, Cash
 * App and plain gofundme.com are absent. PayPal, Stripe and GoFundMe share a domain with things
 * that are not donation pages, so isKnownDonationHost treats them by path or by host.
 */
const DONATION_PLATFORMS: ReadonlySet<string> = new Set([
  // Donation forms and fundraising software for nonprofits
  'givebutter.com',
  'zeffy.com',
  'donorbox.org',
  'givelively.org',
  'classy.org',
  'networkforgood.com',
  'networkforgood.org',
  'bloomerang.co',
  'bloomerang.com',
  'kindful.com',
  'qgiv.com',
  'neoncrm.com',
  'neonone.com',
  'blackbaud.com',
  'etapestry.com',
  'donorperfect.com',
  'donorperfect.net',
  'salsalabs.com',
  'salsalabs.org',
  'everyaction.com',
  'ngpvan.com',
  'mobilecause.com',
  'flipcause.com',
  'mightycause.com',
  'givegab.com',
  'fundraiseup.com',
  'raisely.com',
  'funraise.io',
  'funraise.org',
  'donately.com',
  'givecampus.com',
  // Church giving
  'tithe.ly',
  'pushpay.com',
  'subsplash.com',
  'easytithe.com',
  'onrealm.org',
  'ccbchurch.com',
  'breezechms.com',
  'planningcenteronline.com',
  'churchcenter.com',
]);

/** PayPal's donation pages, a locale prefix allowed. paypal.me redirects to /paypalme/. */
const PAYPAL_DONATION_PATH =
  /^(?:\/[a-z]{2}(?:_[a-z]{2})?)?\/(?:donate(?:\/|$)|cgi-bin\/webscr(?:\/|$)|paypalme\/)/i;

export function isKnownDonationHost(url: URL): boolean {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  const host = url.hostname.toLowerCase();
  if (host === 'buy.stripe.com' || host === 'donate.stripe.com') return true;
  if (host === 'charity.gofundme.com') return true;
  const domain = registrableDomain(host);
  if (domain === 'paypal.me') return url.pathname.length > 1;
  if (domain === 'paypal.com') return PAYPAL_DONATION_PATH.test(url.pathname);
  return domain !== null && DONATION_PLATFORMS.has(domain);
}

function isPayPal(url: URL): boolean {
  const domain = registrableDomain(url.hostname);
  return domain === 'paypal.com' || domain === 'paypal.me';
}

/** A PayPal address with none of these opens a form that pays nobody in particular. */
function namesPayPalRecipient(url: URL): boolean {
  if (registrableDomain(url.hostname) === 'paypal.me') return true;
  if (/\/paypalme\/[^/]/i.test(url.pathname)) return true;
  return ['hosted_button_id', 'business', 'campaign_id'].some((name) =>
    url.searchParams.get(name)?.trim(),
  );
}

/**
 * Shared hosts that give each tenant a subdomain of its own, so the full host is the tenant. On the
 * others (a social profile, a campaign page, a mail provider's old home pages) the path is the
 * tenant or nobody is, and a link on the same host can be anyone's.
 */
const SUBDOMAIN_TENANT_DOMAINS: ReadonlySet<string> = new Set([
  'wixsite.com',
  'wix.com',
  'squarespace.com',
  'wordpress.com',
  'blogspot.com',
  'blogger.com',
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
  'mystrikingly.com',
  'jimdosite.com',
  'site123.me',
  'yolasite.com',
  'webs.com',
  'tumblr.com',
  'medium.com',
  'substack.com',
  'canva.site',
  'framer.website',
  'herokuapp.com',
  'web.app',
  'firebaseapp.com',
  'pages.dev',
  'azurewebsites.net',
  'eventbrite.com',
]);

/** True for acme.wixsite.com and false for www.facebook.com, where the path is the tenant. */
function isTenantSubdomain(host: string, domain: string): boolean {
  if (!SUBDOMAIN_TENANT_DOMAINS.has(domain) || host === domain) return false;
  return !PLATFORM_OWN_SUBDOMAINS.has(host.split('.')[0]);
}

/** Every Google Sites page is on this one host: /view/<site> or /site/<site> is the tenant. */
function googleSitesTenant(url: URL): string {
  return url.pathname.split('/').slice(1, 3).join('/').toLowerCase();
}

/**
 * True when a link stays on the site of the page that carries it. On a shared host the registrable
 * domain says nothing, because everyone on wixsite.com has it, so the tenant has to be the same,
 * and where nothing tells one tenant from the next the answer is no.
 */
function isSameSite(link: URL, page: URL): boolean {
  const pageHost = page.hostname.toLowerCase();
  const linkHost = link.hostname.toLowerCase();
  const domain = registrableDomain(pageHost);
  if (!domain) return false;
  if (!SHARED_DOMAINS.has(domain)) return registrableDomain(linkHost) === domain;
  if (linkHost !== pageHost) return false;
  if (pageHost === 'sites.google.com') return googleSitesTenant(link) === googleSitesTenant(page);
  return isTenantSubdomain(pageHost, domain);
}

/** One owner as far as two addresses can say. Everyone on wixsite.com shares its domain. */
function isSameOwner(a: URL, b: URL): boolean {
  const domain = registrableDomain(a.hostname);
  if (!domain || domain !== registrableDomain(b.hostname)) return false;
  return !SHARED_DOMAINS.has(domain) || a.hostname.toLowerCase() === b.hostname.toLowerCase();
}

/** www.example.org and example.org are one site. */
export function siteHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, '');
}

/** The part of a larger site that an organization's pages occupy. */
export interface SiteSection {
  host: string;
  /** Where its pages start. Ends in a slash. */
  path: string;
  /** True when nothing tells its pages from the rest of the host, so no link counts as inside. */
  closed?: boolean;
}

const FILE_ENDING = /\.[a-z0-9]{2,5}$/i;
/** File names that stand for their folder rather than a page of their own. */
const HOME_FILE_STEM = /^(?:index|default|home)$/i;

/** A loop, because a regular expression for this is quadratic on a long run of slashes. */
function withoutTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === '/') end -= 1;
  return path.slice(0, end);
}

/** /pta, /pta/ and /pta/index.html are all the section /pta/, and /pages/pta.html is /pages/pta/. */
function sectionPath(pathname: string): string {
  const trimmed = withoutTrailingSlashes(pathname);
  const name = trimmed.slice(trimmed.lastIndexOf('/') + 1);
  if (!FILE_ENDING.test(name)) return `${trimmed}/`;
  const stem = name.replace(FILE_ENDING, '');
  const folder = trimmed.slice(0, trimmed.length - name.length - 1);
  return folder && HOME_FILE_STEM.test(stem) ? `${folder}/` : `${folder}/${stem}/`;
}

/**
 * The section of a larger site a page belongs to, or null when its site is the whole of its domain.
 * A student group on a university's site still has the university's Donate button in its menu, and
 * that button gives to the university. A page is such a section when the filed address points below
 * the root of its host, when a forward landed below the root of a different host, or when it sits
 * on a subdomain of someone's domain. A forward within one host is the site's own home page. A
 * shared host is left to isSameSite, which knows where its tenants begin.
 *
 * Some sections admit no link at all, because nothing marks where they end: a page addressed by its
 * query, an address below the root that forwards to a root, and a subdomain that forwards to the
 * root of its own domain. Those landed on the larger site's home page or on a page of it that the
 * path cannot tell apart. A subdomain that moved to another registrable domain has its own site.
 */
export function siteSection(page: URL, filed: URL): SiteSection | null {
  const host = siteHost(page.hostname);
  const domain = registrableDomain(host);
  if (!domain || SHARED_DOMAINS.has(domain)) return null;
  const nothing: SiteSection = { host, path: '/', closed: true };
  const isBareHome = (url: URL) => isHomePath(url.pathname) && !withoutTracking(url.search);
  if (!isBareHome(filed) && isHomePath(page.pathname)) return nothing;

  const filedHost = siteHost(filed.hostname);
  const moved = filedHost !== host;
  const address = moved ? page : filed;
  if (withoutTracking(address.search)) return nothing;
  if (!isHomePath(address.pathname)) return { host, path: sectionPath(address.pathname) };

  const filedDomain = registrableDomain(filedHost);
  if (moved && filedHost !== filedDomain && filedDomain === domain) return nothing;
  return host === domain ? null : { host, path: '/' };
}

function isInSection(link: URL, section: SiteSection): boolean {
  if (section.closed) return false;
  const host = siteHost(link.hostname);
  const onHost = host === section.host || host.endsWith(`.${section.host}`);
  return onHost && link.pathname.toLowerCase().startsWith(section.path.toLowerCase());
}

/**
 * The words a visitor reads, on one line. Every tag becomes a space, because a menu written as
 * <a>Home</a><a>Donate</a> and a title with no space after it would otherwise read as one word,
 * and these checks compare whole words.
 */
export function visibleText(html: string): string {
  const withoutCode = dropElements(stripComments(html), [
    'script',
    'style',
    'noscript',
    'template',
    'svg',
  ]);
  return collapseToLine(decodeHtmlEntities(withoutCode.replace(/<[^<>]*>/g, ' ')));
}

/** Elements with no closing tag, so nothing can be inside them. */
const VOID_ELEMENTS: ReadonlySet<string> = new Set(
  'area base br col embed hr img input link meta param source track wbr'.split(' '),
);

/** A whole page hidden until its scripts have run is a loading trick, not hidden text. */
const WHOLE_PAGE_ELEMENTS: ReadonlySet<string> = new Set(['html', 'head', 'body']);

/** Any opening or closing tag. Quote-aware, like OPENING_TAG, so a ">" in an attribute is safe. */
const ANY_TAG = /<(\/?)([a-z][a-z0-9:-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi;
/** Most tags have none of this, and those never reach the attribute parser. */
const MAY_HIDE = /hidden|display\s*:\s*none/i;
const HIDING_STYLE = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i;

function hidesItsContents(attributeText: string): boolean {
  if (!MAY_HIDE.test(attributeText)) return false;
  const attributes = attributesOf(attributeText);
  if (attributes.has('hidden')) return true;
  if (attributes.get('aria-hidden')?.trim().toLowerCase() === 'true') return true;
  return HIDING_STYLE.test(attributes.get('style') ?? '');
}

/**
 * Remove every element a visitor cannot see, in one forward pass that counts nesting of the one
 * element being dropped. An opener whose closing tag never comes stays, with the rest of the page,
 * so a page of unclosed openers costs no more than a well formed one.
 */
export function dropHiddenElements(html: string): string {
  let out = '';
  let cursor = 0;
  let open: string | null = null;
  let depth = 0;
  for (const match of html.matchAll(ANY_TAG)) {
    const name = match[2].toLowerCase();
    const isClosing = match[1] === '/';
    const isSelfClosed = match[3].endsWith('/');
    if (open !== null) {
      if (name !== open || isSelfClosed) continue;
      depth += isClosing ? -1 : 1;
      if (depth > 0) continue;
      open = null;
      cursor = match.index + match[0].length;
    } else if (
      !isClosing &&
      !isSelfClosed &&
      !VOID_ELEMENTS.has(name) &&
      !WHOLE_PAGE_ELEMENTS.has(name) &&
      hidesItsContents(match[3])
    ) {
      out += html.slice(cursor, match.index);
      cursor = match.index;
      open = name;
      depth = 1;
    }
  }
  return out + html.slice(cursor);
}

/** The page's markup without comments, code or the text of a form field. */
export function markupWithoutCode(html: string): string {
  return dropElements(stripComments(html), ['script', 'style', 'template', 'textarea']);
}

/** A label as bare lower-case words: "Donate Now!" becomes "donate now". */
function bareWords(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['\u2018\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The longest run of text with no space in it that is still read as a word. */
export const MAX_TOKEN_LENGTH = 200;
/** How much of a page's text is read. Real pages say what they are long before this. */
export const MAX_TEXT_READ = 200_000;

/**
 * What a page says, as bare words. Normalizing is quadratic on a long run of combining marks, and
 * nothing that long is a word, so those go first and a hostile page cannot stall the run.
 */
function pageWords(html: string): string {
  return bareWords(
    visibleText(html)
      .slice(0, MAX_TEXT_READ)
      .split(' ')
      .filter((token) => token.length <= MAX_TOKEN_LENGTH)
      .join(' '),
  );
}

const MAX_LABEL_WORDS = 8;
const MAX_HEADINGS_READ = 8;
const IMAGE_NAME_SCORE = 20;

/** Link text that says the link takes money, strongest first. "Support us" is the weakest. */
const LABEL_SIGNALS: readonly (readonly [RegExp, number])[] = [
  [/^(?:please )?donate(?: now| today| here| online| securely)?$/, 100],
  [/^make an? (?:[a-z]+ ){0,2}(?:donation|gift)(?: now| today| here| online)?$/, 95],
  [/^give(?: now| today| here| online)?$/, 90],
  [/^(?:online |secure )?donations?$/, 85],
  [/\bdonate\b/, 80],
  [/^(?:online )?giving$|^(?:ways|how) to give$/, 65],
  [/^contribute(?: now| today| here| online)?$/, 60],
  [/^(?:online )?tithes?(?: and offerings?)?$/, 60],
  [/^support (?:us|our (?:work|mission|cause))(?: now| today)?$/, 40],
];

/** Web address segments that name a donation page, strongest first. */
const PATH_SIGNALS: readonly (readonly [RegExp, number])[] = [
  [/^donat(?:e|ions?)(?:[-_].*)?$|^make[-_]a[-_](?:donation|gift)$|^online[-_]donations?$/, 30],
  [/^giv(?:e|ing)$|^give[-_](?:now|today|online)$|^online[-_]giving$|^e[-_]?giving$/, 25],
  [/^(?:ways|how)[-_]to[-_](?:give|donate)$/, 20],
  [/^contribute$/, 15],
];

/** Giving something other than money. Matched as whole words on bare text. */
const GIFT_IN_KIND =
  /\b(?:cars?|vehicles?|autos?|boats?|trucks?|rvs?|motorcycles?|goods|clothing|clothes|shoes|furniture|food|blood|plasma|milk|organs?|marrow|hair|items?|in kind|inkind|wish ?lists?|amazon|books?|toys?|supplies|equipment|instruments?|eyeglasses|films?|tapes?|stocks?|securities|crypto|cryptocurrency|bitcoin|land|real estate|your time)\b/;

/** Links that sit beside a donation link on the same menu but do something else. */
const OTHER_PURPOSE =
  /\b(?:thrift|stores?|shops?|shopping|merch|merchandise|volunteers?|volunteering|sponsors?|sponsorships?|memberships?|members?|planned|legacy|estate|bequests?|rollover|requests?|receipts?|policy|policies|guidelines|ticketing|tickets?|auctions?|tree)\b/;

/** "Donate to Food Share" names who gets the money. The part after "to" is not what is given. */
const RECIPIENT_CLAUSE = /\b(donate|give|contribute) to\b.*$/;

/**
 * Names a recipient other than the site itself, a word or three after the verb being allowed, as
 * in "Donate now to Hope House". On a platform that may be someone else.
 */
const OTHER_RECIPIENT =
  /\b(?:donate|give|contribute)(?: [a-z0-9]+){0,3} to (?!us\b|our\b(?! (?:friends|partners?)\b)|this\b)[a-z0-9]/;

function isForSomethingElse(words: string): boolean {
  return OTHER_PURPOSE.test(words) || GIFT_IN_KIND.test(words.replace(RECIPIENT_CLAUSE, '$1'));
}

const DOWNLOAD_PATH = /\.(?:pdf|docx?|xlsx?|pptx?|zip|jpe?g|png|gif|svg|mp[34])$/i;

/** A blog's list of posts filed under a word, which is not a page that takes money. */
const BLOG_LISTING_PATH = /\/(?:category|categories|tag|tags|archives?|author)\//i;

/** Subdomains a platform uses for itself, so the bare host is not one organization's page. */
const PLATFORM_OWN_SUBDOMAINS: ReadonlySet<string> = new Set([
  'www',
  'secure',
  'app',
  'give',
  'donate',
  'my',
  'go',
  'help',
  'support',
  'blog',
  'info',
  'crm',
  'host',
  'pages',
  'weblink',
  'learn',
  'about',
  'docs',
  'charity',
]);

interface Anchor {
  href: string;
  label: string;
  /** The text, image alt, aria-label and title together, for the checks that reject a link. */
  allText: string;
  /** The file names of images inside the anchor, as bare words. */
  imageNames: string;
}

/** Quote-aware, and no alternative can cross a "<", so a page of unclosed tags stays linear. */
const OPENING_TAG = /<a(?=[\s/>])((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi;
const ANCHOR_END = /<\/a\s*>|<a[\s/>]/i;
const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;
const IMAGE_TAG = /<img\b[^<>]*>/gi;
/** Longest stretch of markup read as one anchor's contents. */
const MAX_ANCHOR_CONTENT = 4096;
/** Longest piece of an anchor's text that is read. A label is a few words. */
const MAX_LABEL_TEXT = 1000;
/** No browser or form needs a longer link, and a longer one is a page built to be slow. */
const MAX_HREF_LENGTH = 2048;
/** A host name cannot be longer than this, so anything longer is not a real site. */
const MAX_HOST_LENGTH = 253;
const MAX_PATH_SEGMENT = 200;
/** The edit forms refuse a longer address, and one stored here would block every save. */
export const MAX_STORED_URL = 500;

function attributesOf(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of tag.matchAll(ATTRIBUTE)) {
    const name = match[1].toLowerCase();
    if (attributes.has(name)) continue;
    attributes.set(name, decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? ''));
  }
  return attributes;
}

function anchorsOf(html: string): Anchor[] {
  const anchors: Anchor[] = [];
  for (const match of html.matchAll(OPENING_TAG)) {
    const attributes = attributesOf(match[1]);
    const href = attributes.get('href');
    if (!href) continue;
    // Marked as written by a visitor, such as a blog comment, so it speaks for nobody here.
    if (/(?:^|\s)ugc(?:\s|$)/i.test(attributes.get('rel') ?? '')) continue;
    const start = match.index + match[0].length;
    const tail = html.slice(start, start + MAX_ANCHOR_CONTENT);
    const end = tail.search(ANCHOR_END);
    const inner = end === -1 ? tail : tail.slice(0, end);
    const images = [...inner.matchAll(IMAGE_TAG)].map((image) =>
      attributesOf(image[0].slice(4, -1)),
    );
    const alts = images.map((image) => image.get('alt') ?? '').join(' ');
    const imageNames = images
      .map((image) => (image.get('src') ?? '').split(/[?#]/)[0].split('/').pop() ?? '')
      .join(' ');
    const [text, alt, aria, title] = [
      visibleText(inner),
      alts,
      attributes.get('aria-label') ?? '',
      attributes.get('title') ?? '',
    ].map((value) => value.slice(0, MAX_LABEL_TEXT));
    anchors.push({
      href: href.trim(),
      label: bareWords([text, alt, aria, title].find((value) => bareWords(value)) ?? ''),
      allText: bareWords(`${text} ${alt} ${aria} ${title}`),
      imageNames: bareWords(imageNames),
    });
  }
  return anchors;
}

function labelScore(label: string): number {
  if (!label || label.split(' ').length > MAX_LABEL_WORDS) return 0;
  return LABEL_SIGNALS.find(([pattern]) => pattern.test(label))?.[1] ?? 0;
}

/** "donate-2" and "donate_12" read as "donate". A loop: the expression is quadratic on digits. */
function withoutTrailingNumber(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] >= '0' && text[end - 1] <= '9') end -= 1;
  if (end === text.length) return text;
  return text[end - 1] === '-' || text[end - 1] === '_'
    ? text.slice(0, end - 1)
    : text.slice(0, end);
}

function segmentScore(segment: string): number {
  const capped = segment.slice(0, MAX_PATH_SEGMENT);
  let text = capped;
  try {
    text = decodeURIComponent(capped);
  } catch {
    // A segment that is not valid percent-encoding is read as it stands.
  }
  const bare = withoutTrailingNumber(text.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, ''));
  return PATH_SIGNALS.find(([pattern]) => pattern.test(bare))?.[1] ?? 0;
}

function pathScore(link: URL): number {
  const subdomain = link.hostname.toLowerCase().split('.')[0];
  const fromHost = /^(?:donate|donations?|give|giving)$/.test(subdomain) ? 20 : 0;
  return Math.max(fromHost, ...link.pathname.split('/').map(segmentScore));
}

/** Campaign tags and the ids that ad networks and share buttons add. Nothing a page depends on. */
const TRACKING_PARAMETER = /^(?:utm_[^=]*|fbclid|gclid|msclkid|usp)(?:=|$)/i;

/** The query with tracking parameters removed and every other parameter left byte for byte. */
export function withoutTracking(search: string): string {
  const kept = search
    .replace(/^\?/, '')
    .split('&')
    .filter((part) => part !== '' && !TRACKING_PARAMETER.test(part));
  return kept.length > 0 ? `?${kept.join('&')}` : '';
}

/** The home page of a host the platform keeps for itself, whatever the query says. */
function isPlatformHome(link: URL): boolean {
  if (!isHomePath(link.pathname)) return false;
  const labels = link.hostname.toLowerCase().split('.');
  return labels.length < 3 || PLATFORM_OWN_SUBDOMAINS.has(labels[0]);
}

/** A platform's home page is not this organization's form, nor is a PayPal form with no payee. */
function isOnePlatformPage(link: URL): boolean {
  if (isPlatformHome(link)) return false;
  return !isPayPal(link) || namesPayPalRecipient(link);
}

/** Where a forward may land on a platform. PayPal can swap a button id for a one-time token. */
function isPlatformLanding(url: URL): boolean {
  return isOnePlatformPage(url) || (isPayPal(url) && url.searchParams.has('token'));
}

/** Path words the platforms use for their own routes, which name nobody's account. */
const PLATFORM_ROUTE_WORDS: ReadonlySet<string> = new Set(
  [
    'donate donation donations donation-form donor-form give giving for form forms',
    'campaign campaigns c o to embed fundraiser fundraisers onlineforms cart v1',
    'hosteddonation weblink weblink.aspx',
  ].flatMap((line) => line.split(' ')),
);

const LOCALE_SEGMENT = /^[a-z]{2}(?:[-_][a-z]{2})?$/i;

/**
 * Whose account a platform link goes to, as far as its address can say. Two links with different
 * answers may pay different people. Every PayPal button looks alike from here, and so does every
 * Stripe payment link, so each of those is one account however many there are.
 */
function platformAccount(link: URL): string {
  const host = link.hostname.toLowerCase();
  const domain = registrableDomain(host) ?? host;
  if (domain === 'paypal.com' || domain === 'paypal.me') return 'paypal';
  if (domain === 'stripe.com') return 'stripe';
  // DonorPerfect says whose form it is in this parameter, on whichever of its hosts it is served.
  const donorPerfectId = domain.startsWith('donorperfect.') ? link.searchParams.get('name') : null;
  if (donorPerfectId) return `donorperfect/${donorPerfectId.toLowerCase()}`;
  if (host.split('.').length >= 3 && !PLATFORM_OWN_SUBDOMAINS.has(host.split('.')[0])) return host;
  const name = link.pathname
    .toLowerCase()
    .split('/')
    .find((part) => part && !LOCALE_SEGMENT.test(part) && !PLATFORM_ROUTE_WORDS.has(part));
  return `${domain}/${name ?? withoutTracking(link.search)}`;
}

function storedUrl(link: URL, via: DonateCandidate['via'], page: URL): string {
  const url = new URL(link);
  url.search = withoutTracking(link.search);
  // Every platform on the list serves https, and so does a site whose page came over https, so
  // a donor is sent over plain http only by a site that has nothing else.
  if (via === 'platform' || page.protocol === 'https:') url.protocol = 'https:';
  return url.toString();
}

function withoutFragment(url: URL): string {
  return url.toString().split('#')[0].replace(/\/$/, '');
}

function resolveLink(href: string, base: URL): URL | null {
  if (href === '' || href.startsWith('#') || href.length > MAX_HREF_LENGTH) return null;
  if (/^(?:mailto|tel|sms|javascript|data|ftp|file):/i.test(href)) return null;
  try {
    const url = new URL(href, base);
    // A user name in a link makes https://paypal.com@stranger.example/ read like PayPal.
    if (url.username || url.password || url.hostname.length > MAX_HOST_LENGTH) return null;
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

/** The page's <base href>, which is what a browser resolves relative links against. */
function baseOf(html: string, page: URL): URL {
  const tag = /<base\b[^<>]*>/i.exec(html);
  const href = tag ? attributesOf(tag[0].slice(5, -1)).get('href') : undefined;
  if (!href) return page;
  try {
    return new URL(href, page);
  } catch {
    return page;
  }
}

function judgeAnchor(
  anchor: Anchor,
  link: URL,
  page: URL,
  section: SiteSection | null,
): DonateCandidate | null {
  // Inside a larger site, a form on a platform could be the larger site's, and nothing says whose.
  if (section && isKnownDonationHost(link)) return null;
  if (section && !isInSection(link, section)) return null;
  const via: DonateCandidate['via'] | null = isKnownDonationHost(link)
    ? 'platform'
    : isSameSite(link, page)
      ? 'own_site'
      : null;
  if (!via) return null;
  if (DOWNLOAD_PATH.test(link.pathname) || BLOG_LISTING_PATH.test(link.pathname)) return null;
  if (isForSomethingElse(anchor.allText)) return null;

  const pathWords = bareWords(link.pathname);
  if (OTHER_PURPOSE.test(pathWords)) return null;
  if (OTHER_PURPOSE.test(link.hostname.toLowerCase().split('.')[0])) return null;
  if (via === 'own_site' && isForSomethingElse(pathWords)) return null;
  if (via === 'platform') {
    if (!isOnePlatformPage(link)) return null;
    // On a page that is itself a tenant of the platform, a sibling on that host is anyone's.
    if (isSiblingOnPathTenantHost(link, page)) return null;
  }

  let signal = labelScore(anchor.label) + pathScore(link);
  // A PayPal button is often nothing but a picture called donate.gif. On a page of our own that
  // name would prove nothing, and on a platform the picture is the button.
  if (signal === 0 && via === 'platform' && /\bdonat/.test(anchor.imageNames)) {
    signal = IMAGE_NAME_SCORE;
  }
  if (signal === 0) return null;
  const url = storedUrl(link, via, page);
  return url.length <= MAX_STORED_URL ? { url, via, score: signal } : null;
}

function isSiblingOnPathTenantHost(link: URL, page: URL): boolean {
  const host = page.hostname.toLowerCase();
  const domain = registrableDomain(host);
  if (!domain || !SHARED_DOMAINS.has(domain) || link.hostname.toLowerCase() !== host) return false;
  return !isTenantSubdomain(host, domain);
}

/**
 * Donation links on a page, best first. A tie goes to the organization's own site. On a section of
 * a larger site (siteSection), only links inside that section count. A page with more than one
 * platform account on it could be listing partners or sponsors, and nothing says which is its own,
 * so it gives no platform link. An account the page says belongs to someone else still counts.
 */
export function findDonateCandidates(
  html: string,
  pageUrl: string,
  section: SiteSection | null = null,
): DonateCandidate[] {
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return [];
  }
  const markup = dropElements(markupWithoutCode(html), ['title']);
  const shownHrefs = new Set(anchorsOf(dropHiddenElements(markup)).map((anchor) => anchor.href));
  const base = baseOf(markup, page);
  const here = withoutFragment(page);
  const best = new Map<string, DonateCandidate>();
  const accounts = new Set<string>();
  for (const anchor of anchorsOf(markup)) {
    const link = resolveLink(anchor.href, base);
    if (!link || withoutFragment(link) === here) continue;
    const candidate = judgeAnchor(anchor, link, page, section);
    if (!candidate) continue;
    if (candidate.via === 'platform') {
      // A drop-down hidden until a visitor hovers is still the site's own menu, so a hidden link on
      // the site counts. A hidden link to a form on a platform could be anyone's.
      if (!shownHrefs.has(anchor.href)) continue;
      accounts.add(platformAccount(link));
      if (OTHER_RECIPIENT.test(anchor.allText)) continue;
    }
    const key = candidate.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
    const seen = best.get(key);
    if (!seen || candidate.score > seen.score) best.set(key, candidate);
  }
  return [...best.values()]
    .filter((candidate) => candidate.via !== 'platform' || accounts.size <= 1)
    .sort(
      (a, b) => b.score - a.score || Number(a.via === 'platform') - Number(b.via === 'platform'),
    );
}

export function isHtmlResponse(page: PageResponse): boolean {
  const type = page.contentType?.toLowerCase().trim();
  if (type) return type.includes('html');
  return /<(?:!doctype html|html|head|body|title)\b/i.test(page.body.slice(0, 4096));
}

/** Longest title read. A real one is a line, and a title is normalized later. */
const MAX_TITLE_LENGTH = 1000;

/** The page's title with entities decoded and whitespace settled, or null. */
export function pageTitle(html: string): string | null {
  const start = /<title\b[^<>]*>/i.exec(html);
  if (!start) return null;
  const from = start.index + start[0].length;
  const end = html.slice(from).search(/<\/title\s*>/i);
  if (end === -1) return null;
  const raw = html.slice(from, from + Math.min(end, MAX_TITLE_LENGTH));
  return collapseToLine(decodeHtmlEntities(raw)) || null;
}

const NOT_FOUND_PAGE =
  /\b(?:404|not found|can ?not be found|cant be found|does ?nt exist|does not exist|no longer available)\b/;

/** A site that answers 200 for a missing page still says so in its title or main heading. */
function looksNotFound(html: string): boolean {
  const heading = /<h1\b[^<>]*>([\s\S]{0,500}?)<\/h1\s*>/i.exec(html)?.[1] ?? '';
  return NOT_FOUND_PAGE.test(bareWords(`${pageTitle(html) ?? ''} ${visibleText(heading)}`));
}

function redirectedHome(from: URL, to: URL): boolean {
  const isHome = (url: URL) => isHomePath(url.pathname) && !withoutTracking(url.search);
  return isHome(to) && !isHome(from);
}

/** What a meta refresh's content says to load: "0; url='https://x.org/'" gives https://x.org/. */
function refreshAddress(content: string): string | null {
  const lead = /^\s*[\d.]*\s*[;,\s]?\s*(?:url\s*=\s*)?/i.exec(content)?.[0] ?? '';
  const rest = content.slice(lead.length).trim();
  if (rest[0] !== '"' && rest[0] !== "'") return rest || null;
  const close = rest.indexOf(rest[0], 1);
  return (close === -1 ? rest.slice(1) : rest.slice(1, close)) || null;
}

/** Where a meta refresh sends a browser, a forward the fetch cannot see. Null when there is none. */
function metaRefreshTarget(html: string, page: URL): URL | null {
  // A refresh inside noscript fires only without JavaScript, and is how a site says it needs some.
  const markup = dropElements(stripComments(html), [
    'script',
    'style',
    'template',
    'noscript',
    'textarea',
  ]);
  for (const [tag] of markup.matchAll(/<meta\b[^<>]*>/gi)) {
    if (!/http-equiv/i.test(tag)) continue;
    const attributes = attributesOf(tag.slice('<meta'.length, -1));
    if (attributes.get('http-equiv')?.trim().toLowerCase() !== 'refresh') continue;
    const address = refreshAddress(attributes.get('content') ?? '');
    if (!address) continue;
    try {
      const target = new URL(address, page);
      if (target.protocol === 'https:' || target.protocol === 'http:') return target;
    } catch {
      // A refresh to an address that cannot be read goes nowhere.
    }
  }
  return null;
}

/**
 * The host a meta refresh on this page forwards to, when that is another registrable domain and
 * not a known donation platform. Null for no refresh, or one that stays home.
 */
export function refreshLeavesSite(html: string, pageUrl: string): string | null {
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return null;
  }
  const target = metaRefreshTarget(html, page);
  if (!target || isSameOwner(target, page) || isKnownDonationHost(target)) return null;
  return target.hostname.toLowerCase();
}

/** The body of each inline script. One forward pass, so an unclosed script stays linear. */
function inlineScripts(html: string): string[] {
  const scripts: string[] = [];
  const opener = /<script\b[^<>]*>/gi;
  const closer = /<\/script\s*>/gi;
  while (opener.exec(html) !== null) {
    closer.lastIndex = opener.lastIndex;
    const close = closer.exec(html);
    if (!close) break;
    scripts.push(html.slice(opener.lastIndex, close.index));
    opener.lastIndex = close.index + close[0].length;
  }
  return scripts;
}

/** location = "...", location.href = "...", location.replace("...") and their window. forms. */
const SCRIPT_FORWARD =
  /(?:(?<![\w$.])|\b(?:window|document|self|top|parent)\.)location(?:\.href\s*=(?!=)|\s*=(?!=)|\.(?:replace|assign)\s*\()\s*["'`]((?:https?:)?(?:\\?\/){2}[^"'`\s<>]+)/gi;

/** Every page WordPress.com hosts has a script that sends a visitor to it to log in. */
function isWordPressLogin(url: URL): boolean {
  return url.hostname === 'wordpress.com' && url.pathname.startsWith('/log-in');
}

/** True when a script on the page sends the browser to a different host, as a redirect would. */
function scriptForwardsAway(html: string, page: URL): boolean {
  const here = siteHost(page.hostname);
  return inlineScripts(html).some((script) =>
    [...script.matchAll(SCRIPT_FORWARD)].some((match) => {
      try {
        const target = new URL(match[1].replace(/\\\//g, '/'), page);
        return siteHost(target.hostname) !== here && !isWordPressLogin(target);
      } catch {
        return false;
      }
    }),
  );
}

const MENTIONS_GIVING =
  /\b(?:donat(?:e|es|ed|ing|ions?)|giv(?:e|ing)|gifts?|contribut(?:e|ions?))\b/;

/** Said in a page's title, main heading or address, these are enough on their own. */
const SAYS_DONATE =
  /\b(?:donat(?:e|es|ing|ions?)|give (?:now|today|online|here)|make a (?:[a-z]+ )?gift)\b/;

/**
 * Sentences that ask a reader for money, each counted once. Our statement of 501(c)(3) status is
 * left out because it sits in the footer of nearly every page of a nonprofit's site.
 */
const APPEALS: readonly RegExp[] = [
  /\byour (?:generous )?(?:donation|gift|contribution)s?\b/,
  /\bmake an? (?:[a-z]+ )?(?:donation|gift)\b/,
  /\btax deductible\b/,
  /\bone time\b/,
  /\bmonthly (?:gift|donation)s?\b/,
  /\bdonate (?:now|today|online|securely)\b/,
  /\bgive (?:now|today|online)\b/,
  /\bways to give\b/,
  /\bdonation (?:form|amount)\b/,
  /\bgift amount\b/,
  /\bevery (?:gift|donation|dollar)\b/,
  /\bdonations? (?:can|may|are|will|help)\b/,
];

const CLOSED_CAMPAIGN =
  /\b(?:no longer|not currently|not) accepting (?:donations?|gifts?|contributions?)\b|\b(?:campaign|fundraiser) (?:has |is )?(?:ended|closed|over)\b/;

function mainHeadings(html: string): string {
  const markup = dropElements(stripComments(html), ['script', 'style']);
  return [...markup.matchAll(/<h[12]\b[^<>]*>([\s\S]{0,300}?)<\/h[12]\s*>/gi)]
    .slice(0, MAX_HEADINGS_READ)
    .map((match) => visibleText(match[1]))
    .join(' ');
}

/**
 * True when the page itself asks for money. The word "Donate" in a site's menu is on every page, so
 * it proves nothing. A title or main heading that says donate is enough, and so is an address that
 * says so on a page that mentions giving at all. A softer word in any of those, such as "Giving",
 * which is also what a grantmaker calls the grants it makes, needs one appeal in the page. With
 * neither, it takes two appeals.
 */
function pageAsksForMoney(page: PageResponse, url: URL): boolean {
  const words = pageWords(page.body);
  if (CLOSED_CAMPAIGN.test(words)) return false;
  const appeals = APPEALS.filter((appeal) => appeal.test(words)).length;
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // A path that is not valid percent-encoding is read as it stands.
  }
  const onPage = bareWords(`${pageTitle(page.body) ?? ''} ${mainHeadings(page.body)}`);
  const address = bareWords(path);
  if (SAYS_DONATE.test(onPage)) return true;
  if (SAYS_DONATE.test(address)) return MENTIONS_GIVING.test(words);
  return MENTIONS_GIVING.test(`${onPage} ${address}`) ? appeals >= 1 : appeals >= 2;
}

const BOT_WALL_STATUSES: ReadonlySet<number> = new Set([401, 403, 429, 503]);

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

function platformPageIsLive(from: URL, to: URL, page: PageResponse): boolean {
  if (!isKnownDonationHost(to) || !isPlatformLanding(to) || redirectedHome(from, to)) return false;
  if (BOT_WALL_STATUSES.has(page.status)) return true;
  if (!isSuccess(page.status)) return false;
  if (CLOSED_CAMPAIGN.test(pageWords(page.body))) return false;
  return !looksNotFound(page.body);
}

function ownPageAsksForMoney(
  from: URL,
  to: URL,
  page: PageResponse,
  section: SiteSection | null,
): boolean {
  if (!isSuccess(page.status)) return false;
  // A meta refresh is a forward the fetch could not follow, and it gets the same tests.
  const landing = metaRefreshTarget(page.body, to) ?? to;
  if (redirectedHome(from, landing)) return false;
  // Our own /donate that forwards to a form on a platform is the common way to run one.
  if (!isSameSite(landing, from)) {
    return isKnownDonationHost(landing) && isPlatformLanding(landing) && !looksNotFound(page.body);
  }
  // A section's link that forwards out of the section lands on the larger site's own page.
  if (section && !isInSection(landing, section)) return false;
  if (!isHtmlResponse(page) || looksNotFound(page.body)) return false;
  if (scriptForwardsAway(page.body, to)) return false;
  return pageAsksForMoney(page, to);
}

/**
 * True when the link answers the way a working donation page does and, when the caller has a test
 * of its own, that test accepts the page that answered and where it landed.
 */
export async function verifyDonateLink(
  candidate: DonateCandidate,
  deps: {
    fetchPage: PageFetcher;
    section?: SiteSection | null;
    accept?: (page: PageResponse, landed: URL) => boolean;
  },
): Promise<boolean> {
  const page = await deps.fetchPage(candidate.url);
  if ('error' in page) return false;
  let from: URL;
  let to: URL;
  try {
    from = new URL(candidate.url);
    to = new URL(page.finalUrl);
  } catch {
    return false;
  }
  const works =
    candidate.via === 'platform'
      ? platformPageIsLive(from, to, page)
      : ownPageAsksForMoney(from, to, page, deps.section ?? null);
  return works && (deps.accept?.(page, to) ?? true);
}
