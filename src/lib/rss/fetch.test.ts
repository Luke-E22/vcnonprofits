import { describe, expect, it, vi } from 'vitest';
import {
  checkFeedUrl,
  fetchFeed,
  FETCH_USER_AGENT,
  isPrivateHost,
  type FetchFeedOptions,
  type HostLookup,
} from './fetch';

vi.mock('server-only', () => ({}));

type FetchFn = typeof globalThis.fetch;

function fakeFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const spy = vi.fn((input: string | URL | Request, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init ?? {})),
  );
  return spy as unknown as FetchFn & { mock: { calls: [string, RequestInit][] } };
}

/** A resolver that answers every name with a public address (TEST-NET-3, never routed). */
const publicLookup: HostLookup = async () => ['203.0.113.10'];

/** fetchFeed with the public resolver, so no test touches the system resolver. */
function fetchPublic(url: string, options: FetchFeedOptions = {}) {
  return fetchFeed(url, { lookup: publicLookup, ...options });
}

describe('isPrivateHost', () => {
  it.each([
    'localhost',
    'LOCALHOST',
    'app.localhost',
    'printer.local',
    'db.internal',
    'nas.home.arpa',
    '10.0.0.1',
    '192.168.1.1',
    '172.16.0.1',
    '172.31.255.255',
    '169.254.1.1',
    '127.0.0.1',
    '127.9.9.9',
    '0.0.0.0',
    '100.64.0.1',
    '::1',
    '[::1]',
    '::',
    'fe80::1',
    'fd00::1',
    'fc00::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:c0a8:101',
  ])('refuses %s', (host) => {
    expect(isPrivateHost(host)).toBe(true);
  });

  it.each([
    'example.org',
    'feeds.vcnonprofits.com',
    '8.8.8.8',
    '172.32.0.1',
    '172.15.0.1',
    '2606:4700::1111',
    '::ffff:808:808',
  ])('allows %s', (host) => {
    expect(isPrivateHost(host)).toBe(false);
  });
});

describe('checkFeedUrl', () => {
  it('accepts http and https and refuses everything else', () => {
    expect(checkFeedUrl('https://example.org/feed').ok).toBe(true);
    expect(checkFeedUrl('http://example.org/feed').ok).toBe(true);
    expect(checkFeedUrl('ftp://example.org/feed').ok).toBe(false);
    expect(checkFeedUrl('file:///etc/passwd').ok).toBe(false);
    expect(checkFeedUrl('not a url').ok).toBe(false);
  });
});

describe('fetchFeed', () => {
  it('refuses private and local hosts without resolving or fetching', async () => {
    const spy = fakeFetch(() => new Response('<rss/>'));
    const lookup = vi.fn(publicLookup);
    for (const url of [
      'http://localhost:3300/feed.xml',
      'http://192.168.1.10/feed',
      'http://[::1]/feed',
      'http://127.0.0.1/feed',
      'http://0x7f000001/feed',
      'http://2130706433/feed',
      'http://intranet.local/feed',
    ]) {
      const result = await fetchFeed(url, { fetch: spy, lookup });
      expect(result).toEqual({
        status: 'error',
        message: 'The feed address points to a private or local host',
      });
    }
    expect(spy).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it('refuses a public name that resolves to a private address, without fetching', async () => {
    const spy = fakeFetch(() => new Response('<rss/>'));
    const lookup = vi.fn(async () => ['127.0.0.1']);
    const result = await fetchFeed('http://127.0.0.1.nip.io/feed', { fetch: spy, lookup });
    expect(result).toEqual({
      status: 'error',
      message: 'The feed address points to a private or local host',
    });
    expect(lookup).toHaveBeenCalledWith('127.0.0.1.nip.io');
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses when any resolved address is private, and does not resolve a literal address', async () => {
    const spy = fakeFetch(() => new Response('<rss/>'));
    const mixed: HostLookup = async () => ['203.0.113.10', '::1'];
    const refused = await fetchFeed('https://example.org/feed', { fetch: spy, lookup: mixed });
    expect(refused.status).toBe('error');
    expect(spy).not.toHaveBeenCalled();

    const lookup = vi.fn(async () => ['10.0.0.1']);
    const literal = await fetchFeed('http://203.0.113.10/feed', { fetch: spy, lookup });
    expect(literal.status).toBe('ok');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('checks what a redirect target resolves to', async () => {
    const follow = fakeFetch(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://inside.example.org/feed' },
        }),
    );
    const lookup: HostLookup = async (hostname) =>
      hostname === 'inside.example.org' ? ['192.168.0.5'] : ['203.0.113.10'];
    const result = await fetchFeed('https://example.org/feed', { fetch: follow, lookup });
    expect(result).toEqual({
      status: 'error',
      message: 'The feed address points to a private or local host',
    });
    expect(follow).toHaveBeenCalledTimes(1);
  });

  it('returns an error when the name does not resolve', async () => {
    const spy = fakeFetch(() => new Response('<rss/>'));
    const lookup: HostLookup = async () => {
      throw new Error('getaddrinfo ENOTFOUND missing.example.org');
    };
    expect(await fetchFeed('https://missing.example.org/feed', { fetch: spy, lookup })).toEqual({
      status: 'error',
      message: 'Could not resolve missing.example.org',
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses non-http schemes and bad addresses without fetching', async () => {
    const spy = fakeFetch(() => new Response('<rss/>'));
    expect((await fetchPublic('ftp://example.org/feed', { fetch: spy })).status).toBe('error');
    expect((await fetchPublic('nope', { fetch: spy })).status).toBe('error');
    expect(spy).not.toHaveBeenCalled();
  });

  it('sends conditional headers and a user agent, and returns the body with caching headers', async () => {
    const spy = fakeFetch(
      () =>
        new Response('<rss><channel><title>T</title></channel></rss>', {
          status: 200,
          headers: { etag: '"abc"', 'last-modified': 'Mon, 06 Sep 2021 12:00:00 GMT' },
        }),
    );
    const result = await fetchPublic('https://example.org/feed.xml', {
      fetch: spy,
      etag: '"old"',
      lastModified: 'Sun, 05 Sep 2021 12:00:00 GMT',
    });
    expect(result).toEqual({
      status: 'ok',
      body: '<rss><channel><title>T</title></channel></rss>',
      etag: '"abc"',
      lastModified: 'Mon, 06 Sep 2021 12:00:00 GMT',
    });
    const [url, init] = spy.mock.calls[0];
    expect(url).toBe('https://example.org/feed.xml');
    const headers = init.headers as Record<string, string>;
    expect(headers['if-none-match']).toBe('"old"');
    expect(headers['if-modified-since']).toBe('Sun, 05 Sep 2021 12:00:00 GMT');
    expect(headers['user-agent']).toBe(FETCH_USER_AGENT);
    expect(headers['user-agent']).toContain('vcnonprofits.com');
    expect(init.redirect).toBe('manual');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('returns not-modified on a 304', async () => {
    const spy = fakeFetch(() => new Response(null, { status: 304 }));
    expect(
      await fetchPublic('https://example.org/feed.xml', { fetch: spy, etag: '"abc"' }),
    ).toEqual({ status: 'not-modified' });
  });

  it('returns an error for a failing status', async () => {
    const spy = fakeFetch(() => new Response('gone', { status: 500 }));
    expect(await fetchPublic('https://example.org/feed.xml', { fetch: spy })).toEqual({
      status: 'error',
      message: 'HTTP 500',
    });
  });

  it('follows a redirect to a public host and refuses one to a private host', async () => {
    const follow = fakeFetch((url) =>
      url === 'https://example.org/old'
        ? new Response(null, { status: 301, headers: { location: '/new' } })
        : new Response('<rss/>', { status: 200 }),
    );
    const followed = await fetchPublic('https://example.org/old', { fetch: follow });
    expect(followed.status).toBe('ok');
    expect(follow).toHaveBeenCalledTimes(2);
    expect(follow.mock.calls[1][0]).toBe('https://example.org/new');

    const refuse = fakeFetch(
      () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } }),
    );
    const refused = await fetchPublic('https://example.org/old', { fetch: refuse });
    expect(refused).toEqual({
      status: 'error',
      message: 'The feed address points to a private or local host',
    });
    expect(refuse).toHaveBeenCalledTimes(1);
  });

  it('stops after too many redirects', async () => {
    const spy = fakeFetch(
      () => new Response(null, { status: 302, headers: { location: 'https://example.org/again' } }),
    );
    expect(await fetchPublic('https://example.org/feed', { fetch: spy })).toEqual({
      status: 'error',
      message: 'Too many redirects',
    });
  });

  it('caps the body size from the header and from the stream', async () => {
    const byHeader = fakeFetch(
      () => new Response('tiny', { status: 200, headers: { 'content-length': '99999999' } }),
    );
    expect((await fetchPublic('https://example.org/feed', { fetch: byHeader })).status).toBe(
      'error',
    );

    const byStream = fakeFetch(() => new Response('x'.repeat(64), { status: 200 }));
    const result = await fetchPublic('https://example.org/feed', { fetch: byStream, maxBytes: 32 });
    expect(result.status).toBe('error');
    expect(result.status === 'error' && result.message).toContain('larger than');
  });

  it('times out through the abort signal', async () => {
    const spy = fakeFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        }),
    );
    const result = await fetchPublic('https://example.org/slow', { fetch: spy, timeoutMs: 20 });
    expect(result.status).toBe('error');
    expect(result.status === 'error' && result.message).toMatch(/Timed out/);
  });

  it('returns a network failure as an error instead of throwing', async () => {
    const spy = vi.fn(() =>
      Promise.reject(new Error('getaddrinfo ENOTFOUND')),
    ) as unknown as FetchFn;
    expect(await fetchPublic('https://example.org/feed', { fetch: spy })).toEqual({
      status: 'error',
      message: 'getaddrinfo ENOTFOUND',
    });
  });

  it('decodes a declared non-UTF-8 charset', async () => {
    const latin1 = new Uint8Array([0x3c, 0x72, 0x3e, 0xe9, 0x3c, 0x2f, 0x72, 0x3e]);
    const spy = fakeFetch(
      () =>
        new Response(latin1, {
          status: 200,
          headers: { 'content-type': 'text/xml; charset=iso-8859-1' },
        }),
    );
    const result = await fetchPublic('https://example.org/feed', { fetch: spy });
    expect(result.status === 'ok' && result.body).toBe('<r>é</r>');
  });
});
