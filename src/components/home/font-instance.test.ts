/**
 * @vitest-environment node
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  inferContour,
  instantiateVariableFont,
  normalizedCoordinates,
  tupleScalar,
} from './font-instance';
import { checksum, readSfnt, VARIATION_TABLES } from './sfnt';
import { decodeWoff2 } from './woff2';

const WOFF2 = readFileSync(
  path.join(process.cwd(), 'public', 'fonts', 'Newsreader-Variable.woff2'),
);
const VARIABLE = decodeWoff2(new Uint8Array(WOFF2.buffer, WOFF2.byteOffset, WOFF2.byteLength));
const { tables } = readSfnt(VARIABLE);

function u16(table: Uint8Array, offset: number): number {
  return (table[offset] << 8) | table[offset + 1];
}

/** Every glyph's advance width, expanding the shared last metric. */
function advances(font: Uint8Array): number[] {
  const own = readSfnt(font).tables;
  const count = u16(own.get('maxp') as Uint8Array, 4);
  const metrics = u16(own.get('hhea') as Uint8Array, 34);
  const hmtx = own.get('hmtx') as Uint8Array;
  return Array.from({ length: count }, (_, index) => u16(hmtx, Math.min(index, metrics - 1) * 4));
}

describe('normalizedCoordinates', () => {
  const fvar = tables.get('fvar') as Uint8Array;
  const avar = tables.get('avar');

  it('maps the defaults to zero and the extremes to minus one and one', () => {
    expect(normalizedCoordinates(fvar, avar, {})).toEqual([0, 0]);
    expect(normalizedCoordinates(fvar, avar, { wght: 800, opsz: 72 })).toEqual([1, 1]);
    expect(normalizedCoordinates(fvar, avar, { wght: 200, opsz: 6 })).toEqual([-1, -1]);
  });

  it('clamps values outside an axis and ignores unknown axes', () => {
    expect(normalizedCoordinates(fvar, avar, { wght: 2000, opsz: 1, slnt: 4 })).toEqual([1, -1]);
  });

  it('applies avar to the weight between the default and the maximum', () => {
    const [weight, opticalSize] = normalizedCoordinates(fvar, avar, { wght: 600, opsz: 45 });
    expect(weight).toBeGreaterThan(0);
    expect(weight).toBeLessThan(1);
    expect(opticalSize).toBeCloseTo((45 - 18) / (72 - 18), 3);
  });
});

describe('tupleScalar', () => {
  it('is full at the peak, partial on the way and zero outside the region', () => {
    expect(tupleScalar([1], [1], null, null)).toBe(1);
    expect(tupleScalar([0.5], [1], null, null)).toBe(0.5);
    expect(tupleScalar([0], [1], null, null)).toBe(0);
    expect(tupleScalar([-0.5], [1], null, null)).toBe(0);
    expect(tupleScalar([0.5, 1], [1, 0], null, null)).toBe(0.5);
    expect(tupleScalar([0.75], [0.5], [0], [1])).toBe(0.5);
  });
});

describe('inferContour', () => {
  it('interpolates untouched points between their touched neighbours, wrapping the contour', () => {
    const coords: Array<[number, number]> = [
      [0, 0],
      [50, 50],
      [100, 100],
      [0, 100],
    ];
    const inferred = inferContour([[0, 0], null, [10, 4], null], coords);
    expect(inferred[0]).toEqual([0, 0]);
    expect(inferred[1]).toEqual([5, 2]);
    expect(inferred[2]).toEqual([10, 4]);
    // Point 3 sits at the low x and the high y of its two references: it takes their deltas.
    expect(inferred[3]).toEqual([0, 4]);
  });

  it('copies a single touched delta to the whole contour and leaves an untouched one alone', () => {
    const coords: Array<[number, number]> = [
      [0, 0],
      [10, 10],
    ];
    expect(inferContour([null, [3, -2]], coords)).toEqual([
      [3, -2],
      [3, -2],
    ]);
    // References at the same y with different deltas give no y delta.
    expect(
      inferContour(
        [[0, 0], null, [10, 4]],
        [
          [0, 0],
          [50, 0],
          [100, 0],
        ],
      )[1],
    ).toEqual([5, 0]);
    expect(inferContour([null, null], coords)).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });
});

describe('instantiateVariableFont', () => {
  const regular = instantiateVariableFont(VARIABLE, {});
  const bold = instantiateVariableFont(VARIABLE, { wght: 800 });

  it('drops every variation table and keeps the glyph count', () => {
    const out = readSfnt(bold).tables;
    for (const tag of VARIATION_TABLES) expect(out.has(tag)).toBe(false);
    expect(u16(out.get('maxp') as Uint8Array, 4)).toBe(u16(tables.get('maxp') as Uint8Array, 4));
    expect(checksum(bold)).toBe(0xb1b0afba);
  });

  it('reproduces the default advances at the default instance', () => {
    expect(advances(regular)).toEqual(advances(VARIABLE));
  });

  it('widens glyphs at the heaviest weight', () => {
    const before = advances(VARIABLE);
    const after = advances(bold);
    const wider = after.filter((advance, index) => advance > before[index]).length;
    expect(wider).toBeGreaterThan(before.length / 2);
  });

  it('writes a loca that matches the new glyf', () => {
    const out = readSfnt(bold).tables;
    const head = out.get('head') as Uint8Array;
    const loca = out.get('loca') as Uint8Array;
    const glyf = out.get('glyf') as Uint8Array;
    const count = u16(out.get('maxp') as Uint8Array, 4);
    const longFormat = u16(head, 50) === 1;
    const last = longFormat
      ? new DataView(loca.buffer, loca.byteOffset).getUint32(count * 4)
      : u16(loca, count * 2) * 2;
    expect(last).toBe(glyf.length);
  });

  it('records the weight in OS/2', () => {
    const os2 = readSfnt(instantiateVariableFont(VARIABLE, { wght: 600 })).tables.get('OS/2');
    expect(u16(os2 as Uint8Array, 4)).toBe(600);
  });
});
