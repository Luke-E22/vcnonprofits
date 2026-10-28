// Download the IRS EO BMF California file into a cache directory, at most once a week unless asked
// for a fresh copy, and remember when it was fetched and what the IRS said its date was.

import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { AsOf } from './summary';

export const BMF_URL = 'https://www.irs.gov/pub/irs-soi/eo_ca.csv';
export const BMF_FILE_NAME = 'eo_ca.csv';
export const BMF_META_FILE_NAME = 'eo_ca.meta.json';
export const DEFAULT_MAX_AGE_DAYS = 7;

/**
 * The longest a download may take, from the request to the last byte. The cron route and the admin
 * Data screen run for at most 300 seconds, so a stalled irs.gov is stopped at half of that and the
 * run fails inside runImport, which records it in import_logs, instead of being cut off by the
 * platform with no record.
 */
export const DOWNLOAD_TIMEOUT_MS = 150_000;

export interface BmfMeta {
  url: string;
  /** The Last-Modified header the IRS sent, or null when it sent none. */
  lastModified: string | null;
  /** ISO timestamp of the download. */
  downloadedAt: string;
}

export interface BmfFileInfo {
  path: string;
  lastModified: string | null;
  downloadedAt: string;
  /** The month the extract is for: from Last-Modified when present, otherwise the download date. */
  asOf: AsOf;
  /** True when this call downloaded the file. */
  downloaded: boolean;
}

export interface EnsureBmfFileOptions {
  cacheDir: string;
  /** Download even when the cached copy is recent. */
  fresh?: boolean;
  maxAgeDays?: number;
  url?: string;
  /** Injected for tests. */
  fetchImpl?: typeof fetch;
  /** Injected for tests. */
  now?: () => Date;
  /** Stop a download that takes longer than this. Defaults to DOWNLOAD_TIMEOUT_MS. */
  timeoutMs?: number;
}

const MONTHS = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });

/** The UTC month name and year of a date. */
export function asOfFromDate(date: Date): AsOf {
  return { month: MONTHS.format(date), year: date.getUTCFullYear() };
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function readMeta(metaPath: string): Promise<BmfMeta | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(metaPath, 'utf8'));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as BmfMeta).downloadedAt === 'string'
    ) {
      const meta = parsed as BmfMeta;
      return {
        url: typeof meta.url === 'string' ? meta.url : BMF_URL,
        lastModified: typeof meta.lastModified === 'string' ? meta.lastModified : null,
        downloadedAt: meta.downloadedAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function seconds(ms: number): string {
  return ms >= 1000 ? `${Math.round(ms / 1000)} seconds` : `${ms} ms`;
}

/**
 * Make sure <cacheDir>/eo_ca.csv exists and is recent. Downloads when the file is missing, older
 * than maxAgeDays (7) or fresh is true, and records Last-Modified and the download time in
 * <cacheDir>/eo_ca.meta.json. A download that takes longer than timeoutMs is stopped and throws.
 */
export async function ensureBmfFile(options: EnsureBmfFileOptions): Promise<BmfFileInfo> {
  const {
    cacheDir,
    fresh = false,
    maxAgeDays = DEFAULT_MAX_AGE_DAYS,
    url = BMF_URL,
    fetchImpl = fetch,
    now = () => new Date(),
    timeoutMs = DOWNLOAD_TIMEOUT_MS,
  } = options;
  await mkdir(cacheDir, { recursive: true });
  const filePath = path.join(cacheDir, BMF_FILE_NAME);
  const metaPath = path.join(cacheDir, BMF_META_FILE_NAME);

  const fileStat = await stat(filePath).catch(() => null);
  const meta = fileStat ? await readMeta(metaPath) : null;
  const cachedDownloadedAt = meta?.downloadedAt ?? fileStat?.mtime.toISOString() ?? null;
  const cachedDate = parseDate(cachedDownloadedAt);
  const ageMs = cachedDate ? now().getTime() - cachedDate.getTime() : Number.POSITIVE_INFINITY;
  const stale = fresh || !fileStat || !cachedDate || ageMs > maxAgeDays * 24 * 60 * 60 * 1000;

  if (!stale && cachedDownloadedAt) {
    const lastModified = meta?.lastModified ?? null;
    const asOfDate = parseDate(lastModified) ?? cachedDate ?? now();
    return {
      path: filePath,
      lastModified,
      downloadedAt: cachedDownloadedAt,
      asOf: asOfFromDate(asOfDate),
      downloaded: false,
    };
  }

  // One deadline for the whole download, the response headers and every body byte, so a server
  // that answers and then trickles or stalls is stopped too.
  const signal = AbortSignal.timeout(timeoutMs);
  const timedOut = () =>
    new Error(
      `Download of ${url} took longer than ${seconds(timeoutMs)} and was stopped. Try again later.`,
    );
  let response: Response;
  try {
    response = await fetchImpl(url, { signal });
  } catch (error) {
    if (signal.aborted) throw timedOut();
    throw error;
  }
  if (!response.ok || !response.body) {
    throw new Error(`Download of ${url} failed: ${response.status} ${response.statusText}`);
  }
  // Stream into a temporary file and rename on success, so a download that fails part way leaves
  // neither a truncated eo_ca.csv nor the temporary file behind.
  const tempPath = `${filePath}.download`;
  try {
    await pipeline(
      Readable.fromWeb(response.body as unknown as NodeReadableStream),
      createWriteStream(tempPath),
      { signal },
    );
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true });
    if (signal.aborted) throw timedOut();
    throw error;
  }

  const lastModified = response.headers.get('last-modified');
  const downloadedAtDate = now();
  const downloadedAt = downloadedAtDate.toISOString();
  const newMeta: BmfMeta = { url, lastModified, downloadedAt };
  await writeFile(metaPath, `${JSON.stringify(newMeta, null, 2)}\n`, 'utf8');

  return {
    path: filePath,
    lastModified,
    downloadedAt,
    asOf: asOfFromDate(parseDate(lastModified) ?? downloadedAtDate),
    downloaded: true,
  };
}
