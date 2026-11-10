import { describe, expect, it, vi } from 'vitest';
import type { FeedRequestInit, FeedTransport } from '@/lib/rss/fetch';
import { SITE_CHECK_ROBOTS_TOKEN } from './site-check';
import { createPageFetcher, SITE_CHECK_USER_AGENT, type PageResponse } from './site-fetch';

vi.mock('server-only', () => ({}));

function fakeTransport(
  handler: (url: string, init: FeedRequestInit) => Response | Promise<Response>,
) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const transport: FeedTransport = async (url, init) => {
    calls.push({ url, headers: init.headers });
    return handler(url, init);
  };
  return { transport, calls };
}

function html(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

function redirect(location: string, status = 302): Response {
  return new Response(null, { status, headers: { location } });
}

/** A body sent one chunk per read, ending in `end` when every chunk has gone. */
function streamed(chunks: readonly string[], end: () => Error | null = () => null): Response {
  const encoder = new TextEncoder();
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(encoder.encode(chunks[index]));
        index += 1;
        return;
      }
      const error = end();
      if (error) controller.error(error);
      else controller.close();
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/html' } });
}

function asPage(result: PageResponse | { error: string }): PageResponse {
  if ('error' in result) throw new Error(`expected a page, got: ${result.error}`);
  return result;
}

describe('createPageFetcher', () => {
  it('sends the generic user agent and asks for HTML', async () => {
    const { transport, calls } = fakeTransport(() => html('<p>hi</p>'));
    const page = asPage(await createPageFetcher({ transport })('https://example.org/'));
    expect(page.status).toBe(200);
    expect(page.finalUrl).toBe('https://example.org/');
    expect(page.contentType).toBe('text/html; charset=utf-8');
    expect(page.body).toBe('<p>hi</p>');
    expect(calls[0].headers['user-agent']).toBe(SITE_CHECK_USER_AGENT);
    expect(SITE_CHECK_USER_AGENT).toBe(
      'Mozilla/5.0 (compatible; nonprofit-directory-link-check/1.0)',
    );
    expect(calls[0].headers.accept).toContain('text/html');
  });

  it('sends the token robots.txt groups are matched on', () => {
    expect(SITE_CHECK_USER_AGENT).toContain(`${SITE_CHECK_ROBOTS_TOKEN}/`);
  });

  it('follows redirects by hand and reports the final URL', async () => {
    const { transport, calls } = fakeTransport((url) => {
      if (url === 'https://example.org/') return redirect('https://www.example.org/start', 301);
      if (url === 'https://www.example.org/start') return redirect('/home');
      return html('<p>landed</p>');
    });
    const page = asPage(await createPageFetcher({ transport })('https://example.org/'));
    expect(calls.map((call) => call.url)).toEqual([
      'https://example.org/',
      'https://www.example.org/start',
      'https://www.example.org/home',
    ]);
    expect(page.finalUrl).toBe('https://www.example.org/home');
    expect(page.body).toBe('<p>landed</p>');
  });

  it('stops after five redirects', async () => {
    let hop = 0;
    const { transport, calls } = fakeTransport(() => {
      hop += 1;
      return redirect(`https://example.org/${hop}`);
    });
    const result = await createPageFetcher({ transport })('https://example.org/');
    expect(result).toEqual({ error: 'Too many redirects' });
    expect(calls).toHaveLength(6);
  });

  it('allows exactly five redirects', async () => {
    let hop = 0;
    const { transport } = fakeTransport(() => {
      hop += 1;
      return hop <= 5 ? redirect(`https://example.org/${hop}`) : html('<p>end</p>');
    });
    const page = asPage(await createPageFetcher({ transport })('https://example.org/'));
    expect(page.finalUrl).toBe('https://example.org/5');
  });

  it.each([
    ['a private address', 'http://192.168.1.10/admin'],
    ['localhost', 'http://localhost:3000/'],
    ['a scheme other than http', 'ftp://example.org/file'],
  ])('refuses a redirect to %s before sending anything there', async (_label, target) => {
    const { transport, calls } = fakeTransport(() => redirect(target));
    const result = await createPageFetcher({ transport })('https://example.org/');
    expect('error' in result).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it.each(['http://127.0.0.1/', 'http://localhost/', 'not a url', 'mailto:someone@example.org'])(
    'refuses %s without sending a request',
    async (url) => {
      const { transport, calls } = fakeTransport(() => html('nope'));
      const result = await createPageFetcher({ transport })(url);
      expect('error' in result).toBe(true);
      expect(calls).toHaveLength(0);
    },
  );

  it('refuses at connect time a public name that resolves to a private address', async () => {
    const fetchPage = createPageFetcher({ lookup: async () => ['127.0.0.1'] });
    const result = await fetchPage('http://looks-public.example/');
    expect(result).toEqual({ error: 'The address points to a private or local host' });
  });

  it('returns a redirect with no location as an error', async () => {
    const { transport } = fakeTransport(() => new Response(null, { status: 302 }));
    expect(await createPageFetcher({ transport })('https://example.org/')).toEqual({
      error: 'Redirect without a location',
    });
  });

  it('reports a non-2xx answer with its status and no body', async () => {
    const { transport } = fakeTransport(() => html('<p>gone</p>', 404));
    const page = asPage(await createPageFetcher({ transport })('https://example.org/x'));
    expect(page.status).toBe(404);
    expect(page.finalUrl).toBe('https://example.org/x');
    expect(page.body).toBe('');
  });

  it('keeps what arrived when a page is larger than the cap', async () => {
    const { transport } = fakeTransport(() => streamed(['aaaa', 'bbbb', 'cccc', 'dddd']));
    const page = asPage(
      await createPageFetcher({ transport, maxBytes: 6 })('https://example.org/'),
    );
    expect(page.body).toBe('aaaabb');
  });

  it('keeps a page whose declared length is over the cap', async () => {
    const { transport } = fakeTransport(
      () => new Response('aaaaaaaaaa', { headers: { 'content-length': '10' } }),
    );
    const page = asPage(
      await createPageFetcher({ transport, maxBytes: 4 })('https://example.org/'),
    );
    expect(page.body).toBe('aaaa');
  });

  it('keeps what arrived when the connection drops partway through', async () => {
    const { transport } = fakeTransport(() =>
      streamed(['<title>Half a page</title>'], () => new Error('socket hang up')),
    );
    const page = asPage(await createPageFetcher({ transport })('https://example.org/'));
    expect(page.body).toBe('<title>Half a page</title>');
  });

  it('fails when the connection drops before a single byte', async () => {
    const { transport } = fakeTransport(() => streamed([], () => new Error('socket hang up')));
    const result = await createPageFetcher({ transport })('https://example.org/');
    expect(result).toEqual({ error: 'Could not connect to the host' });
  });

  it('gives up at the timeout and says so', async () => {
    const { transport } = fakeTransport(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const result = await createPageFetcher({ transport, timeoutMs: 5 })('https://example.org/');
    expect(result).toEqual({ error: 'Timed out after 5 ms' });
  });

  it('keeps the part of a page that arrived before the timeout', async () => {
    const encoder = new TextEncoder();
    const { transport } = fakeTransport((_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('slow start'));
          init.signal.addEventListener('abort', () => controller.error(new Error('aborted')));
        },
      });
      return new Response(body, { headers: { 'content-type': 'text/html' } });
    });
    const page = asPage(
      await createPageFetcher({ transport, timeoutMs: 5 })('https://example.org/'),
    );
    expect(page.body).toBe('slow start');
  });

  it('never throws when the transport does', async () => {
    const transport: FeedTransport = () => Promise.reject(new TypeError('boom'));
    await expect(createPageFetcher({ transport })('https://example.org/')).resolves.toEqual({
      error: 'Could not connect to the host',
    });
  });

  it.each([
    ['ENOTFOUND', 'Could not resolve the host'],
    ['CERT_HAS_EXPIRED', 'The security certificate could not be verified'],
    ['ECONNREFUSED', 'Could not connect to the host'],
  ])('names a %s failure in plain words', async (code, message) => {
    const transport: FeedTransport = () =>
      Promise.reject(Object.assign(new Error('10.0.0.1:443 failed'), { code }));
    expect(await createPageFetcher({ transport })('https://example.org/')).toEqual({
      error: message,
    });
  });

  it('decodes a page in the charset its header names', async () => {
    const { transport } = fakeTransport(
      () =>
        new Response(new Uint8Array([0x41, 0x92, 0x73]), {
          headers: { 'content-type': 'text/html; charset=windows-1252' },
        }),
    );
    const page = asPage(await createPageFetcher({ transport })('https://example.org/'));
    expect(page.body).toBe('A\u2019s');
  });

  it('decodes a page in the charset its meta tag names', async () => {
    const meta = new TextEncoder().encode('<meta charset="windows-1252"><p>A');
    const { transport } = fakeTransport(
      () =>
        new Response(new Uint8Array([...meta, 0x92, 0x73]), {
          headers: { 'content-type': 'text/html' },
        }),
    );
    const page = asPage(await createPageFetcher({ transport })('https://example.org/'));
    expect(page.body).toBe('<meta charset="windows-1252"><p>A\u2019s');
  });

  it('falls back to UTF-8 for a charset it does not know', async () => {
    const { transport } = fakeTransport(
      () =>
        new Response('caf\u00e9', { headers: { 'content-type': 'text/html; charset=martian' } }),
    );
    const page = asPage(await createPageFetcher({ transport })('https://example.org/'));
    expect(page.body).toBe('caf\u00e9');
  });
});
