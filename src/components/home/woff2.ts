// A WOFF2 to TrueType decoder for the Open Graph image renderer (og.tsx). next/og draws text with
// satori, which reads TrueType, OpenType and WOFF but not WOFF2, and the site ships Newsreader
// only as public/fonts/Newsreader-Variable.woff2 (BRAND.md: load only the two variable files).
// This follows the W3C WOFF2 recommendation (https://www.w3.org/TR/WOFF2/): Brotli-decompress the
// table data, rebuild the transformed glyf and loca tables (section 5.1), and write a plain sfnt.
// It supports single fonts with TrueType outlines, which is what the site ships; a font
// collection or a transformed hmtx table is refused with an error rather than decoded wrongly.
// Node only: it uses node:zlib for Brotli.

import { brotliDecompressSync } from 'node:zlib';

import { Reader, Writer, writeLoca, writeSfnt, writeSimpleGlyph, type Point } from './sfnt';

export { VARIATION_TABLES } from './sfnt';

const WOFF2_SIGNATURE = 0x774f4632; // 'wOF2'
const TTC_FLAVOR = 0x74746366; // 'ttcf'
const HEADER_SIZE = 48;

// Section 4.1: the tag behind each known-table index in a directory entry's flags byte.
const KNOWN_TAGS = [
  'cmap',
  'head',
  'hhea',
  'hmtx',
  'maxp',
  'name',
  'OS/2',
  'post',
  'cvt ',
  'fpgm',
  'glyf',
  'loca',
  'prep',
  'CFF ',
  'VORG',
  'EBDT',
  'EBLC',
  'gasp',
  'hdmx',
  'kern',
  'LTSH',
  'PCLT',
  'VDMX',
  'vhea',
  'vmtx',
  'BASE',
  'GDEF',
  'GPOS',
  'GSUB',
  'EBSC',
  'JSTF',
  'MATH',
  'CBDT',
  'CBLC',
  'COLR',
  'CPAL',
  'SVG ',
  'sbix',
  'acnt',
  'avar',
  'bdat',
  'bloc',
  'bsln',
  'cvar',
  'fdsc',
  'feat',
  'fmtx',
  'fvar',
  'gvar',
  'hsty',
  'just',
  'lcar',
  'mort',
  'morx',
  'opbd',
  'prop',
  'trak',
  'Zapf',
  'Silf',
  'Glat',
  'Gloc',
  'Feat',
  'Sill',
] as const;

interface TableEntry {
  tag: string;
  transformVersion: number;
  origLength: number;
  /** The length of the table in the decompressed stream. */
  streamLength: number;
  transformed: boolean;
}

function readDirectory(reader: Reader, numTables: number): TableEntry[] {
  const entries: TableEntry[] = [];
  for (let index = 0; index < numTables; index += 1) {
    const flags = reader.u8();
    const tagIndex = flags & 0x3f;
    const transformVersion = flags >> 6;
    let tag: string;
    if (tagIndex === 63) {
      const raw = reader.bytesOf(4);
      tag = String.fromCharCode(raw[0], raw[1], raw[2], raw[3]);
    } else {
      tag = KNOWN_TAGS[tagIndex];
    }
    const origLength = reader.base128();
    // glyf and loca use version 3 for the null transform; every other table uses version 0.
    const transformed =
      tag === 'glyf' || tag === 'loca' ? transformVersion !== 3 : transformVersion !== 0;
    const streamLength = transformed ? reader.base128() : origLength;
    entries.push({ tag, transformVersion, origLength, streamLength, transformed });
  }
  return entries;
}

/** Section 5.2: one point's coordinate deltas from its flag byte and the glyph stream. */
function readTriplet(flag: number, glyphs: Reader): { dx: number; dy: number } {
  const withSign = (bit: number, value: number) => (bit & 1 ? value : -value);
  if (flag < 10) {
    return { dx: 0, dy: withSign(flag, ((flag & 14) << 7) + glyphs.u8()) };
  }
  if (flag < 20) {
    return { dx: withSign(flag, (((flag - 10) & 14) << 7) + glyphs.u8()), dy: 0 };
  }
  if (flag < 84) {
    const b0 = flag - 20;
    const b1 = glyphs.u8();
    return {
      dx: withSign(flag, 1 + (b0 & 0x30) + (b1 >> 4)),
      dy: withSign(flag >> 1, 1 + ((b0 & 0x0c) << 2) + (b1 & 0x0f)),
    };
  }
  if (flag < 120) {
    const b0 = flag - 84;
    const b1 = glyphs.u8();
    const b2 = glyphs.u8();
    return {
      dx: withSign(flag, 1 + (Math.floor(b0 / 12) << 8) + b1),
      dy: withSign(flag >> 1, 1 + (((b0 % 12) >> 2) << 8) + b2),
    };
  }
  if (flag < 124) {
    const b1 = glyphs.u8();
    const b2 = glyphs.u8();
    const b3 = glyphs.u8();
    return {
      dx: withSign(flag, (b1 << 4) + (b2 >> 4)),
      dy: withSign(flag >> 1, ((b2 & 0x0f) << 8) + b3),
    };
  }
  const b1 = glyphs.u8();
  const b2 = glyphs.u8();
  const b3 = glyphs.u8();
  const b4 = glyphs.u8();
  return { dx: withSign(flag, (b1 << 8) + b2), dy: withSign(flag >> 1, (b3 << 8) + b4) };
}

/** The length of one composite glyph's component records, and whether it carries instructions. */
function compositeLength(composites: Reader): { length: number; hasInstructions: boolean } {
  const start = composites.position;
  let hasInstructions = false;
  let flags: number;
  do {
    flags = composites.u16();
    composites.u16(); // glyph index
    let argBytes = flags & 0x0001 ? 4 : 2; // ARG_1_AND_2_ARE_WORDS
    if (flags & 0x0008)
      argBytes += 2; // WE_HAVE_A_SCALE
    else if (flags & 0x0040)
      argBytes += 4; // WE_HAVE_AN_X_AND_Y_SCALE
    else if (flags & 0x0080) argBytes += 8; // WE_HAVE_A_TWO_BY_TWO
    composites.bytesOf(argBytes);
    if (flags & 0x0100) hasInstructions = true; // WE_HAVE_INSTRUCTIONS
  } while (flags & 0x0020); // MORE_COMPONENTS
  return { length: composites.position - start, hasInstructions };
}

/** Section 5.1: rebuild glyf and the loca offsets from the transformed glyf table. */
function reconstructGlyf(table: Uint8Array): { glyf: Uint8Array; offsets: number[] } {
  const header = new Reader(table);
  header.u16(); // reserved
  const optionFlags = header.u16();
  const numGlyphs = header.u16();
  header.u16(); // indexFormat: loca is rewritten below in whichever format fits
  const sizes = [
    header.u32(), // nContourStream
    header.u32(), // nPointsStream
    header.u32(), // flagStream
    header.u32(), // glyphStream
    header.u32(), // compositeStream
    header.u32(), // bboxStream
    header.u32(), // instructionStream
  ];
  let cursor = header.position;
  const streams = sizes.map((size) => {
    const reader = new Reader(table, cursor, cursor + size);
    cursor += size;
    if (cursor > table.length) throw new Error('WOFF2: glyf streams overrun the table');
    return reader;
  });
  const [contours, pointCounts, flagStream, glyphs, composites, bboxes, instructions] = streams;
  const overlapBitmap =
    optionFlags & 1 ? table.subarray(cursor, cursor + ((numGlyphs + 7) >> 3)) : null;

  const bboxBitmapLength = ((numGlyphs + 31) >> 5) << 2;
  const bboxBitmap = bboxes.bytesOf(bboxBitmapLength);
  const hasBbox = (glyph: number) => (bboxBitmap[glyph >> 3] & (0x80 >> (glyph & 7))) !== 0;
  const readBbox = (): [number, number, number, number] => [
    bboxes.i16(),
    bboxes.i16(),
    bboxes.i16(),
    bboxes.i16(),
  ];

  const out = new Writer();
  const offsets: number[] = [];
  for (let glyph = 0; glyph < numGlyphs; glyph += 1) {
    offsets.push(out.length);
    const nContours = contours.i16();

    if (nContours === 0) {
      if (hasBbox(glyph)) throw new Error('WOFF2: an empty glyph has a bounding box');
      continue;
    }

    if (nContours === -1) {
      if (!hasBbox(glyph)) throw new Error('WOFF2: a composite glyph has no bounding box');
      const bbox = readBbox();
      const start = composites.position;
      const { length, hasInstructions } = compositeLength(composites);
      const body = table.subarray(start, start + length);
      out.u16(0xffff);
      for (const value of bbox) out.u16(value & 0xffff);
      out.bytes(body);
      if (hasInstructions) {
        const instructionLength = glyphs.u255();
        out.u16(instructionLength);
        out.bytes(instructions.bytesOf(instructionLength));
      }
      out.padTo(4);
      continue;
    }

    if (nContours < 0) throw new Error('WOFF2: invalid contour count');

    const endPoints: number[] = [];
    let total = 0;
    for (let contour = 0; contour < nContours; contour += 1) {
      total += pointCounts.u255();
      endPoints.push(total - 1);
    }
    const points: Point[] = [];
    let x = 0;
    let y = 0;
    for (let index = 0; index < total; index += 1) {
      const flag = flagStream.u8();
      const { dx, dy } = readTriplet(flag & 0x7f, glyphs);
      x += dx;
      y += dy;
      points.push({ x, y, onCurve: (flag & 0x80) === 0 });
    }
    const instructionLength = glyphs.u255();
    const glyphInstructions = instructions.bytesOf(instructionLength);
    let bbox: [number, number, number, number];
    if (hasBbox(glyph)) {
      bbox = readBbox();
    } else {
      bbox = [Infinity, Infinity, -Infinity, -Infinity];
      for (const point of points) {
        bbox = [
          Math.min(bbox[0], point.x),
          Math.min(bbox[1], point.y),
          Math.max(bbox[2], point.x),
          Math.max(bbox[3], point.y),
        ];
      }
      if (points.length === 0) bbox = [0, 0, 0, 0];
    }
    const overlap = overlapBitmap
      ? (overlapBitmap[glyph >> 3] & (0x80 >> (glyph & 7))) !== 0
      : false;
    writeSimpleGlyph(out, endPoints, points, bbox, glyphInstructions, overlap);
    out.padTo(4);
  }
  offsets.push(out.length);
  return { glyf: out.result(), offsets };
}

export interface DecodeWoff2Options {
  /** Tables to leave out of the output, such as VARIATION_TABLES. */
  omitTables?: readonly string[];
}

/** True when the bytes start with the WOFF2 signature. */
export function isWoff2(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && new Reader(bytes).u32() === WOFF2_SIGNATURE;
}

/** Decode a WOFF2 file into the TrueType (sfnt) bytes it was made from. */
export function decodeWoff2(input: Uint8Array, options: DecodeWoff2Options = {}): Uint8Array {
  if (input.length < HEADER_SIZE || !isWoff2(input)) throw new Error('WOFF2: not a WOFF2 file');
  const header = new Reader(input, 4);
  const flavor = header.u32();
  if (flavor === TTC_FLAVOR) throw new Error('WOFF2: font collections are not supported');
  header.u32(); // length
  const numTables = header.u16();
  header.u16(); // reserved
  header.u32(); // totalSfntSize
  const compressedSize = header.u32();

  const directory = new Reader(input, HEADER_SIZE);
  const entries = readDirectory(directory, numTables);
  const compressedStart = directory.position;
  if (compressedStart + compressedSize > input.length) {
    throw new Error('WOFF2: compressed data overruns the file');
  }
  const stream = new Uint8Array(
    brotliDecompressSync(input.subarray(compressedStart, compressedStart + compressedSize)),
  );

  const raw = new Map<string, Uint8Array>();
  let cursor = 0;
  for (const entry of entries) {
    if (cursor + entry.streamLength > stream.length) {
      throw new Error(`WOFF2: table ${entry.tag} overruns the decompressed data`);
    }
    raw.set(entry.tag, stream.subarray(cursor, cursor + entry.streamLength));
    cursor += entry.streamLength;
  }

  // Untransformed tables first, so the head patched below is the one that is written.
  const tables = new Map<string, Uint8Array>();
  for (const entry of entries) {
    if (!entry.transformed) tables.set(entry.tag, raw.get(entry.tag) as Uint8Array);
  }
  for (const entry of entries) {
    if (!entry.transformed || entry.tag === 'glyf' || entry.tag === 'loca') continue;
    throw new Error(`WOFF2: transform ${entry.transformVersion} of ${entry.tag} is not supported`);
  }
  const glyfEntry = entries.find((entry) => entry.tag === 'glyf' && entry.transformed);
  const locaEntry = entries.find((entry) => entry.tag === 'loca' && entry.transformed);
  if (Boolean(glyfEntry) !== Boolean(locaEntry)) {
    throw new Error('WOFF2: glyf and loca must be transformed together');
  }
  if (glyfEntry) {
    if (glyfEntry.transformVersion !== 0) {
      throw new Error(`WOFF2: transform ${glyfEntry.transformVersion} of glyf is not supported`);
    }
    const { glyf, offsets } = reconstructGlyf(raw.get('glyf') as Uint8Array);
    const longFormat = glyf.length > 0x1fffc;
    tables.set('glyf', glyf);
    tables.set('loca', writeLoca(offsets, longFormat));
    const head = tables.get('head');
    if (head && head.length >= 52) {
      // head.indexToLocFormat must describe the loca written above.
      const copy = new Uint8Array(head);
      copy[50] = 0;
      copy[51] = longFormat ? 1 : 0;
      tables.set('head', copy);
    }
  }
  for (const tag of options.omitTables ?? []) tables.delete(tag);
  return writeSfnt(flavor, tables);
}
