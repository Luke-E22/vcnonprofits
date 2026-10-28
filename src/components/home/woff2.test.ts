/**
 * @vitest-environment node
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { decodeWoff2, isWoff2, VARIATION_TABLES } from './woff2';

const FONT = readFileSync(path.join(process.cwd(), 'public', 'fonts', 'Newsreader-Variable.woff2'));
const input = new Uint8Array(FONT.buffer, FONT.byteOffset, FONT.byteLength);

interface Table {
  offset: number;
  length: number;
  checksum: number;
}

function tablesOf(font: Uint8Array): Map<string, Table> {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const tables = new Map<string, Table>();
  for (let index = 0; index < view.getUint16(4); index += 1) {
    const record = 12 + index * 16;
    const tag = String.fromCharCode(...font.subarray(record, record + 4));
    tables.set(tag, {
      checksum: view.getUint32(record + 4),
      offset: view.getUint32(record + 8),
      length: view.getUint32(record + 12),
    });
  }
  return tables;
}

function checksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let index = 0; index < bytes.length; index += 4) {
    const word =
      ((bytes[index] ?? 0) << 24) |
      ((bytes[index + 1] ?? 0) << 16) |
      ((bytes[index + 2] ?? 0) << 8) |
      (bytes[index + 3] ?? 0);
    sum = (sum + (word >>> 0)) >>> 0;
  }
  return sum;
}

describe('decodeWoff2', () => {
  const font = decodeWoff2(input);
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const tables = tablesOf(font);

  it('recognizes WOFF2 and refuses anything else', () => {
    expect(isWoff2(input)).toBe(true);
    expect(isWoff2(font)).toBe(false);
    expect(() => decodeWoff2(font)).toThrow(/not a WOFF2 file/);
    expect(() => decodeWoff2(input.subarray(0, 40))).toThrow();
  });

  it('writes a TrueType sfnt with every table, sorted by tag', () => {
    expect(view.getUint32(0)).toBe(0x00010000);
    const tags = [...tables.keys()];
    expect(tags).toEqual([...tags].sort());
    for (const tag of [
      'cmap',
      'glyf',
      'head',
      'hhea',
      'hmtx',
      'loca',
      'maxp',
      'name',
      'post',
      'fvar',
      'gvar',
    ]) {
      expect(tables.has(tag)).toBe(true);
    }
  });

  it('rebuilds loca to match glyf and head', () => {
    const head = tables.get('head') as Table;
    const maxp = tables.get('maxp') as Table;
    const loca = tables.get('loca') as Table;
    const glyf = tables.get('glyf') as Table;
    const numGlyphs = view.getUint16(maxp.offset + 4);
    const longFormat = view.getInt16(head.offset + 50) === 1;
    const entry = longFormat ? 4 : 2;
    expect(loca.length).toBe((numGlyphs + 1) * entry);
    const offsets = Array.from({ length: numGlyphs + 1 }, (_, index) =>
      longFormat
        ? view.getUint32(loca.offset + index * 4)
        : view.getUint16(loca.offset + index * 2) * 2,
    );
    for (let index = 1; index < offsets.length; index += 1) {
      expect(offsets[index]).toBeGreaterThanOrEqual(offsets[index - 1]);
    }
    expect(offsets[0]).toBe(0);
    expect(offsets.at(-1)).toBe(glyf.length);
    // Every non-empty glyph starts with a contour count and a sane bounding box.
    for (let index = 0; index < numGlyphs; index += 1) {
      if (offsets[index + 1] === offsets[index]) continue;
      const start = glyf.offset + offsets[index];
      const contours = view.getInt16(start);
      expect(contours === -1 || contours > 0).toBe(true);
      expect(view.getInt16(start + 2)).toBeLessThanOrEqual(view.getInt16(start + 6));
      expect(view.getInt16(start + 4)).toBeLessThanOrEqual(view.getInt16(start + 8));
    }
  });

  it('carries correct table checksums and the whole-font checksum adjustment', () => {
    for (const [tag, table] of tables) {
      const bytes = font.slice(table.offset, table.offset + table.length);
      if (tag === 'head') bytes.set([0, 0, 0, 0], 8);
      expect(checksum(bytes)).toBe(table.checksum);
    }
    expect(checksum(font)).toBe(0xb1b0afba);
  });

  it('leaves out the variation tables on request, for renderers that draw static fonts only', () => {
    const fixed = tablesOf(decodeWoff2(input, { omitTables: VARIATION_TABLES }));
    for (const tag of VARIATION_TABLES) expect(fixed.has(tag)).toBe(false);
    expect(fixed.has('glyf')).toBe(true);
  });
});
