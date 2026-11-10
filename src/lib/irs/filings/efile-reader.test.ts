import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EfileReader } from './efile-reader';
import type { FilingRef } from './types';
import { METHOD_DEFLATE64 } from './zip';
import { buildZip, fakeFileServer, utf8 } from './zip-test-helpers';

const OBJECT_ID = '202600019349300001';
const OTHER_ID = '202600019349300002';
const XML = '<?xml version="1.0"?><Return><ReturnHeader/></Return>';
const OTHER_XML = '<Return>another return</Return>';
const BOM = String.fromCharCode(0xfeff);

function ref(overrides: Partial<FilingRef> = {}): FilingRef {
  return {
    ein: '123456789',
    form: '990',
    taxPeriod: '202506',
    objectId: OBJECT_ID,
    batchId: '2026_TEOS_XML_05A',
    indexYear: 2026,
    ...overrides,
  };
}

function batchUrl(name: string, year = 2026): string {
  return `https://apps.irs.gov/pub/epostcard/990/xml/${year}/${name}.zip`;
}

function batch(returns: Record<string, string>): Uint8Array {
  return buildZip(
    Object.entries(returns).map(([objectId, xml]) => ({
      name: `${objectId}_public.xml`,
      data: utf8(xml),
    })),
  );
}

function deflate64Batch(objectId: string, xml: string): Uint8Array {
  const data = utf8(xml);
  const length = data.length;
  const stored = Uint8Array.from([
    1,
    length & 255,
    length >> 8,
    ~length & 255,
    (~length >> 8) & 255,
    ...data,
  ]);
  return buildZip([{ name: `${objectId}_public.xml`, data, method: METHOD_DEFLATE64, stored }]);
}

describe('EfileReader', () => {
  let cacheDir: string;

  beforeEach(async () => {
    cacheDir = await mkdtemp(path.join(os.tmpdir(), 'vcn-efile-'));
  });

  afterEach(async () => {
    vi.useRealTimers();
    await rm(cacheDir, { recursive: true, force: true });
  });

  describe('reading from a batch', () => {
    it('reads one return by byte range from the folder the index names', async () => {
      const server = fakeFileServer({
        [batchUrl('2024_TEOS_XML_11A', 2024)]: batch({ [OBJECT_ID]: XML, [OTHER_ID]: OTHER_XML }),
      });
      const reader = new EfileReader({ cacheDir: null, fetch: server.fetch });
      const xml = await reader.read(ref({ batchId: '2024_TEOS_XML_11A', indexYear: 2024 }));
      expect(xml).toBe(XML);
      expect(new Set(server.requests)).toEqual(new Set([batchUrl('2024_TEOS_XML_11A', 2024)]));
    });

    it('decompresses Deflate64, as the real batches use', async () => {
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: deflate64Batch(OBJECT_ID, XML),
      });
      const reader = new EfileReader({ cacheDir: null, fetch: server.fetch });
      expect(await reader.read(ref())).toBe(XML);
    });

    it('gives the same text with or without a byte order mark', async () => {
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OBJECT_ID]: `${BOM}${XML}` }),
      });
      const reader = new EfileReader({ cacheDir: null, fetch: server.fetch });
      expect(await reader.read(ref())).toBe(XML);
    });

    it('fetches a batch directory once for reads that share it, even at the same moment', async () => {
      const url = batchUrl('2026_TEOS_XML_05A');
      const server = fakeFileServer({ [url]: batch({ [OBJECT_ID]: XML, [OTHER_ID]: OTHER_XML }) });
      const reader = new EfileReader({ cacheDir: null, fetch: server.fetch });
      const [first, second] = await Promise.all([
        reader.read(ref()),
        reader.read(ref({ objectId: OTHER_ID })),
      ]);
      expect(first).toBe(XML);
      expect(second).toBe(OTHER_XML);
      // One to learn the size, one for the tail, one for the directory, then one per return.
      expect(server.requests).toHaveLength(5);
    });

    it('refuses an object id that is not digits before it can name a file', async () => {
      const server = fakeFileServer({});
      const reader = new EfileReader({ cacheDir, fetch: server.fetch });
      await expect(reader.read(ref({ objectId: '../../secrets' }))).rejects.toThrow(
        /Not an IRS object id/,
      );
      expect(server.requests).toHaveLength(0);
    });
  });

  describe('the disk cache', () => {
    it('answers from the cache without a request', async () => {
      await writeFile(path.join(cacheDir, `${OBJECT_ID}.xml`), XML);
      const server = fakeFileServer({});
      const reader = new EfileReader({ cacheDir, fetch: server.fetch });
      expect(await reader.read(ref())).toBe(XML);
      expect(server.requests).toHaveLength(0);
    });

    it('gives the same text from the cache as from the batch when a file has a BOM', async () => {
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OBJECT_ID]: `${BOM}${XML}` }),
      });
      const fetched = await new EfileReader({ cacheDir, fetch: server.fetch }).read(ref());
      const offline = fakeFileServer({});
      const cached = await new EfileReader({ cacheDir, fetch: offline.fetch }).read(ref());
      expect(cached).toBe(fetched);
      expect(offline.requests).toHaveLength(0);
    });

    it('saves what it downloads, byte for byte, under the object id', async () => {
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OBJECT_ID]: `${BOM}${XML}` }),
      });
      await new EfileReader({ cacheDir, fetch: server.fetch }).read(ref());
      const saved = await readFile(path.join(cacheDir, `${OBJECT_ID}.xml`));
      expect(saved.toString('utf8')).toBe(`${BOM}${XML}`);
      expect(await readdir(cacheDir)).toEqual([`${OBJECT_ID}.xml`]);
    });

    it('creates the cache folder when it does not exist yet', async () => {
      const nested = path.join(cacheDir, 'a', 'b');
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OBJECT_ID]: XML }),
      });
      await new EfileReader({ cacheDir: nested, fetch: server.fetch }).read(ref());
      expect(existsSync(path.join(nested, `${OBJECT_ID}.xml`))).toBe(true);
    });

    it('downloads over an empty file left in the cache', async () => {
      await writeFile(path.join(cacheDir, `${OBJECT_ID}.xml`), '');
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OBJECT_ID]: XML }),
      });
      const reader = new EfileReader({ cacheDir, fetch: server.fetch });
      expect(await reader.read(ref())).toBe(XML);
      expect(await readFile(path.join(cacheDir, `${OBJECT_ID}.xml`), 'utf8')).toBe(XML);
    });

    it('still returns the XML when the cache cannot be written', async () => {
      const notAFolder = path.join(cacheDir, 'file');
      await writeFile(notAFolder, 'in the way');
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OBJECT_ID]: XML }),
      });
      const reader = new EfileReader({ cacheDir: notAFolder, fetch: server.fetch });
      expect(await reader.read(ref())).toBe(XML);
    });

    it('does not touch the disk with no cache folder', async () => {
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OBJECT_ID]: XML }),
      });
      await new EfileReader({ cacheDir: null, fetch: server.fetch }).read(ref());
      expect(await readdir(cacheDir)).toEqual([]);
    });
  });

  describe('finding the batch', () => {
    it('falls back to the uppercase spelling of a lowercase batch name', async () => {
      const server = fakeFileServer({
        [batchUrl('2024_TEOS_XML_04A', 2024)]: batch({ [OBJECT_ID]: XML }),
      });
      const reader = new EfileReader({ cacheDir: null, fetch: server.fetch });
      const xml = await reader.read(ref({ batchId: '2024_TEOS_XML_04a', indexYear: 2024 }));
      expect(xml).toBe(XML);
      expect(server.requests[0]).toBe(batchUrl('2024_TEOS_XML_04a', 2024));
      expect(server.requests[1]).toBe(batchUrl('2024_TEOS_XML_04A', 2024));
    });

    it('prefers the spelling the index uses when that file exists', async () => {
      const server = fakeFileServer({
        [batchUrl('2024_TEOS_XML_04a', 2024)]: batch({ [OBJECT_ID]: XML }),
        [batchUrl('2024_TEOS_XML_04A', 2024)]: batch({ [OBJECT_ID]: OTHER_XML }),
      });
      const reader = new EfileReader({ cacheDir: null, fetch: server.fetch });
      expect(await reader.read(ref({ batchId: '2024_TEOS_XML_04a', indexYear: 2024 }))).toBe(XML);
    });

    it('finds a return in a sibling of the batch the index names', async () => {
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OTHER_ID]: OTHER_XML }),
        [batchUrl('2026_TEOS_XML_05B')]: batch({ [OBJECT_ID]: XML }),
      });
      const reader = new EfileReader({ cacheDir: null, fetch: server.fetch });
      expect(await reader.read(ref())).toBe(XML);
    });

    it('stops at the first sibling that has the return', async () => {
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OTHER_ID]: OTHER_XML }),
        [batchUrl('2026_TEOS_XML_05B')]: batch({ [OBJECT_ID]: XML }),
        [batchUrl('2026_TEOS_XML_05C')]: batch({ [OBJECT_ID]: OTHER_XML }),
      });
      const reader = new EfileReader({ cacheDir: null, fetch: server.fetch });
      expect(await reader.read(ref())).toBe(XML);
      expect(server.requests).not.toContain(batchUrl('2026_TEOS_XML_05C'));
    });

    it('searches the siblings when the named batch does not exist', async () => {
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05F')]: batch({ [OBJECT_ID]: XML }),
      });
      const reader = new EfileReader({ cacheDir: null, fetch: server.fetch });
      expect(await reader.read(ref({ batchId: '2026_TEOS_XML_05C' }))).toBe(XML);
    });

    it('rejects when no batch holds the return, and names the batch', async () => {
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OTHER_ID]: OTHER_XML }),
      });
      const reader = new EfileReader({ cacheDir, fetch: server.fetch });
      await expect(reader.read(ref())).rejects.toThrow(
        `Return ${OBJECT_ID} is not in batch 2026_TEOS_XML_05A or its siblings`,
      );
      expect(await readdir(cacheDir)).toEqual([]);
    });

    it('tries a name that cannot have siblings only once', async () => {
      const server = fakeFileServer({});
      const reader = new EfileReader({ cacheDir: null, fetch: server.fetch });
      await expect(reader.read(ref({ batchId: 'batch_2026_01' }))).rejects.toThrow(/is not in/);
      expect(server.requests).toEqual([batchUrl('batch_2026_01')]);
    });

    it('asks about a batch that does not exist only once, and does not wait to retry it', async () => {
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OTHER_ID]: OTHER_XML }),
      });
      const reader = new EfileReader({ cacheDir: null, fetch: server.fetch });
      const started = Date.now();
      await expect(reader.read(ref())).rejects.toThrow(/is not in/);
      await expect(reader.read(ref())).rejects.toThrow(/is not in/);
      expect(Date.now() - started).toBeLessThan(5000);
      const asked = server.requests.filter((url) => url === batchUrl('2026_TEOS_XML_05B'));
      expect(asked).toHaveLength(1);
    });

    it('does not follow the redirect a missing batch answers with', async () => {
      const fetch = vi.fn(fakeFileServer({}).fetch);
      const reader = new EfileReader({ cacheDir: null, fetch });
      await expect(reader.read(ref())).rejects.toThrow(/is not in/);
      for (const [, init] of fetch.mock.calls) expect(init?.redirect).toBe('manual');
    });

    it.each([200, 301, 302, 404, 410])('takes a %i as no such batch', async (status) => {
      const fetch = vi.fn(
        async () => new Response('a page', { status }),
      ) as unknown as typeof globalThis.fetch;
      const reader = new EfileReader({ cacheDir: null, fetch });
      await expect(reader.read(ref())).rejects.toThrow(/is not in/);
    });
  });

  describe('a server having a bad moment', () => {
    it('retries a temporary failure instead of calling the batch missing', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OBJECT_ID]: XML }),
      });
      const fetch = vi
        .fn(server.fetch)
        .mockResolvedValueOnce(new Response('busy', { status: 503 }));
      const reader = new EfileReader({ cacheDir: null, fetch });
      const pending = reader.read(ref());
      await vi.runAllTimersAsync();
      expect(await pending).toBe(XML);
    });

    it('reports a refusal as the failure it is, not as a missing batch', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      const fetch = vi.fn(
        async () => new Response('denied', { status: 403 }),
      ) as unknown as typeof globalThis.fetch;
      const reader = new EfileReader({ cacheDir: null, fetch });
      const pending = expect(reader.read(ref())).rejects.toThrow(/got 403/);
      await vi.runAllTimersAsync();
      await pending;
      expect(fetch).toHaveBeenCalledTimes(5);
    });

    it('fails the read when the batch cannot be reached, without searching on', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      const fetch = vi.fn(async () => {
        throw new Error('connection reset');
      }) as unknown as typeof globalThis.fetch;
      const reader = new EfileReader({ cacheDir: null, fetch });
      const pending = expect(reader.read(ref())).rejects.toThrow('connection reset');
      await vi.runAllTimersAsync();
      await pending;
      expect(fetch).toHaveBeenCalledTimes(5);
    });

    it.each([200, 302, 404])(
      'retries one %i on a later read, and fails nothing else in the batch',
      async (status) => {
        vi.useFakeTimers({ toFake: ['setTimeout'] });
        const THIRD_ID = '202600019349300003';
        const server = fakeFileServer({
          [batchUrl('2026_TEOS_XML_05A')]: batch({
            [OBJECT_ID]: XML,
            [OTHER_ID]: OTHER_XML,
            [THIRD_ID]: XML,
          }),
        });
        let badAnswers = 0;
        const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          if (badAnswers > 0) {
            badAnswers -= 1;
            return new Response('a page', { status });
          }
          return server.fetch(input, init);
        }) as typeof globalThis.fetch;
        const reader = new EfileReader({ cacheDir: null, fetch });

        expect(await reader.read(ref())).toBe(XML);
        badAnswers = 1;
        const second = reader.read(ref({ objectId: OTHER_ID }));
        await vi.runAllTimersAsync();
        expect(await second).toBe(OTHER_XML);
        expect(await reader.read(ref({ objectId: THIRD_ID }))).toBe(XML);
      },
    );

    it('fails one later read that stays bad, and not the reads after it', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OBJECT_ID]: XML, [OTHER_ID]: OTHER_XML }),
      });
      let badAnswers = 0;
      const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (badAnswers > 0) {
          badAnswers -= 1;
          return new Response(null, { status: 302 });
        }
        return server.fetch(input, init);
      }) as typeof globalThis.fetch;
      const reader = new EfileReader({ cacheDir: null, fetch });

      await reader.read(ref());
      // One first try and four retries.
      badAnswers = 5;
      const failed = expect(reader.read(ref({ objectId: OTHER_ID }))).rejects.toThrow(/got 302/);
      await vi.runAllTimersAsync();
      await failed;
      expect(await reader.read(ref())).toBe(XML);
    });

    it('does not remember a failure, so a later read can succeed', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      const server = fakeFileServer({
        [batchUrl('2026_TEOS_XML_05A')]: batch({ [OBJECT_ID]: XML }),
      });
      let down = true;
      const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (down) throw new Error('connection reset');
        return server.fetch(input, init);
      }) as typeof globalThis.fetch;
      const reader = new EfileReader({ cacheDir: null, fetch });
      const failed = expect(reader.read(ref())).rejects.toThrow('connection reset');
      await vi.runAllTimersAsync();
      await failed;
      down = false;
      const pending = reader.read(ref());
      await vi.runAllTimersAsync();
      expect(await pending).toBe(XML);
    });
  });
});
