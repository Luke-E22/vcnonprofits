import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  crc32,
  httpByteSource,
  METHOD_DEFLATE,
  METHOD_DEFLATE64,
  METHOD_STORED,
  readZipDirectory,
  readZipEntry,
} from './zip';
import { buildZip, fakeFileServer, memorySource, utf8 } from './zip-test-helpers';

const FIVE_GB = 5 * 1024 ** 3;
const NO_WAIT = { backoffMs: () => 0 };
const URL_A = 'https://files.example/a.zip';

const HELLO = utf8('hello from a stored file');
const PROSE = utf8('the same words and the same words and the same words again '.repeat(20));

/** A Deflate64 stream of one stored block, which is all these tests need of the format. */
function deflate64Stored(data: Uint8Array): Uint8Array {
  const length = data.length;
  return Uint8Array.from([
    1,
    length & 255,
    length >> 8,
    ~length & 255,
    (~length >> 8) & 255,
    ...data,
  ]);
}

async function readAll(zip: Uint8Array, name: string, baseOffset = 0): Promise<Uint8Array> {
  const source = memorySource(zip, baseOffset);
  const directory = await readZipDirectory(source);
  // zlib hands back a Buffer, which a test comparing bytes would count as a different type.
  return new Uint8Array(await readZipEntry(source, directory.get(name)!));
}

describe('crc32', () => {
  it('matches the published check value', () => {
    expect(crc32(utf8('123456789'))).toBe(0xcbf43926);
  });
});

describe('readZipDirectory', () => {
  it('lists a plain directory', async () => {
    const zip = buildZip([
      { name: 'a_public.xml', data: HELLO },
      { name: 'b_public.xml', data: PROSE, method: METHOD_DEFLATE, stored: deflateRawSync(PROSE) },
    ]);
    const directory = await readZipDirectory(memorySource(zip));
    expect([...directory.keys()]).toEqual(['a_public.xml', 'b_public.xml']);
    expect(directory.get('a_public.xml')).toEqual({
      name: 'a_public.xml',
      method: METHOD_STORED,
      compressedSize: HELLO.length,
      size: HELLO.length,
      crc32: crc32(HELLO),
      localHeaderOffset: 0,
    });
    const second = directory.get('b_public.xml')!;
    expect(second.method).toBe(METHOD_DEFLATE);
    expect(second.size).toBe(PROSE.length);
    expect(second.compressedSize).toBeLessThan(PROSE.length);
    expect(second.localHeaderOffset).toBeGreaterThan(0);
  });

  it('names a file without its folder and leaves folders out', async () => {
    const zip = buildZip([
      { name: 'batch/', data: new Uint8Array() },
      { name: 'batch/inner/c_public.xml', data: HELLO },
    ]);
    const directory = await readZipDirectory(memorySource(zip));
    expect([...directory.keys()]).toEqual(['c_public.xml']);
  });

  it('finds the end record behind a file comment', async () => {
    const zip = buildZip([{ name: 'a_public.xml', data: HELLO }], { comment: 'x'.repeat(1000) });
    expect((await readZipDirectory(memorySource(zip))).size).toBe(1);
  });

  it('reads a ZIP64 directory whose records hold every value', async () => {
    const zip = buildZip(
      [
        { name: 'a_public.xml', data: HELLO },
        { name: 'b_public.xml', data: PROSE },
      ],
      { zip64: 'all' },
    );
    const directory = await readZipDirectory(memorySource(zip));
    expect(directory.get('a_public.xml')).toMatchObject({
      size: HELLO.length,
      compressedSize: HELLO.length,
      localHeaderOffset: 0,
    });
    expect(directory.get('b_public.xml')).toMatchObject({ size: PROSE.length });
    expect(await readAll(zip, 'b_public.xml')).toEqual(PROSE);
  });

  it('reads a ZIP64 extra field that holds only the offset', async () => {
    const zip = buildZip(
      [
        { name: 'a_public.xml', data: HELLO },
        { name: 'b_public.xml', data: PROSE },
      ],
      { zip64: 'offset', baseOffset: FIVE_GB },
    );
    const entry = (await readZipDirectory(memorySource(zip, FIVE_GB))).get('a_public.xml')!;
    expect(entry.size).toBe(HELLO.length);
    expect(entry.compressedSize).toBe(HELLO.length);
    expect(entry.localHeaderOffset).toBe(FIVE_GB);
  });

  it('reaches a directory and a file past 4 GB', async () => {
    const zip = buildZip(
      [
        { name: 'a_public.xml', data: HELLO },
        { name: 'b_public.xml', data: PROSE },
      ],
      { zip64: 'all', baseOffset: FIVE_GB },
    );
    expect(await readAll(zip, 'b_public.xml', FIVE_GB)).toEqual(PROSE);
  });

  it('rejects a file that is not a ZIP', async () => {
    await expect(readZipDirectory(memorySource(utf8('not a zip at all')))).rejects.toThrow(
      /no end of central directory/,
    );
  });

  it('rejects a damaged directory', async () => {
    const zip = Uint8Array.from(buildZip([{ name: 'a_public.xml', data: HELLO }]));
    const directoryStart = new DataView(zip.buffer).getUint32(zip.length - 6, true);
    zip[directoryStart] = 0;
    await expect(readZipDirectory(memorySource(zip))).rejects.toThrow(/damaged at byte 0/);
  });

  it('rejects a ZIP64 end record with no locator in front of it', async () => {
    const zip = buildZip([{ name: 'a_public.xml', data: HELLO }], { zip64: 'all' });
    const withoutLocator = Uint8Array.from(zip);
    withoutLocator[withoutLocator.length - 22 - 20] = 0;
    await expect(readZipDirectory(memorySource(withoutLocator))).rejects.toThrow(/locator/);
  });
});

describe('readZipEntry', () => {
  it('reads a stored file', async () => {
    const zip = buildZip([{ name: 'a_public.xml', data: HELLO }]);
    expect(await readAll(zip, 'a_public.xml')).toEqual(HELLO);
  });

  it('reads a Deflate file', async () => {
    const zip = buildZip([
      { name: 'a_public.xml', data: PROSE, method: METHOD_DEFLATE, stored: deflateRawSync(PROSE) },
    ]);
    expect(await readAll(zip, 'a_public.xml')).toEqual(PROSE);
  });

  it('reads a Deflate64 file', async () => {
    const zip = buildZip([
      {
        name: 'a_public.xml',
        data: HELLO,
        method: METHOD_DEFLATE64,
        stored: deflate64Stored(HELLO),
      },
    ]);
    expect(await readAll(zip, 'a_public.xml')).toEqual(HELLO);
  });

  it('reads past a local header longer than the directory suggests', async () => {
    const zip = buildZip([
      { name: 'a_public.xml', data: HELLO, localExtra: new Uint8Array(4000) },
      { name: 'b_public.xml', data: PROSE },
    ]);
    expect(await readAll(zip, 'a_public.xml')).toEqual(HELLO);
    expect(await readAll(zip, 'b_public.xml')).toEqual(PROSE);
  });

  it('reads the last file in the ZIP without asking past the end', async () => {
    const zip = buildZip([{ name: 'a_public.xml', data: HELLO }]);
    const source = memorySource(zip);
    const read = vi.spyOn(source, 'read');
    const directory = await readZipDirectory(source);
    await readZipEntry(source, directory.get('a_public.xml')!);
    const [offset, length] = read.mock.lastCall!;
    expect(offset + length).toBeLessThanOrEqual(zip.length);
  });

  it('rejects a file whose CRC-32 does not match', async () => {
    const zip = buildZip([{ name: 'a_public.xml', data: HELLO, crc: 0x12345678 }]);
    await expect(readAll(zip, 'a_public.xml')).rejects.toThrow(/a_public.xml: CRC-32 does not/);
  });

  it('rejects a file shorter than the directory says', async () => {
    const zip = buildZip([
      { name: 'a_public.xml', data: HELLO, stored: HELLO.subarray(0, HELLO.length - 1) },
    ]);
    await expect(readAll(zip, 'a_public.xml')).rejects.toThrow(/expected \d+ bytes, got \d+/);
  });

  it('rejects a compression method it does not know', async () => {
    const zip = buildZip([{ name: 'a_public.xml', data: HELLO, method: 12 }]);
    await expect(readAll(zip, 'a_public.xml')).rejects.toThrow(/method 12 is not supported/);
  });

  it('rejects an entry whose offset does not point at a local header', async () => {
    const zip = buildZip([{ name: 'a_public.xml', data: HELLO }]);
    const source = memorySource(zip);
    const entry = (await readZipDirectory(source)).get('a_public.xml')!;
    await expect(readZipEntry(source, { ...entry, localHeaderOffset: 4 })).rejects.toThrow(
      /no local file header/,
    );
  });
});

describe('httpByteSource', () => {
  const FILE = utf8('0123456789');

  it('asks for exactly the bytes it was asked for', async () => {
    const server = fakeFileServer({ [URL_A]: FILE });
    const fetch = vi.fn(server.fetch);
    const source = httpByteSource(URL_A, { fetch });
    expect(new TextDecoder().decode(await source.read(2, 3))).toBe('234');
    const headers = new Headers(fetch.mock.calls[0][1]?.headers);
    expect(headers.get('range')).toBe('bytes=2-4');
  });

  it('learns the file size from the Content-Range header, with one request', async () => {
    const server = fakeFileServer({ [URL_A]: FILE });
    const source = httpByteSource(URL_A, { fetch: server.fetch });
    expect(await source.size()).toBe(10);
    expect(await source.size()).toBe(10);
    expect(server.requests).toHaveLength(1);
  });

  it('refuses a server that ignores Range, and stops the download', async () => {
    const cancel = vi.fn();
    const fetch = vi.fn(
      async () =>
        new Response(new ReadableStream({ cancel }), {
          status: 200,
        }),
    ) as unknown as typeof globalThis.fetch;
    const source = httpByteSource(URL_A, { fetch, retries: 0 });
    await expect(source.read(0, 4)).rejects.toThrow(/Expected a partial response.*got 200/);
    expect(cancel).toHaveBeenCalled();
  });

  it('refuses the page a missing file redirects to', async () => {
    const server = fakeFileServer({});
    const source = httpByteSource(URL_A, { fetch: server.fetch, retries: 0 });
    await expect(source.size()).rejects.toThrow(/Expected a partial response/);
  });

  it('retries a request that fails, then returns the bytes', async () => {
    const server = fakeFileServer({ [URL_A]: FILE });
    const fetch = vi
      .fn(server.fetch)
      .mockRejectedValueOnce(new Error('connection reset'))
      .mockResolvedValueOnce(new Response('busy', { status: 503 }));
    const source = httpByteSource(URL_A, { fetch, retries: 2, ...NO_WAIT });
    expect(new TextDecoder().decode(await source.read(0, 2))).toBe('01');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('gives up after the last retry with the last error', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('connection reset');
    }) as unknown as typeof globalThis.fetch;
    const source = httpByteSource(URL_A, { fetch, retries: 2, ...NO_WAIT });
    await expect(source.read(0, 2)).rejects.toThrow('connection reset');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('rejects a partial response of the wrong length', async () => {
    const fetch = vi.fn(
      async () => new Response('01', { status: 206, headers: { 'content-range': 'bytes 0-3/10' } }),
    ) as unknown as typeof globalThis.fetch;
    const source = httpByteSource(URL_A, { fetch, retries: 0 });
    await expect(source.read(0, 4)).rejects.toThrow(/Expected 4 bytes.*got 2/);
  });

  it('reads a ZIP end to end over ranges', async () => {
    const zip = buildZip([
      {
        name: 'a_public.xml',
        data: HELLO,
        method: METHOD_DEFLATE64,
        stored: deflate64Stored(HELLO),
      },
    ]);
    const server = fakeFileServer({ [URL_A]: zip });
    const source = httpByteSource(URL_A, { fetch: server.fetch });
    const directory = await readZipDirectory(source);
    expect(await readZipEntry(source, directory.get('a_public.xml')!)).toEqual(HELLO);
  });
});
