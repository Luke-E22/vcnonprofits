import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { inflateDeflate64 } from './inflate64';
import { crc32 } from './zip';

/** Header fields and extra bits go least significant bit first, Huffman codes the other way. */
class BitWriter {
  private readonly output: number[] = [];
  private current = 0;
  private used = 0;

  private bit(bit: number): void {
    this.current |= bit << this.used;
    this.used++;
    if (this.used === 8) this.align();
  }

  bits(value: number, count: number): this {
    for (let i = 0; i < count; i++) this.bit((value >>> i) & 1);
    return this;
  }

  code(code: number, length: number): this {
    for (let i = length - 1; i >= 0; i--) this.bit((code >>> i) & 1);
    return this;
  }

  align(): this {
    if (this.used > 0) this.output.push(this.current);
    this.current = 0;
    this.used = 0;
    return this;
  }

  raw(bytes: ArrayLike<number>): this {
    this.align();
    for (let i = 0; i < bytes.length; i++) this.output.push(bytes[i]);
    return this;
  }

  finish(): Uint8Array {
    this.align();
    return Uint8Array.from(this.output);
  }
}

const STORED = 0;
const FIXED = 1;
const DYNAMIC = 2;
const END_OF_BLOCK = 256;

function blockHeader(writer: BitWriter, type: number, final: boolean): BitWriter {
  return writer.bits(final ? 1 : 0, 1).bits(type, 2);
}

function storedBlock(writer: BitWriter, data: ArrayLike<number>, final: boolean): BitWriter {
  const length = data.length;
  return blockHeader(writer, STORED, final)
    .raw([length & 255, length >> 8, ~length & 255, (~length >> 8) & 255])
    .raw(data);
}

function fixedSymbol(writer: BitWriter, symbol: number): BitWriter {
  if (symbol <= 143) return writer.code(0b00110000 + symbol, 8);
  if (symbol <= 255) return writer.code(0b110010000 + symbol - 144, 9);
  if (symbol <= 279) return writer.code(symbol - 256, 7);
  return writer.code(0b11000000 + symbol - 280, 8);
}

function fixedLiterals(writer: BitWriter, text: string): BitWriter {
  for (let i = 0; i < text.length; i++) fixedSymbol(writer, text.charCodeAt(i));
  return writer;
}

/** The canonical code for each symbol that has a length, per RFC 1951 section 3.2.2. */
function canonicalCodes(lengths: number[]): Map<number, { code: number; length: number }> {
  const maxLength = Math.max(...lengths);
  const counts = new Array<number>(maxLength + 1).fill(0);
  for (const length of lengths) if (length > 0) counts[length]++;
  const next = new Array<number>(maxLength + 1).fill(0);
  let code = 0;
  for (let length = 1; length <= maxLength; length++) {
    code = (code + counts[length - 1]) << 1;
    next[length] = code;
  }
  const codes = new Map<number, { code: number; length: number }>();
  lengths.forEach((length, symbol) => {
    if (length > 0) codes.set(symbol, { code: next[length]++, length });
  });
  return codes;
}

function text(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

describe('inflateDeflate64 on hand-built streams', () => {
  it('copies a stored block', () => {
    const data = utf8('Ventura County nonprofits');
    const stream = storedBlock(new BitWriter(), data, true).finish();
    expect(text(inflateDeflate64(stream, data.length))).toBe('Ventura County nonprofits');
  });

  it('aligns to the next byte after a block header and carries on into the next block', () => {
    const writer = new BitWriter();
    storedBlock(writer, utf8('first '), false);
    fixedLiterals(blockHeader(writer, FIXED, false), 'second ');
    fixedSymbol(writer, END_OF_BLOCK);
    storedBlock(writer, utf8('third'), true);
    expect(text(inflateDeflate64(writer.finish(), 18))).toBe('first second third');
  });

  it('reads an empty stored block', () => {
    const stream = storedBlock(new BitWriter(), [], true).finish();
    expect(inflateDeflate64(stream, 0)).toHaveLength(0);
  });

  it('reads fixed Huffman literals, including the 9-bit ones', () => {
    const writer = blockHeader(new BitWriter(), FIXED, true);
    fixedSymbol(writer, 0x41);
    fixedSymbol(writer, 200);
    fixedSymbol(writer, 255);
    fixedSymbol(writer, END_OF_BLOCK);
    expect([...inflateDeflate64(writer.finish(), 3)]).toEqual([0x41, 200, 255]);
  });

  it('lets a match overlap the bytes it is writing', () => {
    const writer = fixedLiterals(blockHeader(new BitWriter(), FIXED, true), 'ab');
    fixedSymbol(writer, 260).code(1, 5); // length 6, distance 2
    fixedSymbol(writer, END_OF_BLOCK);
    expect(text(inflateDeflate64(writer.finish(), 8))).toBe('abababab');
  });

  it('reads the extra bits on a length and a distance code', () => {
    const writer = fixedLiterals(blockHeader(new BitWriter(), FIXED, true), 'abcdefgh');
    fixedSymbol(writer, 265).bits(1, 1); // length 11 + 1
    writer.code(4, 5).bits(1, 1); // distance 5 + 1
    fixedSymbol(writer, END_OF_BLOCK);
    expect(text(inflateDeflate64(writer.finish(), 20))).toBe('abcdefghcdefghcdefgh');
  });

  it('reads the top length code as 3 plus 16 extra bits, unlike plain Deflate', () => {
    const writer = fixedLiterals(blockHeader(new BitWriter(), FIXED, true), 'x');
    fixedSymbol(writer, 285).bits(40_000, 16);
    writer.code(0, 5); // distance 1
    fixedSymbol(writer, END_OF_BLOCK);
    const output = inflateDeflate64(writer.finish(), 40_004);
    expect(output.every((byte) => byte === 0x78)).toBe(true);
  });

  it('reaches back through the two distance codes that only Deflate64 has', () => {
    const data = new Uint8Array(60_000);
    for (let i = 0; i < data.length; i++) data[i] = (i * 31 + (i >> 8)) & 255;
    const writer = new BitWriter();
    storedBlock(writer, data, false);
    blockHeader(writer, FIXED, true);
    fixedSymbol(writer, 258); // length 4
    writer.code(30, 5).bits(5, 14); // distance 32769 + 5
    fixedSymbol(writer, 258);
    writer.code(31, 5).bits(9, 14); // distance 49153 + 9
    fixedSymbol(writer, END_OF_BLOCK);

    const output = inflateDeflate64(writer.finish(), 60_008);
    expect(output.subarray(0, 60_000)).toEqual(data);
    expect([...output.subarray(60_000, 60_004)]).toEqual([
      ...data.subarray(60_000 - 32_774, 60_000 - 32_774 + 4),
    ]);
    expect([...output.subarray(60_004, 60_008)]).toEqual([
      ...data.subarray(60_004 - 49_162, 60_004 - 49_162 + 4),
    ]);
  });

  it('reads a dynamic block and each of its run-length codes', () => {
    // The alphabet: A to H, end of block, length code 263 (length 9) and length code 285.
    const literalLengths = new Array<number>(286).fill(0);
    for (let symbol = 0x41; symbol <= 0x48; symbol++) literalLengths[symbol] = 4;
    literalLengths[END_OF_BLOCK] = 3;
    literalLengths[263] = 3;
    literalLengths[285] = 2;
    const distanceLengths = [1, 1];

    // Those 288 lengths as the header carries them: [code length symbol, extra value, extra bits].
    const tokens = [
      [18, 54, 7], // 65 zeros
      [4, 0, 0], // A
      [16, 3, 2], // B to G repeat it
      [4, 0, 0], // H
      [18, 127, 7], // 138 zeros
      [18, 34, 7], // 45 zeros
      [3, 0, 0], // end of block
      [17, 3, 3], // 6 zeros
      [3, 0, 0], // 263
      [18, 10, 7], // 21 zeros
      [2, 0, 0], // 285
      [1, 0, 0], // distance 0
      [1, 0, 0], // distance 1
    ];
    const headerLengths = new Array<number>(19).fill(0);
    headerLengths[18] = 2;
    for (const symbol of [1, 2, 3, 4, 16, 17]) headerLengths[symbol] = 3;
    const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
    const headerCodes = canonicalCodes(headerLengths);
    const literalCodes = canonicalCodes(literalLengths);
    const distanceCodes = canonicalCodes(distanceLengths);
    const literal = (writer: BitWriter, symbol: number) => {
      const { code, length } = literalCodes.get(symbol)!;
      return writer.code(code, length);
    };

    const writer = blockHeader(new BitWriter(), DYNAMIC, true);
    writer
      .bits(286 - 257, 5)
      .bits(2 - 1, 5)
      .bits(18 - 4, 4);
    for (const symbol of order.slice(0, 18)) writer.bits(headerLengths[symbol], 3);
    for (const [symbol, extra, extraBits] of tokens) {
      const { code, length } = headerCodes.get(symbol)!;
      writer.code(code, length).bits(extra, extraBits);
    }

    for (const char of 'ABC') literal(writer, char.charCodeAt(0));
    literal(writer, 263); // length 9
    writer.code(distanceCodes.get(1)!.code, 1); // distance 2
    literal(writer, 285).bits(1000, 16); // length 1003
    writer.code(distanceCodes.get(0)!.code, 1); // distance 1
    literal(writer, 0x48);
    literal(writer, END_OF_BLOCK);

    const expected = `ABCBCBCBCBCB${'B'.repeat(1003)}H`;
    expect(text(inflateDeflate64(writer.finish(), expected.length))).toBe(expected);
  });

  it('reads the dynamic blocks zlib writes, which share the format below the top codes', () => {
    const words = 'food shelter youth arts river county health school trail music care'.split(' ');
    let seed = 7;
    let prose = '';
    for (let i = 0; i < 4000; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      prose += `${words[seed % words.length]} `;
    }
    const data = utf8(prose);
    const compressed = deflateRawSync(data, { level: 9 });
    expect((compressed[0] >> 1) & 3).toBe(DYNAMIC);
    expect(inflateDeflate64(compressed, data.length)).toEqual(data);
  });
});

describe('inflateDeflate64 on damaged streams', () => {
  it('rejects input that ends early', () => {
    const stream = storedBlock(new BitWriter(), utf8('hello'), true).finish();
    expect(() => inflateDeflate64(stream.subarray(0, 7), 5)).toThrow(/ran out of input/);
    expect(() => inflateDeflate64(new Uint8Array(), 5)).toThrow(/ran out of input/);
  });

  it('rejects a stored block whose length check is wrong', () => {
    const stream = Uint8Array.from([1, 5, 0, 0, 0, 104, 101, 108, 108, 111]);
    expect(() => inflateDeflate64(stream, 5)).toThrow(/stored block length/);
  });

  it('rejects the reserved block type', () => {
    expect(() => inflateDeflate64(Uint8Array.from([0b111]), 0)).toThrow(/invalid block type/);
  });

  it('rejects output that does not match the size the ZIP recorded', () => {
    const stream = storedBlock(new BitWriter(), utf8('hello'), true).finish();
    expect(() => inflateDeflate64(stream, 4)).toThrow(/longer than expected/);
    expect(() => inflateDeflate64(stream, 6)).toThrow(/shorter than expected/);
  });

  it('rejects a match that reaches before the start of the output', () => {
    const writer = fixedLiterals(blockHeader(new BitWriter(), FIXED, true), 'a');
    fixedSymbol(writer, 257).code(1, 5); // length 3, distance 2
    expect(() => inflateDeflate64(writer.finish(), 4)).toThrow(/before the start/);
  });

  it('rejects the two length symbols that no block may use', () => {
    const writer = blockHeader(new BitWriter(), FIXED, true);
    fixedSymbol(writer, 286);
    expect(() => inflateDeflate64(writer.finish(), 4)).toThrow(/invalid length code/);
  });
});

// One real entry as the IRS stored it: Form 990-T return 202601149339300515 in 2026_TEOS_XML_05A,
// the smallest of the 84,172 in that batch.
const REAL_ENTRY = {
  size: 2601,
  crc32: 0xea39bdcc,
  compressedSize: 906,
  base64: [
    'nVXNkuI2EL6nKu/g4pAbY8n8DBDjLX4TpyYzk8G7tbM3YTegipEoSQZmXy2HPFJeIZIxtjFmamqrONDf193qlro/',
    '//fPv+6n4za29iAk5WzYwHeoYQELeUTZethI1KrZa3zyfv7JfQGVCGZpbyaHjY1Su4FtHw6HOyrk3ZrvbVjRGBon',
    'h8FR0gunQ+uOi7XtIITtr38+LMINbEmTMqkIC3WUSLN/OZfhIKez75padKKBTL0feEhUyt48XNdpWVmlvwOJQFhL',
    'yoh4GylFws0WmJowNWygk2fuG0hPn9htonbTaQfYGeD2APea6H6AkGvnPllMQI7PICiPZiyaKhPZaWKn2cKuXaEu',
    'D3nbwSTy+n0U5DlPUDXvGNaUnTMjrH+lzGcyC5rrvkVmaHPmP3r3baff66OuLt2YOTdOJGUg5SPZQo5W8Af9DwdH',
    '5c0FBRZJi6+sB7oURJvS+oVsd79aIxFu6B5SLvjq2rXx7+R3DD8dj6wAjkRm6d+qyec8YVH64NcnOOUTLun6diec',
    'KcHjtLEXf3YZUiLz4M+LURQJ7VBuJIPyHrGDsDUW5DuXrl0lS3ETqt4et94okYrqbjKz5LBQRMFouRSwp2nLeijM',
    'zdbhpbBv/rMG7nv3WA/IySgupdqBa5dHJb+dp9WKhiB+E7siVg+a5EyX+AcHa07N+gnXztGKX0BVDKbjQACRiSh8',
    'cyaPWNA1I3ry4TTd2cbpRkv4udybFZpFeRXpdqR78VpqisZRsMgWp9VEXQvhAUYD3P9mEp7YVCTsskqUdWNKFLEi',
    'Hia5WuBcLfyXhVnfnPajYSPDGpbkK3UgAgzodJDj9FvtAs2k7THZltStuJgnsSaMfk8fuYOwzyKq1Y5fvEutm6fH',
    'pAa9HRMa0TGPErauInOuGKOPFOaOOf/7C4kTGEkJSs6eXkdb5bWcntPVj1vP3mo9nHCx4yI16/urehTTlSwljagW',
    'k4rHisQS9JTd4i8akT6b6Ad7Wk1BERqXr/KDi3FDP35cQT6gIT+sIu/rSJ2SpOjzhjPQ0+x1sNPutjpt87nJwWJ+',
    '3rtRd7GDkOrtnkKUhKYyMxgYmY9uLZUHBlyRuCbqGr8M+TwOfIOeXc924UWOZBlDaT7O7rVEHjfnArSGjcJQf7aU',
    '/CsBWRm+dzyqWQKhX/l2iiu6XP3sCNud8pkC/WKqKP4aP+tsJmAXsmhEUANn0/sf',
  ].join(''),
};

describe('inflateDeflate64 on a real IRS entry', () => {
  it('reproduces the size and CRC-32 the IRS recorded', () => {
    const compressed = new Uint8Array(Buffer.from(REAL_ENTRY.base64, 'base64'));
    expect(compressed).toHaveLength(REAL_ENTRY.compressedSize);
    const output = inflateDeflate64(compressed, REAL_ENTRY.size);
    expect(output).toHaveLength(REAL_ENTRY.size);
    expect(crc32(output)).toBe(REAL_ENTRY.crc32);
    expect(text(output)).toContain('<ReturnTypeCd>990T</ReturnTypeCd>');
  });
});
