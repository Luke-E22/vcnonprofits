import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BMF_FILE_NAME,
  BMF_META_FILE_NAME,
  DOWNLOAD_TIMEOUT_MS,
  asOfFromDate,
  ensureBmfFile,
} from './download';

const CSV = 'EIN,NAME,CITY,STATE,ZIP\n392204612,STARTUP VENTURA,VENTURA,CA,93003\n';
const LAST_MODIFIED = 'Thu, 15 Oct 2026 10:00:00 GMT';
const NOW = new Date('2026-10-27T12:00:00.000Z');

function fakeFetch(options: { lastModified?: string | null; status?: number } = {}) {
  const { lastModified = LAST_MODIFIED, status = 200 } = options;
  const headers = new Headers();
  if (lastModified) headers.set('last-modified', lastModified);
  return vi.fn(async () =>
    status === 200
      ? new Response(CSV, { status, headers })
      : new Response('no', { status, statusText: 'Not Found' }),
  ) as unknown as typeof fetch;
}

describe('asOfFromDate', () => {
  it('uses the UTC month and year', () => {
    expect(asOfFromDate(new Date('2026-10-01T00:00:00.000Z'))).toEqual({
      month: 'October',
      year: 2026,
    });
    expect(asOfFromDate(new Date('2026-12-31T23:59:59.000Z'))).toEqual({
      month: 'December',
      year: 2026,
    });
  });
});

describe('ensureBmfFile', () => {
  let cacheDir: string;

  beforeEach(async () => {
    cacheDir = await mkdtemp(path.join(os.tmpdir(), 'vcn-irs-'));
  });

  afterEach(async () => {
    await rm(cacheDir, { recursive: true, force: true });
  });

  it('downloads when the file is missing and records the metadata', async () => {
    const fetchImpl = fakeFetch();
    const info = await ensureBmfFile({ cacheDir, fetchImpl, now: () => NOW });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(info.downloaded).toBe(true);
    expect(info.path).toBe(path.join(cacheDir, BMF_FILE_NAME));
    expect(info.lastModified).toBe(LAST_MODIFIED);
    expect(info.downloadedAt).toBe(NOW.toISOString());
    expect(info.asOf).toEqual({ month: 'October', year: 2026 });
    expect(await readFile(info.path, 'utf8')).toBe(CSV);
    const meta = JSON.parse(await readFile(path.join(cacheDir, BMF_META_FILE_NAME), 'utf8'));
    expect(meta).toEqual({
      url: 'https://www.irs.gov/pub/irs-soi/eo_ca.csv',
      lastModified: LAST_MODIFIED,
      downloadedAt: NOW.toISOString(),
    });
  });

  it('reuses a recent file without fetching', async () => {
    await ensureBmfFile({ cacheDir, fetchImpl: fakeFetch(), now: () => NOW });
    const fetchImpl = fakeFetch();
    const later = new Date(NOW.getTime() + 3 * 24 * 60 * 60 * 1000);
    const info = await ensureBmfFile({ cacheDir, fetchImpl, now: () => later });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(info.downloaded).toBe(false);
    expect(info.lastModified).toBe(LAST_MODIFIED);
    expect(info.downloadedAt).toBe(NOW.toISOString());
    expect(info.asOf).toEqual({ month: 'October', year: 2026 });
  });

  it('downloads again when the file is older than seven days', async () => {
    await ensureBmfFile({ cacheDir, fetchImpl: fakeFetch(), now: () => NOW });
    const fetchImpl = fakeFetch();
    const later = new Date(NOW.getTime() + 8 * 24 * 60 * 60 * 1000);
    const info = await ensureBmfFile({ cacheDir, fetchImpl, now: () => later });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(info.downloaded).toBe(true);
    expect(info.downloadedAt).toBe(later.toISOString());
  });

  it('downloads again when fresh is true', async () => {
    await ensureBmfFile({ cacheDir, fetchImpl: fakeFetch(), now: () => NOW });
    const fetchImpl = fakeFetch();
    const info = await ensureBmfFile({ cacheDir, fetchImpl, fresh: true, now: () => NOW });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(info.downloaded).toBe(true);
  });

  it('falls back to the download date when the IRS sends no Last-Modified', async () => {
    const info = await ensureBmfFile({
      cacheDir,
      fetchImpl: fakeFetch({ lastModified: null }),
      now: () => new Date('2026-11-02T08:00:00.000Z'),
    });
    expect(info.lastModified).toBeNull();
    expect(info.asOf).toEqual({ month: 'November', year: 2026 });
  });

  it('uses the file modification time when a cached file has no metadata', async () => {
    const filePath = path.join(cacheDir, BMF_FILE_NAME);
    await writeFile(filePath, CSV, 'utf8');
    const mtime = new Date('2026-10-24T00:00:00.000Z');
    await utimes(filePath, mtime, mtime);
    const fetchImpl = fakeFetch();
    const info = await ensureBmfFile({ cacheDir, fetchImpl, now: () => NOW });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(info.downloaded).toBe(false);
    expect(info.lastModified).toBeNull();
    expect(new Date(info.downloadedAt).getTime()).toBe((await stat(filePath)).mtime.getTime());
    expect(info.asOf).toEqual({ month: 'October', year: 2026 });
  });

  it('throws on a failed response and leaves no partial file behind', async () => {
    await expect(
      ensureBmfFile({ cacheDir, fetchImpl: fakeFetch({ status: 404 }), now: () => NOW }),
    ).rejects.toThrow(/failed: 404/);
    await expect(stat(path.join(cacheDir, BMF_FILE_NAME))).rejects.toThrow();
  });

  it('removes the temporary file when the body stream fails part way', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('EIN,NAME,CITY,STATE,ZIP\n'));
        controller.error(new Error('connection reset'));
      },
    });
    const fetchImpl = vi.fn(
      async () => new Response(body, { status: 200 }),
    ) as unknown as typeof fetch;
    await expect(ensureBmfFile({ cacheDir, fetchImpl, now: () => NOW })).rejects.toThrow(
      /connection reset/,
    );
    expect(await readdir(cacheDir)).toEqual([]);
  });

  it('stops a download whose body stalls, removes the temporary file and says why', async () => {
    // irs.gov answers, sends the header line and then nothing more: without a deadline the run
    // would wait until the platform killed it, leaving no import_logs row.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('EIN,NAME,CITY,STATE,ZIP\n'));
      },
    });
    const fetchImpl = vi.fn(
      async () => new Response(body, { status: 200 }),
    ) as unknown as typeof fetch;
    await expect(
      ensureBmfFile({ cacheDir, fetchImpl, now: () => NOW, timeoutMs: 50 }),
    ).rejects.toThrow(/took longer than 50 ms and was stopped/);
    expect(await readdir(cacheDir)).toEqual([]);
  });

  it('stops a download that never answers, through the signal it hands to fetch', async () => {
    const fetchImpl = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    ) as unknown as typeof fetch;
    await expect(
      ensureBmfFile({ cacheDir, fetchImpl, now: () => NOW, timeoutMs: 50 }),
    ).rejects.toThrow(/took longer than 50 ms/);
    expect(await readdir(cacheDir)).toEqual([]);
  });

  it('gives the download a deadline well inside the 300 second function limit', async () => {
    expect(DOWNLOAD_TIMEOUT_MS).toBeLessThanOrEqual(150_000);
    const fetchImpl = fakeFetch();
    await ensureBmfFile({ cacheDir, fetchImpl, now: () => NOW });
    const init = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.signal?.aborted).toBe(false);
  });

  it('keeps the previous file when a fresh download fails', async () => {
    await ensureBmfFile({ cacheDir, fetchImpl: fakeFetch(), now: () => NOW });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error('connection reset'));
      },
    });
    const fetchImpl = vi.fn(
      async () => new Response(body, { status: 200 }),
    ) as unknown as typeof fetch;
    await expect(
      ensureBmfFile({ cacheDir, fetchImpl, fresh: true, now: () => NOW }),
    ).rejects.toThrow(/connection reset/);
    expect((await readdir(cacheDir)).sort()).toEqual([BMF_FILE_NAME, BMF_META_FILE_NAME].sort());
    expect(await readFile(path.join(cacheDir, BMF_FILE_NAME), 'utf8')).toBe(CSV);
  });
});
