// Conditional feed fetching for the hourly cron (SPEC 9): ETag and Last-Modified, a 10 second
// timeout, a 2 MB cap, and a refusal to touch private or local hosts so a member cannot point the
// importer at something inside the network (server-side request forgery). The host rule runs on
// the address as written, on what its name resolves to, on every redirect hop, and again at the
// moment the socket connects: the default transport (pinnedTransport) resolves the name itself,
// refuses the connection when any address is private, and connects only to the addresses it
// checked. A name that answers a public address to the first lookup and a private one to the
// next (DNS rebinding) is therefore refused, because nothing resolves it a second time behind
// the check.
//
// 'server-only' keeps this module, and the resolver it imports, out of the browser bundle.

import 'server-only';

import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

export const FETCH_TIMEOUT_MS = 10_000;
export const FETCH_MAX_BYTES = 2 * 1024 * 1024;
export const FETCH_USER_AGENT = 'vcnonprofits.com RSS importer (+https://vcnonprofits.com)';
const ACCEPT =
  'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8';
const MAX_REDIRECTS = 5;
const PRIVATE_HOST_MESSAGE = 'The feed address points to a private or local host';

/** Every address a hostname resolves to. Injected in tests; the default asks the system resolver. */
export type HostLookup = (hostname: string) => Promise<string[]>;

/** The request fetchFeed makes on each hop: a GET with these headers that follows no redirect. */
export type FeedRequestInit = {
  headers: Record<string, string>;
  redirect: 'manual';
  signal: AbortSignal;
};

/** How fetchFeed sends a request. pinnedTransport is the default; tests may inject a fetch. */
export type FeedTransport = (url: string, init: FeedRequestInit) => Promise<Response>;

export type FetchFeedOptions = {
  etag?: string | null;
  lastModified?: string | null;
  /**
   * Injected for tests: a fetch that replaces the default transport. It does its own name
   * resolution, so only the checks before each hop apply to it, never the check at connect time.
   */
  fetch?: typeof globalThis.fetch;
  /** Injected for tests. Defaults to the system resolver. */
  lookup?: HostLookup;
  timeoutMs?: number;
  maxBytes?: number;
};

export type FetchFeedResult =
  | { status: 'not-modified' }
  | { status: 'ok'; body: string; etag: string | null; lastModified: string | null }
  | { status: 'error'; message: string };

class FeedTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`The feed is larger than ${Math.round(maxBytes / (1024 * 1024))} MB`);
    this.name = 'FeedTooLargeError';
  }
}

/** Raised from the connect-time lookup when a name resolves to a private or local address. */
class PrivateAddressError extends Error {
  readonly code = 'EPRIVATEADDRESS';

  constructor() {
    super(PRIVATE_HOST_MESSAGE);
    this.name = 'PrivateAddressError';
  }
}

/**
 * Private, local and special-purpose IPv4 space: this network (0/8), RFC 1918, loopback, CGNAT
 * (100.64/10), link-local (169.254/16), IETF protocol assignments (192.0.0/24), benchmarking
 * (198.18/15), multicast (224/4) and reserved space through 255.255.255.255 (240/4).
 */
function privateIpv4(octets: number[]): boolean {
  const [a, b, c] = octets;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function ipv4Octets(host: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  return octets.every((n) => n <= 255) ? octets : null;
}

/** The eight 16-bit groups of an IPv6 address, an embedded dotted IPv4 tail included, or null. */
function ipv6Groups(input: string): number[] | null {
  let text = input.split('%')[0];
  const lastColon = text.lastIndexOf(':');
  if (lastColon < 0) return null;
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    const octets = ipv4Octets(tail);
    if (!octets) return null;
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    text = `${text.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parts = (part: string) => (part === '' ? [] : part.split(':'));
  const head = parts(halves[0]);
  let groups = head;
  if (halves.length === 2) {
    const rest = parts(halves[1]);
    if (head.length + rest.length > 7) return null;
    groups = [...head, ...new Array<string>(8 - head.length - rest.length).fill('0'), ...rest];
  }
  if (groups.length !== 8) return null;
  const out: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    out.push(parseInt(group, 16));
  }
  return out;
}

/** The IPv4 address carried in two IPv6 groups, as octets. */
function embeddedIpv4(high: number, low: number): number[] {
  return [high >> 8, high & 0xff, low >> 8, low & 0xff];
}

/**
 * Private, local and special-purpose IPv6 space: unspecified and loopback, unique local (fc00::/7),
 * link-local (fe80::/10), the old site-local (fec0::/10) and multicast (ff00::/8). An address that
 * carries an IPv4 address (mapped ::ffff:a.b.c.d, translated ::ffff:0:a.b.c.d, the old compatible
 * ::a.b.c.d, NAT64 64:ff9b::/96 and 6to4 2002::/16) is judged by the IPv4 address inside it, and
 * local-use NAT64 (64:ff9b:1::/48) is refused. Anything that does not parse is refused.
 */
function privateIpv6(host: string): boolean {
  const groups = ipv6Groups(host);
  if (!groups) return true;
  const zeros = (from: number, to: number) => groups.slice(from, to).every((group) => group === 0);
  const [first] = groups;
  if (zeros(0, 7) && (groups[7] === 0 || groups[7] === 1)) return true;
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0) return true;
  if ((first & 0xff00) === 0xff00) return true;
  if (zeros(0, 5) && (groups[5] === 0xffff || groups[5] === 0)) {
    return privateIpv4(embeddedIpv4(groups[6], groups[7]));
  }
  if (zeros(0, 4) && groups[4] === 0xffff && groups[5] === 0) {
    return privateIpv4(embeddedIpv4(groups[6], groups[7]));
  }
  if (first === 0x64 && groups[1] === 0xff9b) {
    if (zeros(2, 6)) return privateIpv4(embeddedIpv4(groups[6], groups[7]));
    if (groups[2] === 1) return true;
  }
  if (first === 0x2002) return privateIpv4(embeddedIpv4(groups[1], groups[2]));
  return false;
}

/** The hostname without IPv6 brackets or a trailing dot, in lower case. */
function bareHost(hostname: string): string {
  let host = hostname.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  return host.replace(/\.$/, '');
}

/**
 * True for localhost, .local, .internal and .home.arpa names and for private, local and
 * special-purpose addresses in IPv4 or IPv6 (privateIpv4, privateIpv6).
 */
export function isPrivateHost(hostname: string): boolean {
  const host = bareHost(hostname);
  if (host === '' || host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa')) {
    return true;
  }
  const octets = ipv4Octets(host);
  if (octets) return privateIpv4(octets);
  if (host.includes(':')) return privateIpv6(host);
  return false;
}

/** Validate a feed address before any request is made. */
export function checkFeedUrl(url: string): { ok: true; url: URL } | { ok: false; message: string } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, message: 'The feed address is not a valid URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, message: 'The feed address must start with http:// or https://' };
  }
  if (isPrivateHost(parsed.hostname)) {
    return { ok: false, message: PRIVATE_HOST_MESSAGE };
  }
  return { ok: true, url: parsed };
}

async function systemLookup(hostname: string): Promise<string[]> {
  const records = await dnsLookup(hostname, { all: true });
  return records.map((record) => record.address);
}

/**
 * The private-host rule applied to what a name resolves to before a hop is requested, so a public
 * name that points at a private address (127.0.0.1.nip.io, or a record changed after the feed was
 * saved) is refused with a clear message and nothing is sent. The default transport applies the
 * same rule again to the addresses it connects to (checkedLookup), which is what stops a record
 * that changes between this lookup and the connection. A literal address was already checked by
 * checkFeedUrl and is not resolved.
 */
async function checkResolvedHost(url: URL, resolve: HostLookup): Promise<string | null> {
  const host = bareHost(url.hostname);
  if (ipv4Octets(host) || host.includes(':')) return null;
  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch {
    return `Could not resolve ${host}`;
  }
  if (addresses.length === 0) return `Could not resolve ${host}`;
  return addresses.some((address) => isPrivateHost(address)) ? PRIVATE_HOST_MESSAGE : null;
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | { address: string; family: number }[],
  family?: number,
) => void;

function lookupFamily(family: unknown): 0 | 4 | 6 {
  if (family === 4 || family === 'IPv4') return 4;
  if (family === 6 || family === 'IPv6') return 6;
  return 0;
}

function notFound(hostname: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`Could not resolve ${hostname}`), { code: 'ENOTFOUND' });
}

/**
 * The lookup the socket connects through: it resolves the name with `resolve`, refuses the
 * connection when any address is private or local, and hands the socket only the addresses it
 * checked, so the address that passed the check is the address that is connected to. Node calls
 * it with all: true (happy eyeballs) or without; both shapes are answered.
 */
export function checkedLookup(
  resolve: HostLookup,
  refuse: (address: string) => boolean = isPrivateHost,
): LookupFunction {
  const lookup = (
    hostname: string,
    options: { family?: unknown; all?: boolean },
    callback: LookupCallback,
  ): void => {
    resolve(hostname)
      .then(
        (addresses) => {
          if (addresses.some((address) => refuse(address))) {
            callback(new PrivateAddressError(), '', 4);
            return;
          }
          const family = lookupFamily(options.family);
          const entries = addresses
            .map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
            .filter((entry) => family === 0 || entry.family === family);
          if (entries.length === 0) {
            callback(notFound(hostname), '', 4);
            return;
          }
          if (options.all) callback(null, entries);
          else callback(null, entries[0].address, entries[0].family);
        },
        (error: unknown) => {
          callback(error instanceof Error ? error : notFound(hostname), '', 4);
        },
      )
      // The socket owns the outcome once the callback has run; nothing is left to report here.
      .catch(() => undefined);
  };
  return lookup as unknown as LookupFunction;
}

/** A web Response over a Node response, with gzip, deflate and br bodies decoded. */
function toResponse(incoming: IncomingMessage): Response {
  const status = incoming.statusCode ?? 502;
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      try {
        headers.append(name, item);
      } catch {
        // A header value the Fetch API cannot carry is dropped; the feed does not need it.
      }
    }
  }
  const nullBody = status === 204 || status === 205 || status === 304;
  if (nullBody) {
    incoming.resume();
    return new Response(null, { status, statusText: incoming.statusMessage ?? '', headers });
  }
  const encoding = (headers.get('content-encoding') ?? '').trim().toLowerCase();
  const decoder =
    encoding === 'gzip' || encoding === 'x-gzip'
      ? createGunzip()
      : encoding === 'deflate'
        ? createInflate()
        : encoding === 'br'
          ? createBrotliDecompress()
          : null;
  let body: Readable = incoming;
  if (decoder) {
    incoming.on('error', (error) => decoder.destroy(error));
    body = incoming.pipe(decoder);
    headers.delete('content-encoding');
    headers.delete('content-length');
  }
  const web = Readable.toWeb(body) as NodeReadableStream<Uint8Array>;
  return new Response(web as unknown as ReadableStream<Uint8Array>, {
    status: status >= 200 && status <= 599 ? status : 502,
    statusText: incoming.statusMessage ?? '',
    headers,
  });
}

/**
 * The default transport: one GET over node:http or node:https whose socket connects through
 * checkedLookup, with no connection reuse, no redirect following and the caller's abort signal.
 * TLS still verifies the certificate against the hostname, and SNI carries it.
 */
export function pinnedTransport(
  resolve: HostLookup,
  refuse: (address: string) => boolean = isPrivateHost,
): FeedTransport {
  const lookup = checkedLookup(resolve, refuse);
  return (url, init) =>
    new Promise<Response>((resolveResponse, reject) => {
      const target = new URL(url);
      const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
      const request = send(
        target,
        {
          method: 'GET',
          headers: { 'accept-encoding': 'gzip, deflate, br', ...init.headers },
          lookup,
          agent: false,
          signal: init.signal,
        },
        (incoming) => {
          try {
            resolveResponse(toResponse(incoming));
          } catch (error) {
            incoming.destroy();
            reject(error);
          }
        },
      );
      request.on('error', reject);
      request.end();
    });
}

function charsetOf(contentType: string | null): string | null {
  const match = /charset\s*=\s*"?([^";\s]+)/i.exec(contentType ?? '');
  return match ? match[1].toLowerCase() : null;
}

function declaredEncoding(prefix: string): string | null {
  const match = /^\s*<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i.exec(prefix);
  return match ? match[1].toLowerCase() : null;
}

function decodeBytes(bytes: Uint8Array, headerCharset: string | null): string {
  const utf8 = new TextDecoder('utf-8').decode(bytes);
  const label = headerCharset ?? declaredEncoding(utf8.slice(0, 200));
  if (!label || label === 'utf-8' || label === 'utf8') return utf8;
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return utf8;
  }
}

async function readBody(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new FeedTooLargeError(maxBytes);
  const charset = charsetOf(response.headers.get('content-type'));

  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) throw new FeedTooLargeError(maxBytes);
    return decodeBytes(bytes, charset);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new FeedTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return decodeBytes(bytes, charset);
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/**
 * A network failure in plain words. The raw error text names addresses and ports, which a member
 * testing a feed has no use for, so only the kind of failure is reported.
 */
function networkErrorMessage(error: unknown): string {
  if (error instanceof PrivateAddressError) return PRIVATE_HOST_MESSAGE;
  const own = (error as { code?: unknown } | null)?.code;
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  const code = typeof own === 'string' ? own : typeof cause === 'string' ? cause : '';
  if (code === 'EPRIVATEADDRESS') return PRIVATE_HOST_MESSAGE;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Could not resolve the feed host';
  if (code.startsWith('Z_') || code === 'ERR_ZLIB_INITIALIZATION_FAILED') {
    return 'The feed could not be decompressed';
  }
  if (code.startsWith('ERR_TLS') || code.includes('CERT') || code.startsWith('ERR_SSL')) {
    return 'The feed host sent a security certificate that could not be verified';
  }
  return 'Could not connect to the feed host';
}

/**
 * Fetch a feed with conditional headers. Redirects are followed by hand, at most five hops, and
 * every hop is checked against the private-host rule, as written and as resolved, and the default
 * transport checks the addresses again as it connects. Never throws.
 */
export async function fetchFeed(
  url: string,
  options: FetchFeedOptions = {},
): Promise<FetchFeedResult> {
  const checked = checkFeedUrl(url);
  if (!checked.ok) return { status: 'error', message: checked.message };

  const resolve = options.lookup ?? systemLookup;
  const send: FeedTransport = options.fetch ?? pinnedTransport(resolve);
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? FETCH_MAX_BYTES;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers: Record<string, string> = { 'user-agent': FETCH_USER_AGENT, accept: ACCEPT };
  if (options.etag) headers['if-none-match'] = options.etag;
  if (options.lastModified) headers['if-modified-since'] = options.lastModified;

  try {
    let current = checked.url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const hostProblem = await checkResolvedHost(current, resolve);
      if (hostProblem) return { status: 'error', message: hostProblem };

      const response = await send(current.toString(), {
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (isRedirect(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => undefined);
        if (!location) return { status: 'error', message: 'Redirect without a location' };
        let next: string;
        try {
          next = new URL(location, current).toString();
        } catch {
          return { status: 'error', message: 'Redirect to an invalid address' };
        }
        const nextChecked = checkFeedUrl(next);
        if (!nextChecked.ok) return { status: 'error', message: nextChecked.message };
        current = nextChecked.url;
        continue;
      }

      if (response.status === 304) return { status: 'not-modified' };
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return { status: 'error', message: `HTTP ${response.status}` };
      }

      const body = await readBody(response, maxBytes);
      return {
        status: 'ok',
        body,
        etag: response.headers.get('etag'),
        lastModified: response.headers.get('last-modified'),
      };
    }
    return { status: 'error', message: 'Too many redirects' };
  } catch (error) {
    if (error instanceof FeedTooLargeError) return { status: 'error', message: error.message };
    if (controller.signal.aborted) {
      const after =
        timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)} seconds` : `${timeoutMs} ms`;
      return { status: 'error', message: `Timed out after ${after}` };
    }
    return { status: 'error', message: networkErrorMessage(error) };
  } finally {
    clearTimeout(timer);
  }
}
