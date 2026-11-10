// Decide whether the website on a tax filing is real and belongs to the organization. The address
// was typed once, often years ago and often by an accountant, and domains lapse and get resold, so
// a page has to load, be a real page rather than a parked one, and name the organization before it
// reaches the Directory. When in doubt the answer is no: an empty website field costs little, and
// a stranger's site on a profile can cost a donor money.

import { hostName, registrableDomain, SHARED_DOMAINS } from '@/lib/claims/domain';
import { collapseToLine, decodeHtmlEntities } from '@/lib/news/plain-text';
import {
  dropHiddenElements,
  findDonateCandidates,
  isHtmlResponse,
  markupWithoutCode,
  MAX_STORED_URL,
  MAX_TEXT_READ,
  MAX_TOKEN_LENGTH,
  pageTitle,
  refreshLeavesSite,
  siteHost,
  siteSection,
  verifyDonateLink,
  visibleText,
  withoutTracking,
  type DonateCandidate,
} from './donate-link';
import type { PageFetcher, PageResponse } from './site-fetch';

export type SiteRejection =
  'invalid_url' | 'robots' | 'unreachable' | 'http_error' | 'not_html' | 'parked' | 'name_missing';

export type SiteCheckResult =
  | {
      status: 'ok';
      website: string;
      donateUrl: string | null;
      donateVia: 'own_site' | 'platform' | null;
      title: string | null;
      description: string | null;
    }
  | { status: 'rejected'; reason: SiteRejection; detail?: string };

/** robots.txt, the page, and what is left for Donate links. */
const MAX_REQUESTS_PER_SITE = 4;
const MAX_DONATE_CANDIDATES = 3;

// ---------------------------------------------------------------------------
// The website field as filed
// ---------------------------------------------------------------------------

const NOT_A_WEBSITE = /^(?:n\s*[./\\-]?\s*a\.?|none|no\s+web\s*site)$/i;

/** Endings common enough that a stray space or comma before one is safe to repair. */
const COMMON_ENDINGS = 'com|org|net|edu|gov|info|us|biz|foundation|church|charity|ngo|io|co';
const SPACE_AROUND_DOT = new RegExp(`\\s*\\.\\s*(${COMMON_ENDINGS})(?![a-z0-9-])`, 'gi');
const COMMA_FOR_DOT = /,\s*(com|org|net|edu|gov)(?![a-z0-9-])/gi;
/** "www.ojai rotary.org": a filer's space inside the name. Only safe after an explicit www. */
const SPACE_INSIDE_NAME = new RegExp(
  `^www\\.[a-z0-9-]+(?:\\s+[a-z0-9-]+)+\\.(?:${COMMON_ENDINGS})(?![a-z0-9-])`,
  'i',
);
/** "www,x.org", "ww.x.org", "www . x.org". The lookahead keeps a real name such as ww.com intact. */
const TYPED_WWW = /(^|[\s/:])w{2,5}\s*[.,]\s*(?=[a-z0-9-]+\s*[.,])/gi;
/**
 * "https//x.org", "https:x.org", "https : x.org". A bare word such as https.org has neither a colon
 * nor a slash and is left alone.
 */
const SCHEME = /^(https?)\s*(?::[\s/]*|\/[\s/]*)/i;

/** Names that never resolve on the public internet, and file names mistaken for addresses. */
const UNUSABLE_ENDINGS = new Set([
  'local',
  'localhost',
  'internal',
  'arpa',
  'test',
  'example',
  'invalid',
  'onion',
  'html',
  'htm',
  'php',
  'asp',
  'aspx',
  'pdf',
  'doc',
  'docx',
  'jpg',
  'jpeg',
  'png',
  'gif',
  'txt',
]);

const LEADING_PUNCTUATION = '("\'<[{*';
const TRAILING_PUNCTUATION = ')"\'>]}.,;:!?*';

/** Loops, because a regular expression for the trailing run is quadratic on a long run of dots. */
function trimPunctuation(token: string): string {
  let start = 0;
  while (start < token.length && LEADING_PUNCTUATION.includes(token[start])) start += 1;
  let end = token.length;
  while (end > start && TRAILING_PUNCTUATION.includes(token[end - 1])) end -= 1;
  return token.slice(start, end);
}

function isWebAddress(token: string): boolean {
  if (token.split('/')[0].includes('@')) return false;
  const host = hostName(token);
  if (!host) return false;
  const labels = host.split('.');
  const ending = labels[labels.length - 1];
  if (!/^[a-z]{2,}$/.test(ending) && !ending.startsWith('xn--')) return false;
  if (labels[0] === 'www' && labels.length < 3) return false;
  return !UNUSABLE_ENDINGS.has(ending);
}

/** A URL as a string, without the slash that a path of "/" alone would add. */
function withoutBareSlash(url: URL): string {
  const text = url.toString();
  return url.pathname === '/' && !url.search && !url.hash ? text.replace(/\/$/, '') : text;
}

/**
 * The website a filer meant, as an http or https URL, or null. Repairs what real filings contain:
 * capitals, no scheme, "https//x.org", spaces around dots, "ww.x.org", "www,example.org", trailing
 * punctuation, and "https: x.org path" (the e-file system turns slashes into spaces). A field with
 * several addresses gives the first one.
 */
export function normalizeWebsiteField(raw: string | null | undefined): string | null {
  let text = (raw ?? '')
    .normalize('NFKC')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\\/g, '/')
    .trim();
  if (!text || NOT_A_WEBSITE.test(text)) return null;
  // An all-capitals filing says nothing about the case of its path, and lower case is the likely one.
  if (!/[a-z]/.test(text)) text = text.toLowerCase();
  text = text
    .replace(TYPED_WWW, '$1www.')
    .replace(SPACE_AROUND_DOT, '.$1')
    .replace(COMMA_FOR_DOT, '.$1');

  let scheme: string | null = null;
  let spacedPath = false;
  for (let match = SCHEME.exec(text); match; match = SCHEME.exec(text)) {
    scheme = match[1].toLowerCase();
    spacedPath ||= /\s/.test(match[0]);
    text = text.slice(match[0].length);
  }
  text = text.replace(SPACE_INSIDE_NAME, (name) => name.replace(/\s+/g, ''));

  const tokens = text.split(/[\s;|,]+/).map(trimPunctuation);
  const first = tokens.findIndex(isWebAddress);
  if (first === -1) return null;
  let address = tokens[first];
  if (spacedPath) {
    const rest = tokens.slice(first + 1);
    const end = rest.findIndex(
      (token) => token === '' || /^https?$/i.test(token) || isWebAddress(token),
    );
    const path = end === -1 ? rest : rest.slice(0, end);
    address = [address.replace(/\/$/, ''), ...path].join('/');
  }

  try {
    const url = new URL(`${scheme ?? 'https'}://${address}`);
    url.pathname = url.pathname.replace(/\/{2,}/g, '/');
    url.hash = '';
    return withoutBareSlash(url);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// robots.txt
// ---------------------------------------------------------------------------

interface RobotsRule {
  allow: boolean;
  pattern: string;
}

/** Percent-encoding compared by what it means, so an encoded path and a plain one are the same. */
function decodedPath(path: string): string {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

/** The name this crawler answers to in robots.txt, the product token in SITE_CHECK_USER_AGENT. */
export const SITE_CHECK_ROBOTS_TOKEN = 'nonprofit-directory-link-check';

/** A group may name us with a version or by the start of the token, as older files do. */
function namesThisCrawler(agent: string): boolean {
  const name = agent.split('/')[0].trim().toLowerCase();
  return name !== '' && name !== '*' && SITE_CHECK_ROBOTS_TOKEN.startsWith(name);
}

/**
 * The rules that apply to this crawler: the groups that name it if there are any, otherwise the
 * groups that name User-agent: *. Groups may repeat, and they combine (RFC 9309).
 */
function rulesForThisCrawler(text: string): RobotsRule[] {
  const own: RobotsRule[] = [];
  const star: RobotsRule[] = [];
  let namedUs = false;
  let readingAgents = false;
  let forUs = false;
  let forAll = false;
  for (const raw of text.replace(/^\ufeff/, '').split(/\r\n|\r|\n/)) {
    const line = raw.split('#')[0].trim();
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === 'user-agent') {
      if (!readingAgents) {
        forUs = false;
        forAll = false;
      }
      readingAgents = true;
      forAll ||= value === '*';
      forUs ||= namesThisCrawler(value);
      namedUs ||= forUs;
    } else if (field === 'allow' || field === 'disallow') {
      readingAgents = false;
      if (!value) continue;
      const rule = { allow: field === 'allow', pattern: decodedPath(value) };
      if (forUs) own.push(rule);
      if (forAll) star.push(rule);
    }
  }
  return namedUs ? own : star;
}

/**
 * RFC 9309 path matching: "*" is any run of characters, "$" at the end anchors. Written out rather
 * than compiled to a regular expression, because the pattern comes from a stranger's server.
 */
function patternMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*');
  if (!path.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (let i = 1; i < parts.length; i += 1) {
    if (anchored && i === parts.length - 1) {
      return path.length - parts[i].length >= at && path.endsWith(parts[i]);
    }
    const next = path.indexOf(parts[i], at);
    if (next === -1) return false;
    at = next + parts[i].length;
  }
  return !anchored || at === path.length;
}

/** The longest matching rule decides, and Allow wins a tie. No match means allowed. */
export function robotsAllows(robotsTxt: string, pathAndQuery: string): boolean {
  const path = decodedPath(pathAndQuery);
  let longest = -1;
  let allowed = true;
  for (const rule of rulesForThisCrawler(robotsTxt)) {
    if (!patternMatches(rule.pattern, path)) continue;
    if (rule.pattern.length > longest || (rule.pattern.length === longest && rule.allow)) {
      longest = rule.pattern.length;
      allowed = rule.allow;
    }
  }
  return allowed;
}

interface RobotsFile {
  /** The host these rules govern, without www, wherever the file itself was forwarded. */
  host: string;
  /** The host that answered for the file, without www, after any redirect. */
  servedBy: string;
  text: string;
}

/**
 * RFC 9309: a server error may be hiding the rules, so nothing is read for now. It says nothing
 * lasting about the site, so it is reported as the server error it is, not as the site closing
 * itself to us, which would cost it a Donate link.
 */
interface RobotsServerError {
  serverError: number;
}

function pathOf(url: URL): string {
  return `${url.pathname}${url.search}`;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** A missing or broken file reads as empty, which allows everything. */
async function readRobots(
  site: URL,
  fetchPage: PageFetcher,
): Promise<RobotsFile | RobotsServerError | { error: string }> {
  const answer = await fetchPage(new URL('/robots.txt', site).toString());
  if ('error' in answer) return answer;
  if (answer.status >= 500) return { serverError: answer.status };
  const host = siteHost(site.hostname);
  const servedBy = siteHost(hostOf(answer.finalUrl) ?? site.hostname);
  const broken =
    answer.status < 200 ||
    answer.status >= 300 ||
    answer.contentType?.toLowerCase().includes('html') === true ||
    answer.body.trimStart().startsWith('<');
  return { host, servedBy, text: broken ? '' : answer.body };
}

// ---------------------------------------------------------------------------
// Parked and placeholder pages
// ---------------------------------------------------------------------------

const PARKED_PHRASES: readonly RegExp[] = [
  /\bdomain(?: name)?(?: [a-z0-9.-]+)? (?:is |may be |might be |could be )?for sale\b/,
  /\b(?:web ?)?site (?:is |may be |might be |could be )?for sale\b/,
  // "furryfunding.org is for sale". Anchored on the dot, so a long hyphenated token stays linear.
  /\.[a-z]{2,} (?:is |may be |might be |could be )for sale\b/,
  /\bbuy this domain\b/,
  /\bget this domain\b/,
  /\bthis (?:premium )?domain(?: name)? is (?:now )?available\b/,
  /\b(?:inquire|enquire|ask|make an offer) (?:about|on|for) this domain\b/,
  /\bthis domain (?:name )?(?:has )?expired\b/,
  /\bdomain (?:name )?has expired\b/,
  /\bthis (?:web ?)?site has expired\b/,
  /\bhosting (?:plan |account |package )?has expired\b/,
  /\bdomain parking\b/,
  /\bparked domain\b/,
  /\bthis domain is parked\b/,
  /\bparked (?:for )?free\b/,
  /\bdomain (?:isn'?t|is not) (?:yet )?connected\b/,
  /\baccount (?:has been |is |was )?suspended\b/,
  /\b(?:web)?site (?:has been |is )(?:temporarily )?suspended\b/,
  /\brelated searches\b/,
  /\bsponsored listings\b/,
  // What a web server or host shows before a site exists
  /\bapache2? (?:[a-z]+ )?default page\b/,
  /\bapache http server test page\b/,
  /\btest page for (?:the )?(?:apache|nginx)\b/,
  /\bwelcome to nginx\b/,
  /\biis windows server\b/,
  /\bdefault web ?(?:site|server)? ?page\b/,
  /\bweb server'?s default page\b/,
  /\bdomain default page\b/,
  /\bno website configured at this address\b/,
  /\bthere isn'?t a github pages site here\b/,
  /\bindex of \//,
  /\b(?:web ?)?site is no longer active\b/,
];

/** Honest on a big page ("new programs coming soon"), a placeholder on an almost empty one. */
const UNFINISHED_PHRASE =
  /\b(?:coming soon|under construction|launching soon|under (?:re)?development|under maintenance|maintenance mode|check back soon|stay tuned|future home of)\b/;
/** A page with fewer words than this is "little else". */
const THIN_PAGE_WORDS = 120;

/** Scripts and addresses parking services leave in a page that shows nothing without JavaScript. */
const PARKING_SIGNATURE =
  /sedoparking|parkingcrew|bodis\.com|parklogic|domainsponsor|dsnextgen|afternic|hugedomains|domainmarket|buydomains|undeveloped\.com|\/\/dan\.com|window\.location\.href\s*=\s*["']\/lander/i;

/** What a lapsed name resold for gambling or pills talks about. */
const TAKEOVER_TERMS: readonly string[] = [
  'slots? (?:online|gacor)',
  'judi (?:online|bola|slot)',
  'agen (?:judi|slot|togel|bola)',
  'situs (?:judi|slot|togel)',
  'togel',
  'online casinos?',
  'casinos? online',
  'online slots?',
  'online pokies',
  'sportsbooks?',
  'payday loans?',
  'cheap viagra',
  'buy viagra',
  'real money (?:casinos?|pokies|slots?)',
  'researching online gaming',
];
/** One of these in the title or description is enough. */
const HIJACKED_TITLE = new RegExp(`\\b(?:${TAKEOVER_TERMS.join('|')})\\b`);
/** Any one of them in running text can be innocent, so the body needs several different ones. */
const TAKEOVER_BODY_TERMS = TAKEOVER_TERMS.map((term) => new RegExp(`\\b(?:${term})\\b`));
const MIN_TAKEOVER_BODY_TERMS = 3;

/** Domain resale marketplaces a parked name forwards to. */
const RESALE_HOSTS = new Set([
  'hugedomains.com',
  'dan.com',
  'sedo.com',
  'afternic.com',
  'buydomains.com',
  'domainmarket.com',
  'undeveloped.com',
  'squadhelp.com',
  'brandbucket.com',
  'atom.com',
]);

/** The title of a classic lander: "furryfunding.org - furryfunding Resources and Information." */
function isResourcesLander(title: string | null, host: string): boolean {
  const label = siteLabelOf(host);
  if (!title || !label) return false;
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .includes(`${label.replace(/-/g, '')}resourcesandinformation`);
}

function placeholderReason(page: PageResponse): string | null {
  const host = hostOf(page.finalUrl) ?? '';
  const resale = [...RESALE_HOSTS].find((domain) => host === domain || host.endsWith(`.${domain}`));
  if (resale) return `forwards to ${resale}`;
  const signature = PARKING_SIGNATURE.exec(page.body);
  if (signature) return signature[0];
  const forwardedTo = refreshLeavesSite(page.body, page.finalUrl);
  if (forwardedTo) return `forwards to ${forwardedTo}`;
  const title = pageTitle(page.body);
  const hijacked = HIJACKED_TITLE.exec(
    `${title ?? ''} ${metaDescription(page.body) ?? ''}`.toLowerCase(),
  );
  if (hijacked) return hijacked[0];

  const flat = visibleText(page.body)
    .replace(/[\u2018\u2019]/g, "'")
    .toLowerCase();
  const gambling = TAKEOVER_BODY_TERMS.filter((term) => term.test(flat));
  if (gambling.length >= MIN_TAKEOVER_BODY_TERMS) return 'gambling text on the page';
  for (const phrase of PARKED_PHRASES) {
    const hit = phrase.exec(flat);
    if (hit) return hit[0];
  }
  if (flat.split(' ').length < THIN_PAGE_WORDS) {
    const unfinished = UNFINISHED_PHRASE.exec(flat);
    if (unfinished) return unfinished[0];
    if (/\bit works!?$/.test(flat)) return 'it works';
    if (isResourcesLander(title, host)) return 'resources and information';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Does the page name the organization?
// ---------------------------------------------------------------------------

/** A California legal form written out inside a name. */
const LEGAL_FORM_PHRASE =
  /\b(?:a )?(?:california )?(?:non ?profit )?public benefit corp(?:oration)?\b/gi;

/** Legal forms and small words: not part of what the organization is called. */
const FILLER: ReadonlySet<string> = new Set(
  [
    'inc incorporated incorp corp corporation co company llc ltd limited llp lp pc dba',
    'nonprofit non profit',
    'the of for and a an in at on to by with from or our all',
    'de del la las el los y en para mi',
    'ca calif california usa us',
  ].flatMap((line) => line.split(' ')),
);

/**
 * Kinds of organization, national networks and the people in them. A local club that files its
 * national body's site has these words and nothing else on that page, and 125 PTA units share one
 * legal name, so these count toward coverage but can never make a match, even all together.
 */
const GENERIC_WORDS = [
  'foundation fund trust charity charitable philanthropy association society club friends church',
  'council committee commission board center institute organization group alliance coalition',
  'network federation league union guild collective cooperative consortium partnership partner',
  'team chapter division district branch unit lodge post auxiliary conference congress assembly',
  'fellowship ministry mission missionary outreach temple chapel parish cathedral synagogue',
  'congregation academy school college university library museum hospital clinic scholarship',
  'project program initiative service agency department festival booster',
  'parent teacher student faculty alumni member officer volunteer',
  'rotary kiwanis lions elks moose soroptimist optimist altrusa zonta toastmasters pta ptsa pto',
  'ymca ywca scouts legion vfw amvets masonic masons eagles knights columbus shriners habitat',
  'goodwill naacp lulac aauw eaa little ayso pony baseball softball',
  'national international american america americas united state states world worldwide global',
  'ventura county',
].flatMap((line) => line.split(' '));

/**
 * Words too ordinary to identify anyone alone: causes, faiths and everyday English. A page full of
 * them says little, so a name made of them needs to appear whole, as in "Music and Art for Youth".
 */
const COMMON_WORDS = [
  // Causes and activities
  'education educational learning health healthcare medical wellness care caring healing housing',
  'shelter home house hunger food art arts artist music musical theater dance performing culture',
  'cultural history historical heritage science research technology environment environmental',
  'conservation wildlife animal rescue humane pet dog cat horse veteran military police fire',
  'firefighter sheriff safety legal law justice peace development economic business chamber',
  'commerce employment sport athletic athletics football soccer basketball lacrosse volleyball',
  'hockey swim cheer band choir orchestra symphony resource support recovery cancer activity',
  'training management advocacy news media',
  // People
  'children childrens child kid youth young boy girl woman women womens womans man men mens senior',
  'people person community neighbor citizen resident daughter family families',
  // Faith
  'christian christ jesus god lord holy spirit spiritual gospel bible biblical faith grace hope',
  'love light life living word baptist lutheran presbyterian methodist episcopal catholic',
  'evangelical orthodox pentecostal adventist nazarene foursquare calvary trinity jewish islamic',
  'muslim buddhist sikh hindu bahai chabad iglesia cristiana cristo dios ministerio templo casa',
  'centro st mary lady',
  // Everyday English
  'new good great greater first one two three four five free safe local regional central southern',
  'northern eastern western south north east west pacific coast coastal gold golden blue green red',
  'royal high low middle elementary day public private special help helping hand heart action',
  'future legacy memorial benefit save saving tri area city ranch garden road field charter',
  'sanctuary giving water virtual it is are be was not no more most less many much very just only',
  'own same so than too can will may must do does did have has had go going get make making take',
  'takes taking come coming give see know think want need needs use find work working call try',
  'keep let begin show play run move like live believe bring build stay reach serve serving',
  'time year way thing part place week point other some any each every this that these those',
  'there here where when why how what who which he she they we you your his her their them after',
  'before over under between through about against into out off down up again then once now',
  'always never still also well back even last long next big small old right left best better',
  'real true open full whole sure human nature',
  'as etc together forward moving view building dream cause funding data leadership assistance',
  'golf tournament read write loved end step create campus',
  'awareness physical therapy financial planning honor guard search gift bridge harmony',
  // The words on every website
  'contact event page site web website online blog photo gallery video calendar directory join',
  'shop store cart menu login link email phone address privacy terms rights reserved copyright',
  // Landscape words inside place names
  'valley park village hills beach',
].flatMap((line) => line.split(' '));

/**
 * Cities and neighbors. On the city's own website "Oxnard" is everywhere, so a place only identifies
 * a name that appears whole, as in "Rotary Club of Oxnard".
 */
const PLACE_WORDS = [
  'oxnard camarillo thousand oaks simi moorpark ojai santa paula fillmore port hueneme westlake',
  'newbury somis piru saticoy conejo channel islands buenaventura meiners casitas agoura',
  'calabasas malibu angeles san barbara fernando clara rosa pleasant',
].flatMap((line) => line.split(' '));

/** Spellings that mean the same word, on the name and on the page. */
const SAME_WORD: Readonly<Record<string, string>> = {
  saint: 'st',
  mount: 'mt',
  fort: 'ft',
  centre: 'center',
  ctr: 'center',
  fdn: 'foundation',
  fndn: 'foundation',
  assn: 'association',
  assoc: 'association',
  intl: 'international',
  natl: 'national',
  univ: 'university',
  svcs: 'service',
  svc: 'service',
  theatre: 'theater',
  counties: 'county',
  ministries: 'ministry',
  activities: 'activity',
};

/** One spelling per word: a trailing "s" goes, so "Clubs" and "Club" and "Arielle's" compare. */
function canonicalWord(word: string): string {
  const same = SAME_WORD[word] ?? word;
  return same.length > 3 && same.endsWith('s') && !same.endsWith('ss') ? same.slice(0, -1) : same;
}

const GENERIC: ReadonlySet<string> = new Set(GENERIC_WORDS.map(canonicalWord));
const COMMON: ReadonlySet<string> = new Set(COMMON_WORDS.map(canonicalWord));
const PLACE: ReadonlySet<string> = new Set(PLACE_WORDS.map(canonicalWord));
/**
 * Words that say an organization stands beside another one: a PTA and its school, a foundation and
 * its college. The school's page says everything in the name but this word, and its Donate button
 * gives to the school, so for a link this word has to be among what was matched.
 */
const DEPENDENT: ReadonlySet<string> = new Set(
  'pta ptsa pto booster friends auxiliary alumni foundation guild'.split(' ').map(canonicalWord),
);
const VENTURA = canonicalWord('ventura');
const MIN_ACRONYM_LENGTH = 3;
/** Extra words allowed inside a stretch: "Rotary Club of the City of Oxnard". */
const STRETCH_SLACK = 2;
/** A name needs this many words before its last one can be left off. */
const MIN_TOKENS_TO_SHORTEN = 4;
/** The top of a page, where a title and a heading are. */
const PAGE_HEAD_WORDS = 60;

function bareText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['\u2018\u2019`]/g, '');
}

function rawWords(text: string): string[] {
  return bareText(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Addresses come out of the page first. A parked page titled with its own domain, or a footer
 * showing it, must not count as naming anyone, and furryfunding.org would otherwise read as words.
 * So does the domain's own label written out in lower case, which is how a lander fills its title.
 * Tokens too long to be words go before anything else, because they are what makes a page slow.
 */
function withoutAddresses(text: string, ownLabel: string | null = null): string {
  return text
    .split(/\s+/)
    .filter((token) => {
      if (token.length > MAX_TOKEN_LENGTH) return false;
      const bare = trimPunctuation(token);
      if (bare === ownLabel) return false;
      if (bare.includes('@') || bare.includes('://') || /^www\./i.test(bare)) return false;
      return !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?$/i.test(bare);
    })
    .join(' ');
}

/** The label a site's own address gives it: furryfunding for www.furryfunding.org. */
function siteLabelOf(host: string): string | null {
  const bare = siteHost(host);
  const domain = registrableDomain(bare);
  if (!domain) return null;
  return (SHARED_DOMAINS.has(domain) ? bare : domain).split('.')[0];
}

interface NameParts {
  /** Every word of the name as written, for spans and for words the filer split in two. */
  words: string[];
  tokens: string[];
  strong: string[];
  places: string[];
  acronyms: string[];
  /** The tokens that say this organization stands beside another. */
  dependents: string[];
  /** A pair of the name's words written as one on some pages, and the tokens it stands for. */
  compounds: Map<string, string[]>;
}

function parseName(orgName: string): NameParts {
  const words = rawWords(orgName.replace(LEGAL_FORM_PHRASE, ' '));
  const significant = words.filter((word) => !FILLER.has(word));
  const tokens = [...new Set(significant.filter((word) => word.length > 1).map(canonicalWord))];
  const distinctive = (token: string) =>
    !GENERIC.has(token) && !COMMON.has(token) && !PLACE.has(token) && !/^\d+$/.test(token);
  const lettered = (list: readonly string[]) => list.filter((word) => /^[a-z]/.test(word));
  const initials = (list: readonly string[]) =>
    list
      .map((word) => word[0])
      .join('')
      .toUpperCase();
  const withSmallWords = words.filter(
    (word) => !FILLER.has(word) || ['of', 'for', 'and', 'the', 'in', 'at'].includes(word),
  );
  const compounds = new Map<string, string[]>();
  for (let i = 0; i + 1 < words.length; i += 1) {
    const parts = [canonicalWord(words[i]), canonicalWord(words[i + 1])];
    if (parts.some((part) => tokens.includes(part))) {
      compounds.set(canonicalWord(words[i] + words[i + 1]), parts);
    }
  }
  return {
    words,
    tokens,
    strong: tokens.filter(distinctive),
    places: tokens.filter((token) => PLACE.has(token) || token === VENTURA),
    acronyms: [
      ...new Set([initials(lettered(withSmallWords)), initials(lettered(significant))]),
    ].filter((acronym) => acronym.length >= MIN_ACRONYM_LENGTH),
    dependents: tokens.filter((token) => DEPENDENT.has(token)),
    compounds,
  };
}

interface WordRun {
  words: string[];
  /** Each word joined to the next, for a name that runs them together. */
  pairs: string[];
}

function wordRun(raw: readonly string[]): WordRun {
  return {
    words: raw.map(canonicalWord),
    pairs: raw.map((word, i) =>
      word.length >= 3 && (raw[i + 1]?.length ?? 0) >= 3 ? canonicalWord(word + raw[i + 1]) : '',
    ),
  };
}

/** One reading of a page: all of it, or only the top. */
interface PageView {
  /** Where a stretch of the name is looked for. */
  run: WordRun;
  /** The top of the page and its meta tags, where a site says what it is called. */
  head: WordRun;
  present: Set<string>;
  /** Everything on the page, for the distinctive word that backs up an acronym. */
  anywhere: Set<string>;
  capitals: Set<string>;
}

/** The content of each meta tag that a test on its opening part accepts, decoded. */
function metaContents(html: string, about: RegExp): string[] {
  const out: string[] = [];
  for (const [tag] of html.matchAll(/<meta\b[^<>]*>/gi)) {
    if (!about.test(tag)) continue;
    const content = /\scontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const text = content ? collapseToLine(decodeHtmlEntities(content[1] ?? content[2] ?? '')) : '';
    if (text) out.push(text);
  }
  return out;
}

const SELF_DESCRIPTION =
  /\s(?:name|property)\s*=\s*["']?(?:title|description|og:title|og:site_name|og:description)\b/i;

const CAPITALS = /\b[A-Z][A-Z0-9]{2,}\b/g;

function capitalsIn(text: string): Set<string> {
  return new Set(bareText(text).match(CAPITALS) ?? []);
}

function presentIn(run: WordRun): Set<string> {
  return new Set([...run.words, ...run.pairs]);
}

/**
 * Two readings of a page, with what a visitor cannot see taken out: all of it, and only its top.
 * The top is the title, the meta title and description and the first words on the page. The title
 * and meta tags are read even from a hidden element, because some frameworks stream them there,
 * and a browser takes the title of the page from wherever it is.
 */
function readPage(pageText: string, ownLabel: string | null): { all: PageView; top: PageView } {
  const markup = markupWithoutCode(pageText);
  const meta = withoutAddresses(metaContents(markup, SELF_DESCRIPTION).join(' '), ownLabel);
  const title = withoutAddresses(pageTitle(markup) ?? '', ownLabel);
  const shown = visibleText(dropHiddenElements(markup)).slice(0, MAX_TEXT_READ);
  const body = withoutAddresses(shown, ownLabel);
  const [titleRaw, bodyRaw, metaRaw] = [title, body, meta].map(rawWords);
  const opening = body.split(' ').slice(0, PAGE_HEAD_WORDS).join(' ');
  const run = wordRun([...titleRaw, ...bodyRaw, ...metaRaw]);
  const head = wordRun([...titleRaw, ...bodyRaw.slice(0, PAGE_HEAD_WORDS), ...metaRaw]);
  const anywhere = presentIn(run);
  return {
    all: {
      run,
      head,
      present: anywhere,
      anywhere,
      capitals: capitalsIn(`${title} ${body} ${meta}`),
    },
    top: {
      run: head,
      head,
      present: presentIn(head),
      anywhere,
      capitals: capitalsIn(`${title} ${opening} ${meta}`),
    },
  };
}

/**
 * The most tokens of the name found together inside one stretch of the page about as long as the
 * name, and whether a distinctive one was among them. Words scattered across a page are how a
 * stranger's site looks like a match: people write a name with its words side by side. A stretch
 * that lacks one of the required tokens does not count.
 */
function bestStretch(
  name: NameParts,
  run: WordRun,
  required: readonly string[] = [],
): { count: number; strong: boolean } {
  const maxSpan = name.words.length + STRETCH_SLACK;
  const wanted = new Set(name.tokens);
  const strong = new Set(name.strong);
  const lastSeen = new Map<string, number>();
  let best = { count: 0, strong: false };
  for (let i = 0; i < run.words.length; i += 1) {
    const word = run.words[i];
    const tokens = [...(name.compounds.get(word) ?? [word]), run.pairs[i]];
    const hits = tokens.filter((token) => wanted.has(token));
    if (hits.length === 0) continue;
    for (const token of hits) lastSeen.set(token, i);
    const inStretch = (token: string) => i - (lastSeen.get(token) ?? -Infinity) < maxSpan;
    if (!required.every(inStretch)) continue;
    let count = 0;
    let hasStrong = false;
    for (const [token, at] of lastSeen) {
      if (i - at >= maxSpan) continue;
      count += 1;
      hasStrong ||= strong.has(token);
    }
    if (count > best.count || (count === best.count && hasStrong && !best.strong)) {
      best = { count, strong: hasStrong };
    }
  }
  return best;
}

/** The tokens one after another, only small words between them: "Museum of Ventura County". */
function appearsInOrder(tokens: readonly string[], run: WordRun): boolean {
  const nextWord = (from: number): number => {
    let at = from;
    while (at < run.words.length && FILLER.has(run.words[at])) at += 1;
    return at;
  };
  for (let start = 0; start < run.words.length; start += 1) {
    let at = start;
    let matched = 0;
    while (matched < tokens.length && run.words[at] === tokens[matched]) {
      matched += 1;
      at = nextWord(at + 1);
    }
    if (matched === tokens.length) return true;
  }
  return false;
}

/**
 * True when the top of the page carries the name: all of it, or all but a last word such as
 * "Association" when at least three words remain. A stranger's site does not open with someone
 * else's name, so this holds even for a name made of generic words, such as "Museum of Ventura
 * County" on its own home page.
 */
function topOfPageCarriesName(
  name: NameParts,
  head: WordRun,
  required: readonly string[],
): boolean {
  if (appearsInOrder(name.tokens, head)) return true;
  const last = name.tokens.at(-1) ?? '';
  if (name.tokens.length < MIN_TOKENS_TO_SHORTEN || !GENERIC.has(last)) return false;
  if (required.includes(last)) return false;
  return appearsInOrder(name.tokens.slice(0, -1), head);
}

interface NameCheckOptions {
  shared?: boolean;
  /** The site's own domain label, which does not count as naming anyone when run together. */
  siteLabel?: string | null;
}

/** The label to ignore, when it really is two words of this name run together. */
function runTogetherLabel(name: NameParts, siteLabel: string | null | undefined): string | null {
  if (!siteLabel) return null;
  return name.compounds.has(canonicalWord(siteLabel.replace(/-/g, ''))) ? siteLabel : null;
}

function viewCarriesName(
  name: NameParts,
  view: PageView,
  shared: boolean | undefined,
  required: readonly string[],
): boolean {
  const fromCompound = new Set<string>();
  for (const [compound, parts] of name.compounds) {
    if (view.present.has(compound)) parts.forEach((part) => fromCompound.add(part));
  }
  const isOnPage = (token: string) => view.present.has(token) || fromCompound.has(token);
  if (name.places.length > 0 && !name.places.some(isOnPage)) return false;
  // A one-word name is the weakest evidence there is, so the word has to be where a name goes.
  if (name.tokens.length === 1 && bestStretch(name, view.head).count === 0) return false;

  const hasStrong = name.strong.some((token) => isOnPage(token) || view.anywhere.has(token));
  if (hasStrong && name.acronyms.some((acronym) => view.capitals.has(acronym))) return true;

  const stretch = bestStretch(name, view.run, required);
  const needed = name.tokens.length >= 2 ? Math.max(2, Math.ceil(name.tokens.length / 2)) : 1;
  if (stretch.strong && stretch.count >= needed) return true;
  if (name.tokens.length < 2) return false;
  if (!shared && topOfPageCarriesName(name, view.head, required)) return true;
  if (name.tokens.every((token) => GENERIC.has(token))) return false;
  // Ordinary words side by side prove little in running text ("it takes", "one at a time"), so a
  // name of nothing but those has to be at the top. One with a kind of organization in it reads
  // as a name wherever it appears.
  const where = name.tokens.some((token) => GENERIC.has(token)) ? view.run : view.head;
  return bestStretch(name, where).count === name.tokens.length;
}

/**
 * True when the page plainly names the organization. Words are compared whole, in any case.
 *
 * Any one of four kinds of evidence is enough: at least half of the name's words appear side by
 * side, at least two when it has two or more, and one of those is distinctive; or the page shows
 * the name's acronym in capitals beside a distinctive word; or the whole name appears together
 * and is not made only of generic words; or the top of the page carries the name, for a name that
 * no other organization in the Directory uses. A name that says where it is also has to find that
 * place on the page, which is what keeps "Alzheimer's Association of Ventura County" off alz.org.
 *
 * Both ways of being wrong were weighed, and a miss is the better one. "PTA California Congress
 * of Parents Teachers & Students" is the legal name of 125 units and every one of those words is
 * on capta.org, so it cannot match; the cost is an empty website field.
 */
export function pageNamesOrganization(
  orgName: string,
  pageText: string,
  options: NameCheckOptions = {},
): boolean {
  const name = parseName(orgName);
  if (name.tokens.length === 0) return false;
  const { all } = readPage(pageText, runTogetherLabel(name, options.siteLabel));
  return viewCarriesName(name, all, options.shared, []);
}

/**
 * True when a donate page names the organization anywhere a visitor can read it. A name with a
 * dependent word such as PTA or Foundation needs that word among what was matched.
 */
export function donatePageNamesOrganization(
  orgName: string,
  pageText: string,
  options: NameCheckOptions = {},
): boolean {
  const name = parseName(orgName);
  if (name.tokens.length === 0) return false;
  const { all } = readPage(pageText, runTogetherLabel(name, options.siteLabel));
  return viewCarriesName(name, all, options.shared, name.dependents);
}

/**
 * True when the top of the page speaks for the organization: the same evidence, read only from the
 * title, the meta title and description and the first words on the page. A page can mention an
 * organization anywhere without being its page, and that is not enough to take its Donate button.
 * A name with a dependent word such as PTA or Foundation needs that word among what was matched.
 */
export function pageTopNamesOrganization(
  orgName: string,
  pageText: string,
  options: NameCheckOptions = {},
): boolean {
  const name = parseName(orgName);
  if (name.tokens.length === 0) return false;
  const { top } = readPage(pageText, runTogetherLabel(name, options.siteLabel));
  return viewCarriesName(name, top, options.shared, name.dependents);
}

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

function rejected(reason: SiteRejection, detail?: string): SiteCheckResult {
  return detail === undefined
    ? { status: 'rejected', reason }
    : { status: 'rejected', reason, detail };
}

interface RequestBudget {
  fetchPage: PageFetcher;
  remaining: () => number;
}

/** Sends at most `limit` requests. The rest are answered with an error and never leave. */
function limitRequests(fetchPage: PageFetcher, limit: number): RequestBudget {
  let used = 0;
  return {
    fetchPage: (url) => {
      if (used >= limit) return Promise.resolve({ error: 'Request limit for this site reached' });
      used += 1;
      return fetchPage(url);
    },
    remaining: () => limit - used,
  };
}

function httpsThenHttp(address: string): URL[] {
  const https = new URL(address);
  https.protocol = 'https:';
  const http = new URL(address);
  http.protocol = 'http:';
  return [https, http];
}

/**
 * The final URL as a website: no tracking, no fragment, no slash on a bare path. The rest of the
 * query stays, because on some sites it is what says which page this is, unless that would make
 * an address the edit forms refuse.
 */
function websiteOf(landed: URL): string {
  const url = new URL(landed);
  url.search = withoutTracking(landed.search);
  url.hash = '';
  const website = withoutBareSlash(url);
  if (website.length <= MAX_STORED_URL) return website;
  url.search = '';
  return withoutBareSlash(url);
}

function metaDescription(html: string): string | null {
  const [text] = [
    ...metaContents(html, /\sname\s*=\s*["']?description\b/i),
    ...metaContents(html, /\sproperty\s*=\s*["']?og:description\b/i),
  ];
  return text ?? null;
}

export interface SiteCheckInput {
  name: string;
  website: string;
  /** True when other Directory rows carry this name, so it cannot identify one of them. */
  nameIsShared?: boolean;
  /** The name on the filing, when it differs: a club the Directory lists under its national body. */
  filerName?: string | null;
  filerNameIsShared?: boolean;
}

type NameTest = (name: string, page: string, options: NameCheckOptions) => boolean;

/** The test on the Directory's name, then on the name the organization filed under. */
function inputPasses(
  test: NameTest,
  input: SiteCheckInput,
  body: string,
  siteLabel: string | null,
): boolean {
  if (test(input.name, body, { shared: input.nameIsShared, siteLabel })) return true;
  if (!input.filerName) return false;
  return test(input.filerName, body, { shared: input.filerNameIsShared, siteLabel });
}

async function firstVerifiedDonateLink(
  input: SiteCheckInput,
  page: PageResponse,
  landed: URL,
  section: ReturnType<typeof siteSection>,
  robots: RobotsFile,
  budget: RequestBudget,
): Promise<DonateCandidate | null> {
  const candidates = findDonateCandidates(page.body, page.finalUrl, section);
  const siteLabel = siteLabelOf(landed.hostname);
  const topOfSiteSpeaks = inputPasses(pageTopNamesOrganization, input, page.body, siteLabel);
  // The organization has to speak for the link, at the top of its site or on the donate page.
  const accept = (answer: PageResponse, at: URL): boolean => {
    if (siteHost(at.hostname) === robots.host && !robotsAllows(robots.text, pathOf(at))) {
      return false;
    }
    return (
      topOfSiteSpeaks || inputPasses(donatePageNamesOrganization, input, answer.body, siteLabel)
    );
  };
  for (const candidate of candidates.slice(0, MAX_DONATE_CANDIDATES)) {
    if (budget.remaining() === 0) return null;
    const link = new URL(candidate.url);
    if (siteHost(link.hostname) === robots.host && !robotsAllows(robots.text, pathOf(link))) {
      continue;
    }
    if (await verifyDonateLink(candidate, { fetchPage: budget.fetchPage, section, accept })) {
      return candidate;
    }
  }
  return null;
}

async function judgePage(
  input: SiteCheckInput,
  filed: URL,
  page: PageResponse,
  robots: RobotsFile,
  budget: RequestBudget,
): Promise<SiteCheckResult> {
  if (page.status < 200 || page.status >= 300) return rejected('http_error', `HTTP ${page.status}`);
  if (!isHtmlResponse(page)) return rejected('not_html', page.contentType ?? 'no content type');

  let landed: URL;
  try {
    landed = new URL(page.finalUrl);
  } catch {
    return rejected('invalid_url', page.finalUrl);
  }
  // A redirect can land on another site, whose rules are not the ones read first. When robots.txt
  // forwarded to the same place, the file already read is that site's, and a request is saved.
  let rules = robots;
  const landedHost = siteHost(landed.hostname);
  if (landedHost !== robots.host) {
    if (landedHost === robots.servedBy) {
      rules = { ...robots, host: landedHost };
    } else {
      const other = await readRobots(landed, budget.fetchPage);
      if ('serverError' in other) return rejected('http_error', `HTTP ${other.serverError}`);
      if (!('error' in other)) rules = other;
    }
  }
  if (landedHost === rules.host && !robotsAllows(rules.text, pathOf(landed))) {
    return rejected('robots', page.finalUrl);
  }

  const placeholder = placeholderReason(page);
  if (placeholder) return rejected('parked', placeholder);
  if (!inputPasses(pageNamesOrganization, input, page.body, siteLabelOf(landed.hostname))) {
    return rejected('name_missing');
  }

  const section = siteSection(landed, filed);
  const donate = await firstVerifiedDonateLink(input, page, landed, section, rules, budget);
  return {
    status: 'ok',
    website: websiteOf(landed),
    donateUrl: donate?.url ?? null,
    donateVia: donate?.via ?? null,
    title: pageTitle(page.body),
    description: metaDescription(page.body),
  };
}

export async function checkSite(
  input: SiteCheckInput,
  deps: { fetchPage: PageFetcher },
): Promise<SiteCheckResult> {
  const address = normalizeWebsiteField(input.website);
  if (!address) return rejected('invalid_url', input.website);

  const budget = limitRequests(deps.fetchPage, MAX_REQUESTS_PER_SITE);
  let failure = 'Could not connect to the host';
  for (const target of httpsThenHttp(address)) {
    // A host that does not answer for robots.txt will not answer for the page either, so this
    // scheme is over and the request is saved for the other one.
    const robots = await readRobots(target, budget.fetchPage);
    if ('error' in robots) {
      failure = robots.error;
      continue;
    }
    if ('serverError' in robots) return rejected('http_error', `HTTP ${robots.serverError}`);
    if (!robotsAllows(robots.text, pathOf(target))) return rejected('robots', pathOf(target));
    const page = await budget.fetchPage(target.toString());
    if ('error' in page) {
      failure = page.error;
      continue;
    }
    return judgePage(input, target, page, robots, budget);
  }
  return rejected('unreachable', failure);
}
