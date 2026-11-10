// Read single files out of an IRS e-file batch without downloading the batch. A batch is a ZIP of
// up to 100,000 returns and hundreds of megabytes, and we want a few dozen of them, so this reads the
// ZIP directory from the end of the file and then fetches each return by byte range. It handles the
// ZIP64 directory the IRS batches use and the two compression methods they contain.

import { inflateRawSync } from 'node:zlib';
import { inflateDeflate64 } from './inflate64';

/** Anything that can hand back a slice of a ZIP file: a file on disk, or HTTP range requests. */
export interface ByteSource {
  size(): Promise<number>;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  crc32: number;
  localHeaderOffset: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const EOCD_SIZE = 22;
const ZIP64_LOCATOR_SIZE = 20;
const ZIP64_EOCD_SIZE = 56;
const CENTRAL_HEADER_SIZE = 46;
const LOCAL_HEADER_SIZE = 30;
const MAX_COMMENT_SIZE = 65_535;
const ZIP64_EXTRA_ID = 0x0001;
const MARKER_32 = 0xffffffff;
const MARKER_16 = 0xffff;
/** Room read past the name and extra field a central record reports, for a longer local header. */
const LOCAL_HEADER_SLACK = 512;

export const METHOD_STORED = 0;
export const METHOD_DEFLATE = 8;
export const METHOD_DEFLATE64 = 9;

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function u64(data: DataView, at: number): number {
  const value = data.getBigUint64(at, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('ZIP offset is too large');
  return Number(value);
}

/** Where the central directory sits and how long it is, from the records at the end of the file. */
async function locateDirectory(source: ByteSource): Promise<{ offset: number; length: number }> {
  const size = await source.size();
  const tailLength = Math.min(size, EOCD_SIZE + MAX_COMMENT_SIZE);
  const tailStart = size - tailLength;
  const tail = await source.read(tailStart, tailLength);
  const data = view(tail);

  let eocd = -1;
  for (let i = tail.length - EOCD_SIZE; i >= 0; i--) {
    if (data.getUint32(i, true) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a ZIP file: no end of central directory record');

  const entries = data.getUint16(eocd + 10, true);
  const length = data.getUint32(eocd + 12, true);
  const offset = data.getUint32(eocd + 16, true);
  if (entries !== MARKER_16 && length !== MARKER_32 && offset !== MARKER_32) {
    return { offset, length };
  }

  const locator = eocd - ZIP64_LOCATOR_SIZE;
  if (locator < 0 || data.getUint32(locator, true) !== ZIP64_LOCATOR_SIGNATURE) {
    throw new Error('ZIP64 end of central directory locator is missing');
  }
  const recordOffset = u64(data, locator + 8);
  const record = view(await source.read(recordOffset, ZIP64_EOCD_SIZE));
  if (record.getUint32(0, true) !== ZIP64_EOCD_SIGNATURE) {
    throw new Error('ZIP64 end of central directory record is missing');
  }
  return { length: u64(record, 40), offset: u64(record, 48) };
}

/** Pull the 64-bit values a central record marked as too large for its 32-bit fields. */
function readZip64Extra(
  data: DataView,
  start: number,
  length: number,
  entry: Pick<ZipEntry, 'size' | 'compressedSize' | 'localHeaderOffset'>,
): void {
  let at = start;
  const end = start + length;
  while (at + 4 <= end) {
    const id = data.getUint16(at, true);
    const fieldLength = data.getUint16(at + 2, true);
    if (id === ZIP64_EXTRA_ID) {
      let cursor = at + 4;
      if (entry.size === MARKER_32) {
        entry.size = u64(data, cursor);
        cursor += 8;
      }
      if (entry.compressedSize === MARKER_32) {
        entry.compressedSize = u64(data, cursor);
        cursor += 8;
      }
      if (entry.localHeaderOffset === MARKER_32) entry.localHeaderOffset = u64(data, cursor);
      return;
    }
    at += 4 + fieldLength;
  }
}

/** Every file in the ZIP, by its name with any folder removed. */
export async function readZipDirectory(source: ByteSource): Promise<Map<string, ZipEntry>> {
  const { offset, length } = await locateDirectory(source);
  const directory = await source.read(offset, length);
  const data = view(directory);
  const decoder = new TextDecoder();
  const entries = new Map<string, ZipEntry>();
  let at = 0;
  while (at + CENTRAL_HEADER_SIZE <= directory.length) {
    if (data.getUint32(at, true) !== CENTRAL_HEADER_SIGNATURE) {
      throw new Error(`ZIP central directory is damaged at byte ${at}`);
    }
    const nameLength = data.getUint16(at + 28, true);
    const extraLength = data.getUint16(at + 30, true);
    const commentLength = data.getUint16(at + 32, true);
    const nameStart = at + CENTRAL_HEADER_SIZE;
    const fullName = decoder.decode(directory.subarray(nameStart, nameStart + nameLength));
    const entry: ZipEntry = {
      name: fullName.slice(fullName.lastIndexOf('/') + 1),
      method: data.getUint16(at + 10, true),
      crc32: data.getUint32(at + 16, true),
      compressedSize: data.getUint32(at + 20, true),
      size: data.getUint32(at + 24, true),
      localHeaderOffset: data.getUint32(at + 42, true),
    };
    readZip64Extra(data, nameStart + nameLength, extraLength, entry);
    if (entry.name !== '') entries.set(entry.name, entry);
    at = nameStart + nameLength + extraLength + commentLength;
  }
  return entries;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function decompress(entry: ZipEntry, compressed: Uint8Array): Uint8Array {
  switch (entry.method) {
    case METHOD_STORED:
      return compressed;
    case METHOD_DEFLATE:
      return inflateRawSync(compressed);
    case METHOD_DEFLATE64:
      return inflateDeflate64(compressed, entry.size);
    default:
      throw new Error(`${entry.name}: ZIP compression method ${entry.method} is not supported`);
  }
}

/** One file's contents, checked against the size and CRC-32 the ZIP directory recorded. */
export async function readZipEntry(source: ByteSource, entry: ZipEntry): Promise<Uint8Array> {
  const span = LOCAL_HEADER_SIZE + LOCAL_HEADER_SLACK + entry.compressedSize;
  const fileSize = await source.size();
  let chunk = await source.read(
    entry.localHeaderOffset,
    Math.min(span, fileSize - entry.localHeaderOffset),
  );
  const data = view(chunk);
  if (data.getUint32(0, true) !== LOCAL_HEADER_SIGNATURE) {
    throw new Error(`${entry.name}: no local file header at its recorded offset`);
  }
  const start = LOCAL_HEADER_SIZE + data.getUint16(26, true) + data.getUint16(28, true);
  if (start + entry.compressedSize > chunk.length) {
    chunk = await source.read(entry.localHeaderOffset + start, entry.compressedSize);
    return checked(entry, decompress(entry, chunk));
  }
  return checked(entry, decompress(entry, chunk.subarray(start, start + entry.compressedSize)));
}

function checked(entry: ZipEntry, bytes: Uint8Array): Uint8Array {
  if (bytes.length !== entry.size) {
    throw new Error(`${entry.name}: expected ${entry.size} bytes, got ${bytes.length}`);
  }
  if (crc32(bytes) !== entry.crc32) throw new Error(`${entry.name}: CRC-32 does not match`);
  return bytes;
}

export interface HttpByteSourceOptions {
  fetch?: typeof globalThis.fetch;
  /** Per request. A batch directory can be several megabytes. */
  timeoutMs?: number;
  retries?: number;
  /** Wait before retry n (1-based). Tests pass zero. */
  backoffMs?: (attempt: number) => number;
}

const DEFAULT_HTTP_TIMEOUT_MS = 120_000;
const DEFAULT_HTTP_RETRIES = 4;

/** A ByteSource over HTTP range requests. A server that ignores Range is an error, not a download. */
export function httpByteSource(url: string, options: HttpByteSourceOptions = {}): ByteSource {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  const retries = options.retries ?? DEFAULT_HTTP_RETRIES;
  const backoffMs = options.backoffMs ?? ((attempt: number) => 1000 * 2 ** (attempt - 1));
  let total: number | null = null;

  async function range(offset: number, length: number): Promise<Uint8Array> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await new Promise((done) => setTimeout(done, backoffMs(attempt)));
      try {
        const response = await fetchImpl(url, {
          headers: { Range: `bytes=${offset}-${offset + length - 1}` },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.status !== 206) {
          await response.body?.cancel();
          throw new Error(`Expected a partial response from ${url}, got ${response.status}`);
        }
        const contentRange = response.headers.get('content-range') ?? '';
        const match = /\/(\d+)$/.exec(contentRange);
        if (match?.[1]) total = Number(match[1]);
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length !== length) {
          throw new Error(`Expected ${length} bytes from ${url}, got ${bytes.length}`);
        }
        return bytes;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  return {
    async size() {
      if (total === null) await range(0, 1);
      return total as number;
    },
    read: range,
  };
}
