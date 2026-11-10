// Fetch one page of a website named on a tax filing. Whoever prepared the return typed that
// address, so it gets the same treatment as a feed address a member saves: every redirect hop is
// checked against the private-host rule, and the default transport checks the addresses again at
// the moment the socket connects. A page that is too big or that stops halfway is still a page,
// so what arrived is kept. This never throws: the batch reads a failure as data.

import { lookup as dnsLookup } from 'node:dns/promises';
import {
  checkFeedUrl,
  pinnedTransport,
  type FeedTransport,
  type HostLookup,
} from '@/lib/rss/fetch';

export interface PageResponse {
  status: number;
  finalUrl: string;
  contentType: string | null;
  body: string;
}

export type PageFetcher = (url: string) => Promise<PageResponse | { error: string }>;

export const SITE_CHECK_USER_AGENT = 'Mozilla/5.0 (compatible; nonprofit-directory-link-check/1.0)';

const ACCEPT = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5';
const TIMEOUT_MS = 12_000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;
/** How far into a page a browser looks for a meta charset declaration. */
const CHARSET_SNIFF_BYTES = 2048;

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

async function systemLookup(hostname: string): Promise<string[]> {
  const records = await dnsLookup(hostname, { all: true });
  return records.map((record) => record.address);
}

function joinChunks(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    if (offset >= length) break;
    bytes.set(chunk.subarray(0, length - offset), offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Up to maxBytes of the body. Only a body that failed before sending a byte is a failure. */
async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } catch (error) {
    if (total === 0) throw error;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return joinChunks(chunks, Math.min(total, maxBytes));
}

/**
 * Windows-1252 for the bytes 0x80 to 0x9f. Node 22 decodes that encoding as Latin-1, which leaves
 * these as control characters, and they include the curly apostrophe.
 */
const WINDOWS_1252_HIGH =
  '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f' +
  '\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';

/**
 * Old small-organization sites are often Windows-1252, and a curly apostrophe decoded as UTF-8
 * turns "Arielle's" into two words, so the charset is honored: the header first, then a meta tag.
 */
function decodeBody(bytes: Uint8Array, contentType: string | null): string {
  const header = /charset\s*=\s*["']?([^"';\s]+)/i.exec(contentType ?? '')?.[1];
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, CHARSET_SNIFF_BYTES));
  const label = header ?? /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_-]+)/i.exec(head)?.[1];
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(label ?? 'utf-8');
  } catch {
    decoder = new TextDecoder('utf-8');
  }
  const text = decoder.decode(bytes);
  if (decoder.encoding !== 'windows-1252') return text;
  return text.replace(/[\u0080-\u009f]/g, (char) => WINDOWS_1252_HIGH[char.charCodeAt(0) - 0x80]);
}

/** The kind of failure in plain words. The raw error text names addresses and ports. */
function failureMessage(error: unknown): string {
  const own = (error as { code?: unknown } | null)?.code;
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  const code = typeof own === 'string' ? own : typeof cause === 'string' ? cause : '';
  if (code === 'EPRIVATEADDRESS') return 'The address points to a private or local host';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Could not resolve the host';
  if (code.startsWith('Z_')) return 'The response could not be decompressed';
  if (code.startsWith('ERR_TLS') || code.includes('CERT') || code.startsWith('ERR_SSL')) {
    return 'The security certificate could not be verified';
  }
  return 'Could not connect to the host';
}

/** One logical page fetch: every redirect hop, the body and the timeout, under one budget. */
async function fetchOnce(
  url: string,
  send: FeedTransport,
  userAgent: string,
  timeoutMs: number,
  maxBytes: number,
): Promise<PageResponse | { error: string }> {
  const checked = checkFeedUrl(url);
  if (!checked.ok) return { error: checked.message };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = { 'user-agent': userAgent, accept: ACCEPT };

  try {
    let current = checked.url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await send(current.toString(), {
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (isRedirect(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => undefined);
        if (!location) return { error: 'Redirect without a location' };
        let next: string;
        try {
          next = new URL(location, current).toString();
        } catch {
          return { error: 'Redirect to an invalid address' };
        }
        const nextChecked = checkFeedUrl(next);
        if (!nextChecked.ok) return { error: nextChecked.message };
        current = nextChecked.url;
        continue;
      }

      const contentType = response.headers.get('content-type');
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return { status: response.status, finalUrl: current.toString(), contentType, body: '' };
      }
      const bytes = await readCapped(response, maxBytes);
      return {
        status: response.status,
        finalUrl: current.toString(),
        contentType,
        body: decodeBody(bytes, contentType),
      };
    }
    return { error: 'Too many redirects' };
  } catch (error) {
    if (controller.signal.aborted) return { error: `Timed out after ${timeoutMs} ms` };
    return { error: failureMessage(error) };
  } finally {
    clearTimeout(timer);
    // Tears down a socket left open by a body read that stopped at the cap.
    controller.abort();
  }
}

export function createPageFetcher(
  options: {
    userAgent?: string;
    timeoutMs?: number;
    maxBytes?: number;
    lookup?: HostLookup;
    transport?: FeedTransport;
  } = {},
): PageFetcher {
  const send = options.transport ?? pinnedTransport(options.lookup ?? systemLookup);
  const userAgent = options.userAgent ?? SITE_CHECK_USER_AGENT;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_BYTES;
  return async (url) => {
    try {
      return await fetchOnce(url, send, userAgent, timeoutMs, maxBytes);
    } catch (error) {
      return { error: failureMessage(error) };
    }
  };
}
