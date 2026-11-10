// Fixtures for the ZIP and e-file reader tests: hand-built ZIP files and a stand-in for the IRS file
// server. Not part of the import itself.

import { crc32, METHOD_STORED, type ByteSource } from './zip';

export interface ZipFixtureFile {
  name: string;
  data: Uint8Array;
  method?: number;
  /** The bytes as they sit in the ZIP. Defaults to data, for a stored file. */
  stored?: Uint8Array;
  /** Replaces the CRC-32 the ZIP records. */
  crc?: number;
  /** Extra field bytes in the local header, which the central directory does not count. */
  localExtra?: Uint8Array;
}

export interface ZipFixtureOptions {
  /** Which values the ZIP64 records carry: every one, or only the local header offsets. */
  zip64?: 'all' | 'offset';
  comment?: string;
  /** The ZIP records offsets as if the file began this far in, to reach past 4 GB. */
  baseOffset?: number;
}

const MARKER_32 = 0xffffffff;
const MARKER_16 = 0xffff;

function u16(value: number): Buffer {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16LE(value);
  return bytes;
}

function u32(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

function u64(value: number): Buffer {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
}

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function buildZip(files: ZipFixtureFile[], options: ZipFixtureOptions = {}): Uint8Array {
  const { zip64, comment = '', baseOffset = 0 } = options;
  const body: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;

  for (const file of files) {
    const stored = Buffer.from(file.stored ?? file.data);
    const name = Buffer.from(file.name);
    const localExtra = Buffer.from(file.localExtra ?? new Uint8Array());
    const method = u16(file.method ?? METHOD_STORED);
    const crc = u32(file.crc ?? crc32(file.data));
    const flagsTimeDate = [u16(0), method, u16(0), u16(0), crc];
    const local = Buffer.concat([
      u32(0x04034b50),
      u16(45),
      ...flagsTimeDate,
      u32(stored.length),
      u32(file.data.length),
      u16(name.length),
      u16(localExtra.length),
      name,
      localExtra,
      stored,
    ]);

    const localOffset = at + baseOffset;
    const sizesInExtra = zip64 === 'all';
    const zip64Values = [
      ...(sizesInExtra ? [u64(file.data.length), u64(stored.length)] : []),
      ...(zip64 ? [u64(localOffset)] : []),
    ];
    const extra = zip64
      ? Buffer.concat([u16(0x0001), u16(zip64Values.length * 8), ...zip64Values])
      : Buffer.alloc(0);
    directory.push(
      Buffer.concat([
        u32(0x02014b50),
        u16(45),
        u16(45),
        ...flagsTimeDate,
        u32(sizesInExtra ? MARKER_32 : stored.length),
        u32(sizesInExtra ? MARKER_32 : file.data.length),
        u16(name.length),
        u16(extra.length),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(zip64 ? MARKER_32 : localOffset),
        name,
        extra,
      ]),
    );
    body.push(local);
    at += local.length;
  }

  const directoryBytes = Buffer.concat(directory);
  const directoryOffset = at + baseOffset;
  const commentBytes = Buffer.from(comment);
  const tail: Buffer[] = [];
  if (zip64) {
    const recordOffset = directoryOffset + directoryBytes.length;
    tail.push(
      u32(0x06064b50),
      u64(44),
      u16(45),
      u16(45),
      u32(0),
      u32(0),
      u64(files.length),
      u64(files.length),
      u64(directoryBytes.length),
      u64(directoryOffset),
      u32(0x07064b50),
      u32(0),
      u64(recordOffset),
      u32(1),
    );
  }
  tail.push(
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(zip64 ? MARKER_16 : files.length),
    u16(zip64 ? MARKER_16 : files.length),
    u32(zip64 ? MARKER_32 : directoryBytes.length),
    u32(zip64 ? MARKER_32 : directoryOffset),
    u16(commentBytes.length),
    commentBytes,
  );
  return Buffer.concat([...body, directoryBytes, ...tail]);
}

/** A ByteSource over bytes in memory. Bytes before baseOffset read as zeros. */
export function memorySource(bytes: Uint8Array, baseOffset = 0): ByteSource {
  return {
    size: async () => bytes.length + baseOffset,
    async read(offset, length) {
      const chunk = new Uint8Array(length);
      const start = Math.max(offset - baseOffset, 0);
      const end = Math.max(offset - baseOffset + length, 0);
      chunk.set(bytes.subarray(start, end), Math.max(baseOffset - offset, 0));
      return chunk;
    },
  };
}

export interface FakeFileServer {
  fetch: typeof globalThis.fetch;
  /** Every URL asked for, in order. */
  requests: string[];
}

/**
 * Serves byte ranges of the given files by URL. Any other URL answers the way the IRS does, with a
 * redirect to its 404 page, or with that page itself when the caller follows redirects.
 */
export function fakeFileServer(files: Record<string, Uint8Array>): FakeFileServer {
  const requests: string[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push(url);
    const file = files[url];
    if (!file) {
      return init?.redirect === 'manual'
        ? new Response(null, { status: 302, headers: { location: 'https://www.irs.gov/404' } })
        : new Response('<html>Not found</html>', { status: 200 });
    }
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('range') ?? '');
    if (!range) return new Response(file as BodyInit, { status: 200 });
    const start = Number(range[1]);
    const end = Math.min(Number(range[2]), file.length - 1);
    return new Response(file.subarray(start, end + 1) as BodyInit, {
      status: 206,
      headers: { 'content-range': `bytes ${start}-${end}/${file.length}` },
    });
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}
