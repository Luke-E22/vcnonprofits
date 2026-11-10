// Get one filed return as XML: from a folder of saved returns when it is there, otherwise out of its
// IRS batch by byte range. The index is not always right about the batch, so a lookup that misses
// goes on to the batch's other spelling and its sibling files.

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { EFILE_XML_ROOT } from './filing-index';
import type { FilingRef } from './types';
import {
  httpByteSource,
  readZipDirectory,
  readZipEntry,
  type ByteSource,
  type ZipEntry,
} from './zip';

const SIBLING_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const FIRST_RETRY_MS = 1000;

interface OpenBatch {
  source: ByteSource;
  directory: Map<string, ZipEntry>;
}

function batchNames(batchId: string): string[] {
  const stem = batchId.slice(0, -1);
  const letter = batchId.slice(-1);
  if (!/[a-z]/i.test(letter)) return [batchId];
  return [
    ...new Set([
      batchId,
      stem + letter.toUpperCase(),
      ...SIBLING_LETTERS.map((sibling) => stem + sibling),
    ]),
  ];
}

/** The answers to a batch name that does not exist, whether or not its redirect gets followed. */
function meansNoSuchBatch(status: number): boolean {
  return status === 200 || status === 404 || status === 410 || (status >= 300 && status < 400);
}

export class EfileReader {
  private readonly cacheDir: string | null;
  private readonly fetchImpl: typeof globalThis.fetch;
  // A directory is several megabytes and most reads share a batch with another read, so each is
  // fetched once and kept for the life of the reader, which is one import run. Null is a batch the
  // IRS says does not exist.
  private readonly batches = new Map<string, Promise<OpenBatch | null>>();

  constructor(options: { cacheDir: string | null; fetch?: typeof globalThis.fetch }) {
    this.cacheDir = options.cacheDir;
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  }

  /**
   * The return's XML, from the disk cache when present, otherwise by byte range. Tries the sibling
   * batches.
   */
  async read(ref: FilingRef): Promise<string> {
    // The id names a file on disk and it came from a downloaded CSV.
    if (!/^\d+$/.test(ref.objectId)) throw new Error(`Not an IRS object id: ${ref.objectId}`);
    const bytes = (await this.readCache(ref.objectId)) ?? (await this.download(ref));
    return new TextDecoder().decode(bytes);
  }

  private cachePath(objectId: string): string | null {
    return this.cacheDir === null ? null : path.join(this.cacheDir, `${objectId}.xml`);
  }

  private async readCache(objectId: string): Promise<Uint8Array | null> {
    const file = this.cachePath(objectId);
    if (file === null) return null;
    const bytes = await readFile(file).catch(() => null);
    return bytes && bytes.length > 0 ? bytes : null;
  }

  private async download(ref: FilingRef): Promise<Uint8Array> {
    const entryName = `${ref.objectId}_public.xml`;
    for (const name of batchNames(ref.batchId)) {
      const batch = await this.openBatch(`${EFILE_XML_ROOT}/${ref.indexYear}/${name}.zip`);
      const entry = batch?.directory.get(entryName);
      if (batch && entry) {
        const bytes = await readZipEntry(batch.source, entry);
        await this.writeCache(ref.objectId, bytes);
        return bytes;
      }
    }
    throw new Error(`Return ${ref.objectId} is not in batch ${ref.batchId} or its siblings`);
  }

  private openBatch(url: string): Promise<OpenBatch | null> {
    let batch = this.batches.get(url);
    if (!batch) {
      batch = this.open(url);
      this.batches.set(url, batch);
      // Keep answers, not failures: a request that failed may work on the next read.
      batch.catch(() => this.batches.delete(url));
    }
    return batch;
  }

  private async open(url: string): Promise<OpenBatch | null> {
    let opening = true;
    let missing = false;
    const source = httpByteSource(url, {
      // httpByteSource retries every failure, which is right for a dropped connection and a waste
      // of 15 seconds on a name that does not exist, so a definite answer ends the retries.
      backoffMs: (attempt) => (missing ? 0 : FIRST_RETRY_MS * 2 ** (attempt - 1)),
      fetch: async (input, init) => {
        if (missing) throw new Error(`No such batch: ${url}`);
        // The IRS sends a missing name to its 404 page, and that redirect is all we need to see.
        const response = await this.fetchImpl(input, { ...init, redirect: 'manual' });
        // Only while opening: this source lasts the whole run, and once its directory has been
        // read a bad answer is one failed request, retried like any other.
        if (opening) missing = meansNoSuchBatch(response.status);
        return response;
      },
    });
    try {
      return { source, directory: await readZipDirectory(source) };
    } catch (error) {
      if (missing) return null;
      throw error;
    } finally {
      opening = false;
    }
  }

  private async writeCache(objectId: string, bytes: Uint8Array): Promise<void> {
    const file = this.cachePath(objectId);
    if (file === null) return;
    // Through a temporary name, so a run that dies part way cannot leave half a return for a later
    // run to trust.
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(temporary, bytes);
      await rename(temporary, file);
    } catch {
      // The return is already in hand. A cache we cannot write only costs a download next time.
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }
}
