// Plain TrueType (sfnt) plumbing shared by the WOFF2 decoder (woff2.ts) and the variable font
// instancer (font-instance.ts): big-endian readers and writers, the simple glyph encoder, loca,
// and the table directory with its checksums. Pure; no file system or network.

/**
 * The tables that make a font variable. Dropping them leaves a static font drawn at the default
 * instance of every axis, which is what a renderer without variation support needs: satori's
 * OpenType reader throws on an fvar table.
 */
export const VARIATION_TABLES = ['fvar', 'gvar', 'avar', 'cvar', 'HVAR', 'VVAR', 'MVAR', 'STAT'];

/** A forward-only reader over a byte range. Every read checks its bounds. */
export class Reader {
  private offset: number;

  constructor(
    private readonly bytes: Uint8Array,
    start = 0,
    private readonly end = bytes.length,
  ) {
    this.offset = start;
  }

  get position(): number {
    return this.offset;
  }

  private need(count: number): void {
    if (this.offset + count > this.end) throw new Error('WOFF2: unexpected end of data');
  }

  u8(): number {
    this.need(1);
    return this.bytes[this.offset++];
  }

  u16(): number {
    this.need(2);
    const value = (this.bytes[this.offset] << 8) | this.bytes[this.offset + 1];
    this.offset += 2;
    return value;
  }

  i16(): number {
    const value = this.u16();
    return value & 0x8000 ? value - 0x10000 : value;
  }

  u32(): number {
    this.need(4);
    const b = this.bytes;
    const o = this.offset;
    this.offset += 4;
    return ((b[o] << 24) >>> 0) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);
  }

  bytesOf(count: number): Uint8Array {
    this.need(count);
    const slice = this.bytes.subarray(this.offset, this.offset + count);
    this.offset += count;
    return slice;
  }

  /** UIntBase128 (section 4.1): at most five bytes, no leading zero byte, fits in 32 bits. */
  base128(): number {
    let value = 0;
    for (let index = 0; index < 5; index += 1) {
      const byte = this.u8();
      if (index === 0 && byte === 0x80) throw new Error('WOFF2: UIntBase128 has a leading zero');
      if (value > 0x1ffffff) throw new Error('WOFF2: UIntBase128 overflows 32 bits');
      value = value * 128 + (byte & 0x7f);
      if ((byte & 0x80) === 0) return value;
    }
    throw new Error('WOFF2: UIntBase128 is longer than five bytes');
  }

  /** 255UInt16 (section 6.1.1). */
  u255(): number {
    const code = this.u8();
    if (code === 253) return this.u16();
    if (code === 255) return this.u8() + 253;
    if (code === 254) return this.u8() + 506;
    return code;
  }
}

/** A growable big-endian byte buffer. */
export class Writer {
  private buffer = new Uint8Array(1024);
  length = 0;

  private ensure(extra: number): void {
    if (this.length + extra <= this.buffer.length) return;
    let size = this.buffer.length * 2;
    while (size < this.length + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
  }

  u8(value: number): void {
    this.ensure(1);
    this.buffer[this.length++] = value & 0xff;
  }

  u16(value: number): void {
    this.ensure(2);
    this.buffer[this.length++] = (value >> 8) & 0xff;
    this.buffer[this.length++] = value & 0xff;
  }

  u32(value: number): void {
    this.ensure(4);
    this.buffer[this.length++] = (value >>> 24) & 0xff;
    this.buffer[this.length++] = (value >>> 16) & 0xff;
    this.buffer[this.length++] = (value >>> 8) & 0xff;
    this.buffer[this.length++] = value & 0xff;
  }

  bytes(values: Uint8Array): void {
    this.ensure(values.length);
    this.buffer.set(values, this.length);
    this.length += values.length;
  }

  padTo(multiple: number): void {
    while (this.length % multiple !== 0) this.u8(0);
  }

  result(): Uint8Array {
    return this.buffer.slice(0, this.length);
  }
}

export interface Point {
  x: number;
  y: number;
  onCurve: boolean;
}

/** The bytes of one simple glyph in the TrueType glyf format. */
export function writeSimpleGlyph(
  out: Writer,
  endPoints: number[],
  points: Point[],
  bbox: [number, number, number, number],
  instructions: Uint8Array,
  overlap: boolean,
): void {
  out.u16(endPoints.length);
  for (const value of bbox) out.u16(value & 0xffff);
  for (const end of endPoints) out.u16(end);
  out.u16(instructions.length);
  out.bytes(instructions);

  const flags: number[] = [];
  const xs = new Writer();
  const ys = new Writer();
  let lastX = 0;
  let lastY = 0;
  points.forEach((point, index) => {
    let flag = point.onCurve ? 0x01 : 0;
    if (index === 0 && overlap) flag |= 0x40; // OVERLAP_SIMPLE
    const dx = point.x - lastX;
    const dy = point.y - lastY;
    lastX = point.x;
    lastY = point.y;
    if (dx === 0) {
      flag |= 0x10; // x is the same as the previous point
    } else if (dx > -256 && dx < 256) {
      flag |= 0x02 | (dx > 0 ? 0x10 : 0); // one unsigned byte, sign in the flag
      xs.u8(Math.abs(dx));
    } else {
      xs.u16(dx & 0xffff);
    }
    if (dy === 0) {
      flag |= 0x20;
    } else if (dy > -256 && dy < 256) {
      flag |= 0x04 | (dy > 0 ? 0x20 : 0);
      ys.u8(Math.abs(dy));
    } else {
      ys.u16(dy & 0xffff);
    }
    flags.push(flag);
  });
  for (const flag of flags) out.u8(flag);
  out.bytes(xs.result());
  out.bytes(ys.result());
}

export function writeLoca(offsets: number[], longFormat: boolean): Uint8Array {
  const out = new Writer();
  for (const offset of offsets) {
    if (longFormat) out.u32(offset);
    else out.u16(offset / 2);
  }
  return out.result();
}

export function checksum(bytes: Uint8Array): number {
  let sum = 0;
  const padded = bytes.length + ((4 - (bytes.length % 4)) % 4);
  for (let index = 0; index < padded; index += 4) {
    const word =
      ((bytes[index] ?? 0) << 24) |
      ((bytes[index + 1] ?? 0) << 16) |
      ((bytes[index + 2] ?? 0) << 8) |
      (bytes[index + 3] ?? 0);
    sum = (sum + (word >>> 0)) >>> 0;
  }
  return sum;
}

export function tagBytes(tag: string): number {
  return (
    ((tag.charCodeAt(0) << 24) >>> 0) +
    ((tag.charCodeAt(1) << 16) | (tag.charCodeAt(2) << 8) | tag.charCodeAt(3))
  );
}

/** The tables of an sfnt by tag, and its version (flavor). Each table is a view into the input. */
export function readSfnt(font: Uint8Array): { flavor: number; tables: Map<string, Uint8Array> } {
  const header = new Reader(font);
  const flavor = header.u32();
  const numTables = header.u16();
  header.bytesOf(6); // searchRange, entrySelector, rangeShift
  const tables = new Map<string, Uint8Array>();
  for (let index = 0; index < numTables; index += 1) {
    const raw = header.bytesOf(4);
    const tag = String.fromCharCode(raw[0], raw[1], raw[2], raw[3]);
    header.u32(); // checksum
    const offset = header.u32();
    const length = header.u32();
    if (offset + length > font.length) throw new Error(`sfnt: table ${tag} overruns the font`);
    tables.set(tag, font.subarray(offset, offset + length));
  }
  return { flavor, tables };
}

/**
 * An sfnt from its tables: the offset table, the table records sorted by tag with their
 * checksums, each table on a 4-byte boundary, and head.checkSumAdjustment over the whole file.
 */
export function writeSfnt(flavor: number, tables: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const tags = [...tables.keys()].sort();
  const numOut = tags.length;
  let power = 1;
  let log = 0;
  while (power * 2 <= numOut) {
    power *= 2;
    log += 1;
  }
  const out = new Writer();
  out.u32(flavor);
  out.u16(numOut);
  out.u16(power * 16);
  out.u16(log);
  out.u16(numOut * 16 - power * 16);
  let offset = 12 + numOut * 16;
  const placed: Array<{ tag: string; offset: number; data: Uint8Array }> = [];
  for (const tag of tags) {
    let data = tables.get(tag) as Uint8Array;
    if (tag === 'head' && data.length >= 12) {
      // checkSumAdjustment is computed over the whole file below; it counts as zero here.
      data = new Uint8Array(data);
      data.set([0, 0, 0, 0], 8);
    }
    out.u32(tagBytes(tag));
    out.u32(checksum(data));
    out.u32(offset);
    out.u32(data.length);
    placed.push({ tag, offset, data });
    offset += data.length + ((4 - (data.length % 4)) % 4);
  }
  for (const table of placed) {
    out.bytes(table.data);
    out.padTo(4);
  }
  const font = out.result();
  const head = placed.find((table) => table.tag === 'head');
  if (head && head.data.length >= 12) {
    const adjustment = (0xb1b0afba - checksum(font)) >>> 0;
    font[head.offset + 8] = (adjustment >>> 24) & 0xff;
    font[head.offset + 9] = (adjustment >>> 16) & 0xff;
    font[head.offset + 10] = (adjustment >>> 8) & 0xff;
    font[head.offset + 11] = adjustment & 0xff;
  }
  return font;
}
