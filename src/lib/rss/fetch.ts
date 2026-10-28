// Conditional feed fetching for the hourly cron (SPEC 9): ETag and Last-Modified, a 10 second
// timeout, a 2 MB cap, and a refusal to touch private or local hosts so a member cannot point the
// importer at something inside the network (server-side request forgery). The host rule runs on
// the address as written and on what its name resolves to, on every redirect hop.
//
// 'server-only' keeps this module, and the resolver it imports, out of the browser bundle.

import 'server-only';

import { lookup as dnsLookup } from 'node:dns/promises';

export const FETCH_TIMEOUT_MS = 10_000;
export const FETCH_MAX_BYTES = 2 * 1024 * 1024;
export const FETCH_USER_AGENT = 'vcnonprofits.com RSS importer (+https://vcnonprofits.com)';
const ACCEPT =
  'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8';
const MAX_REDIRECTS = 5;
const PRIVATE_HOST_MESSAGE = 'The feed address points to a private or local host';

/** Every address a hostname resolves to. Injected in tests; the default asks the system resolver. */
export type HostLookup = (hostname: string) => Promise<string[]>;

export type FetchFeedOptions = {
  etag?: string | null;
  lastModified?: string | null;
  /** Injected for tests. Defaults to the global fetch. */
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

function privateIpv4(octets: number[]): boolean {
  const [a, b] = octets;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function ipv4Octets(host: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  return octets.every((n) => n <= 255) ? octets : null;
}

function privateIpv6(host: string): boolean {
  if (host === '::1' || host === '::') return true;
  if (/^f[cd]/.test(host)) return true;
  if (/^fe[89ab]/.test(host)) return true;
  const mapped = /^::ffff:(.+)$/.exec(host);
  if (mapped) {
    const inner = mapped[1];
    const dotted = ipv4Octets(inner);
    if (dotted) return privateIpv4(dotted);
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(inner);
    if (hex) {
      const high = parseInt(hex[1], 16);
      const low = parseInt(hex[2], 16);
      return privateIpv4([high >> 8, high & 0xff, low >> 8, low & 0xff]);
    }
  }
  return false;
}

/** The hostname without IPv6 brackets or a trailing dot, in lower case. */
function bareHost(hostname: string): string {
  let host = hostname.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  return host.replace(/\.$/, '');
}

/** True for localhost, .local, loopback, link-local and the RFC 1918 ranges, in IPv4 or IPv6. */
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
 * The private-host rule applied to what a name resolves to, so a public name that points at a
 * private address (127.0.0.1.nip.io, or a record changed after the feed was saved) is refused as
 * well. A literal address was already checked by checkFeedUrl and is not resolved.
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
 * Fetch a feed with conditional headers. Redirects are followed by hand, at most five hops, and
 * every hop is checked against the private-host rule, as written and as resolved. Never throws.
 */
export async function fetchFeed(
  url: string,
  options: FetchFeedOptions = {},
): Promise<FetchFeedResult> {
  const checked = checkFeedUrl(url);
  if (!checked.ok) return { status: 'error', message: checked.message };

  const doFetch = options.fetch ?? globalThis.fetch;
  const resolve = options.lookup ?? systemLookup;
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

      const response = await doFetch(current.toString(), {
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (isRedirect(response.status)) {
        const location = response.headers.get('location');
        if (!location) return { status: 'error', message: 'Redirect without a location' };
        let next: string;
        try {
          next = new URL(location, current).toString();
        } catch {
          return { status: 'error', message: 'Redirect to an invalid address' };
        }
        const nextChecked = checkFeedUrl(next);
        if (!nextChecked.ok) return { status: 'error', message: nextChecked.message };
        await response.body?.cancel().catch(() => undefined);
        current = nextChecked.url;
        continue;
      }

      if (response.status === 304) return { status: 'not-modified' };
      if (!response.ok) return { status: 'error', message: `HTTP ${response.status}` };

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
    const message = error instanceof Error ? error.message : 'Fetch failed';
    return { status: 'error', message };
  } finally {
    clearTimeout(timer);
  }
}
