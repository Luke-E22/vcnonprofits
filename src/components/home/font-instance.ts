// A static instance of a TrueType variable font, for the Open Graph image (og.tsx). satori draws
// only static fonts, so without this the image would show Newsreader at its default instance
// (weight 400, optical size 18) instead of the heading weight BRAND.md sets (600) and an optical
// size that follows the font size. This applies the gvar deltas for chosen axis values, following
// the OpenType font variations overview and the gvar chapter: normalize the coordinates (fvar,
// then avar), weigh every tuple, infer the deltas of untouched points (IUP), move the outline and
// the phantom points, then write new glyf, loca and hmtx tables and drop the variation tables.
// Kerning and other GPOS values stay at the default instance. Pure; no file system or network.

import {
  readSfnt,
  Reader,
  VARIATION_TABLES,
  Writer,
  writeLoca,
  writeSfnt,
  writeSimpleGlyph,
  type Point,
} from './sfnt';

/** Axis values in user units, by tag, such as { wght: 600, opsz: 56 }. */
export type AxisValues = Readonly<Record<string, number>>;

interface Axis {
  tag: string;
  min: number;
  defaultValue: number;
  max: number;
}

interface SimpleGlyph {
  kind: 'simple';
  endPoints: number[];
  points: Point[];
  instructions: Uint8Array;
  overlap: boolean;
  bbox: [number, number, number, number];
}

interface Component {
  flags: number;
  glyphIndex: number;
  arg1: number;
  arg2: number;
  transform: Uint8Array;
}

interface CompositeGlyph {
  kind: 'composite';
  components: Component[];
  instructions: Uint8Array | null;
  bbox: [number, number, number, number];
}

interface EmptyGlyph {
  kind: 'empty';
}

type Glyph = SimpleGlyph | CompositeGlyph | EmptyGlyph;

// Composite glyph flags (glyf chapter).
const ARG_1_AND_2_ARE_WORDS = 0x0001;
const ARGS_ARE_XY_VALUES = 0x0002;
const WE_HAVE_A_SCALE = 0x0008;
const MORE_COMPONENTS = 0x0020;
const WE_HAVE_AN_X_AND_Y_SCALE = 0x0040;
const WE_HAVE_A_TWO_BY_TWO = 0x0080;
const WE_HAVE_INSTRUCTIONS = 0x0100;

/** Round half up, as font tools do (otRound). */
function otRound(value: number): number {
  return Math.floor(value + 0.5);
}

function f2dot14(reader: Reader): number {
  return reader.i16() / 16384;
}

function fixed(reader: Reader): number {
  const value = reader.u32();
  return (value | 0) / 65536;
}

function readAxes(fvar: Uint8Array): Axis[] {
  const header = new Reader(fvar);
  header.u32(); // version
  const axesOffset = header.u16();
  header.u16(); // reserved
  const axisCount = header.u16();
  const axisSize = header.u16();
  const axes: Axis[] = [];
  for (let index = 0; index < axisCount; index += 1) {
    const reader = new Reader(fvar, axesOffset + index * axisSize);
    const raw = reader.bytesOf(4);
    const tag = String.fromCharCode(raw[0], raw[1], raw[2], raw[3]);
    axes.push({ tag, min: fixed(reader), defaultValue: fixed(reader), max: fixed(reader) });
  }
  return axes;
}

/** The avar segment maps, one list of [from, to] pairs per axis, or null without avar. */
function readAvar(
  avar: Uint8Array | undefined,
  axisCount: number,
): Array<Array<[number, number]>> | null {
  if (!avar) return null;
  const reader = new Reader(avar);
  reader.u32(); // version
  reader.u16(); // reserved
  const count = reader.u16();
  if (count !== axisCount) throw new Error('avar: axis count does not match fvar');
  const maps: Array<Array<[number, number]>> = [];
  for (let axis = 0; axis < count; axis += 1) {
    const pairs: Array<[number, number]> = [];
    const positionMapCount = reader.u16();
    for (let index = 0; index < positionMapCount; index += 1) {
      pairs.push([f2dot14(reader), f2dot14(reader)]);
    }
    maps.push(pairs);
  }
  return maps;
}

function applyAvar(value: number, pairs: Array<[number, number]>): number {
  if (pairs.length === 0) return value;
  for (let index = 0; index < pairs.length; index += 1) {
    const [from, to] = pairs[index];
    if (value === from) return to;
    if (value < from) {
      if (index === 0) return to;
      const [fromBefore, toBefore] = pairs[index - 1];
      return toBefore + ((to - toBefore) * (value - fromBefore)) / (from - fromBefore);
    }
  }
  return pairs[pairs.length - 1][1];
}

/** Normalized coordinates, -1 to 1, in fvar axis order, after avar, at F2DOT14 precision. */
export function normalizedCoordinates(
  fvar: Uint8Array,
  avar: Uint8Array | undefined,
  values: AxisValues,
): number[] {
  const axes = readAxes(fvar);
  const maps = readAvar(avar, axes.length);
  return axes.map((axis, index) => {
    const user = Math.min(axis.max, Math.max(axis.min, values[axis.tag] ?? axis.defaultValue));
    let normalized = 0;
    if (user < axis.defaultValue) {
      normalized = (user - axis.defaultValue) / (axis.defaultValue - axis.min);
    } else if (user > axis.defaultValue) {
      normalized = (user - axis.defaultValue) / (axis.max - axis.defaultValue);
    }
    if (maps) normalized = applyAvar(normalized, maps[index]);
    return Math.round(normalized * 16384) / 16384;
  });
}

function readGlyph(data: Uint8Array): Glyph {
  if (data.length === 0) return { kind: 'empty' };
  const reader = new Reader(data);
  const contours = reader.i16();
  const bbox: [number, number, number, number] = [
    reader.i16(),
    reader.i16(),
    reader.i16(),
    reader.i16(),
  ];
  if (contours === 0) return { kind: 'empty' };

  if (contours > 0) {
    const endPoints: number[] = [];
    for (let index = 0; index < contours; index += 1) endPoints.push(reader.u16());
    const total = endPoints[endPoints.length - 1] + 1;
    const instructions = new Uint8Array(reader.bytesOf(reader.u16()));
    const flags: number[] = [];
    while (flags.length < total) {
      const flag = reader.u8();
      flags.push(flag);
      if (flag & 0x08) {
        const repeat = reader.u8();
        for (let index = 0; index < repeat; index += 1) flags.push(flag);
      }
    }
    const xs: number[] = [];
    let x = 0;
    for (const flag of flags) {
      if (flag & 0x02) x += flag & 0x10 ? reader.u8() : -reader.u8();
      else if (!(flag & 0x10)) x += reader.i16();
      xs.push(x);
    }
    const points: Point[] = [];
    let y = 0;
    flags.forEach((flag, index) => {
      if (flag & 0x04) y += flag & 0x20 ? reader.u8() : -reader.u8();
      else if (!(flag & 0x20)) y += reader.i16();
      points.push({ x: xs[index], y, onCurve: (flag & 0x01) !== 0 });
    });
    return {
      kind: 'simple',
      endPoints,
      points,
      instructions,
      overlap: (flags[0] & 0x40) !== 0,
      bbox,
    };
  }

  const components: Component[] = [];
  let hasInstructions = false;
  let flags: number;
  do {
    flags = reader.u16();
    const glyphIndex = reader.u16();
    let arg1: number;
    let arg2: number;
    if (flags & ARG_1_AND_2_ARE_WORDS) {
      arg1 = flags & ARGS_ARE_XY_VALUES ? reader.i16() : reader.u16();
      arg2 = flags & ARGS_ARE_XY_VALUES ? reader.i16() : reader.u16();
    } else {
      const a = reader.u8();
      const b = reader.u8();
      arg1 = flags & ARGS_ARE_XY_VALUES ? (a << 24) >> 24 : a;
      arg2 = flags & ARGS_ARE_XY_VALUES ? (b << 24) >> 24 : b;
    }
    let transformLength = 0;
    if (flags & WE_HAVE_A_SCALE) transformLength = 2;
    else if (flags & WE_HAVE_AN_X_AND_Y_SCALE) transformLength = 4;
    else if (flags & WE_HAVE_A_TWO_BY_TWO) transformLength = 8;
    const transform = new Uint8Array(reader.bytesOf(transformLength));
    if (flags & WE_HAVE_INSTRUCTIONS) hasInstructions = true;
    components.push({ flags, glyphIndex, arg1, arg2, transform });
  } while (flags & MORE_COMPONENTS);
  const instructions = hasInstructions ? new Uint8Array(reader.bytesOf(reader.u16())) : null;
  return { kind: 'composite', components, instructions, bbox };
}

/** Packed point numbers (gvar): null means every point. */
function readPointNumbers(reader: Reader): number[] | null {
  let count = reader.u8();
  if (count === 0) return null;
  if (count & 0x80) count = ((count & 0x7f) << 8) | reader.u8();
  const points: number[] = [];
  let point = 0;
  while (points.length < count) {
    const control = reader.u8();
    const run = (control & 0x7f) + 1;
    for (let index = 0; index < run && points.length < count; index += 1) {
      point += control & 0x80 ? reader.u16() : reader.u8();
      points.push(point);
    }
  }
  return points;
}

function readDeltas(reader: Reader, count: number): number[] {
  const deltas: number[] = [];
  while (deltas.length < count) {
    const control = reader.u8();
    const run = (control & 0x3f) + 1;
    const kind = control & 0xc0;
    for (let index = 0; index < run && deltas.length < count; index += 1) {
      if (kind === 0x80) deltas.push(0);
      else if (kind === 0x40) deltas.push(reader.i16());
      else if (kind === 0xc0) deltas.push(reader.u32() | 0);
      else deltas.push((reader.u8() << 24) >> 24);
    }
  }
  return deltas;
}

/** How much one tuple applies at the given coordinates (the region scalar). */
export function tupleScalar(
  coordinates: readonly number[],
  peak: readonly number[],
  start: readonly number[] | null,
  end: readonly number[] | null,
): number {
  let scalar = 1;
  for (let axis = 0; axis < peak.length; axis += 1) {
    const top = peak[axis];
    if (top === 0) continue;
    const value = coordinates[axis] ?? 0;
    if (value === top) continue;
    const lower = start ? start[axis] : Math.min(top, 0);
    const upper = end ? end[axis] : Math.max(top, 0);
    if (value <= lower || value >= upper) return 0;
    scalar *= value < top ? (value - lower) / (top - lower) : (upper - value) / (upper - top);
  }
  return scalar;
}

/** Interpolate the deltas of untouched points in one contour (gvar, inferred deltas). */
export function inferContour(
  deltas: Array<[number, number] | null>,
  coords: ReadonlyArray<[number, number]>,
): Array<[number, number]> {
  const touched = deltas.flatMap((delta, index) => (delta ? [index] : []));
  const count = deltas.length;
  if (touched.length === 0) return deltas.map(() => [0, 0]);
  if (touched.length === 1) {
    const only = deltas[touched[0]] as [number, number];
    return deltas.map(() => [only[0], only[1]]);
  }
  const out: Array<[number, number]> = deltas.map((delta) =>
    delta ? [delta[0], delta[1]] : [0, 0],
  );
  for (let position = 0; position < touched.length; position += 1) {
    const from = touched[position];
    const to = touched[(position + 1) % touched.length];
    // The untouched points after `from` up to `to`, wrapping round the contour.
    for (let index = (from + 1) % count; index !== to; index = (index + 1) % count) {
      for (const axis of [0, 1] as const) {
        let c1 = coords[from][axis];
        let c2 = coords[to][axis];
        let d1 = (deltas[from] as [number, number])[axis];
        let d2 = (deltas[to] as [number, number])[axis];
        const c = coords[index][axis];
        if (c1 === c2) {
          out[index][axis] = d1 === d2 ? d1 : 0;
          continue;
        }
        if (c1 > c2) {
          [c1, c2] = [c2, c1];
          [d1, d2] = [d2, d1];
        }
        if (c <= c1) out[index][axis] = d1;
        else if (c >= c2) out[index][axis] = d2;
        else out[index][axis] = d1 + ((c - c1) * (d2 - d1)) / (c2 - c1);
      }
    }
  }
  return out;
}

interface Gvar {
  axisCount: number;
  sharedTuples: number[][];
  variationData(glyph: number): Uint8Array | null;
}

function readGvar(gvar: Uint8Array): Gvar {
  const header = new Reader(gvar);
  header.u16(); // majorVersion
  header.u16(); // minorVersion
  const axisCount = header.u16();
  const sharedTupleCount = header.u16();
  const sharedTuplesOffset = header.u32();
  const glyphCount = header.u16();
  const flags = header.u16();
  const dataOffset = header.u32();
  const offsets: number[] = [];
  for (let index = 0; index <= glyphCount; index += 1) {
    offsets.push(flags & 1 ? header.u32() : header.u16() * 2);
  }
  const shared = new Reader(gvar, sharedTuplesOffset);
  const sharedTuples: number[][] = [];
  for (let tuple = 0; tuple < sharedTupleCount; tuple += 1) {
    sharedTuples.push(Array.from({ length: axisCount }, () => f2dot14(shared)));
  }
  return {
    axisCount,
    sharedTuples,
    variationData(glyph) {
      if (glyph >= glyphCount) return null;
      const start = offsets[glyph];
      const end = offsets[glyph + 1];
      if (end <= start) return null;
      return gvar.subarray(dataOffset + start, dataOffset + end);
    },
  };
}

/**
 * The summed deltas of one glyph's points (outline points, then the four phantom points) at the
 * coordinates, with untouched outline points inferred for simple glyphs.
 */
function glyphDeltas(
  gvar: Gvar,
  data: Uint8Array,
  coordinates: readonly number[],
  coords: ReadonlyArray<[number, number]>,
  endPoints: readonly number[] | null,
): Array<[number, number]> {
  const total = coords.length;
  const sum: Array<[number, number]> = coords.map(() => [0, 0]);
  const header = new Reader(data);
  const tupleWord = header.u16();
  const tupleCount = tupleWord & 0x0fff;
  const serialized = new Reader(data, header.u16());
  const sharedPoints = tupleWord & 0x8000 ? readPointNumbers(serialized) : null;

  for (let tuple = 0; tuple < tupleCount; tuple += 1) {
    const size = header.u16();
    const index = header.u16();
    const peak =
      index & 0x8000
        ? Array.from({ length: gvar.axisCount }, () => f2dot14(header))
        : gvar.sharedTuples[index & 0x0fff];
    let start: number[] | null = null;
    let end: number[] | null = null;
    if (index & 0x4000) {
      start = Array.from({ length: gvar.axisCount }, () => f2dot14(header));
      end = Array.from({ length: gvar.axisCount }, () => f2dot14(header));
    }
    const bodyStart = serialized.position;
    const body = new Reader(data, bodyStart, bodyStart + size);
    serialized.bytesOf(size);
    if (!peak) throw new Error('gvar: shared tuple index out of range');
    const scalar = tupleScalar(coordinates, peak, start, end);
    if (scalar === 0) continue;

    const points = index & 0x2000 ? readPointNumbers(body) : sharedPoints;
    const count = points ? points.length : total;
    const xs = readDeltas(body, count);
    const ys = readDeltas(body, count);
    const explicit: Array<[number, number] | null> = coords.map(() => null);
    for (let position = 0; position < count; position += 1) {
      const point = points ? points[position] : position;
      if (point < total) explicit[point] = [xs[position], ys[position]];
    }

    let applied: Array<[number, number]>;
    if (points && endPoints) {
      // Simple glyph with some points untouched: infer them contour by contour.
      applied = explicit.map((delta) => (delta ? delta : [0, 0]));
      let first = 0;
      for (const last of endPoints) {
        const inferred = inferContour(
          explicit.slice(first, last + 1),
          coords.slice(first, last + 1),
        );
        for (let offset = 0; offset < inferred.length; offset += 1)
          applied[first + offset] = inferred[offset];
        first = last + 1;
      }
    } else {
      applied = explicit.map((delta) => (delta ? delta : [0, 0]));
    }
    for (let point = 0; point < total; point += 1) {
      sum[point][0] += applied[point][0] * scalar;
      sum[point][1] += applied[point][1] * scalar;
    }
  }
  return sum;
}

function writeComposite(
  out: Writer,
  glyph: CompositeGlyph,
  bbox: [number, number, number, number],
) {
  out.u16(0xffff);
  for (const value of bbox) out.u16(value & 0xffff);
  glyph.components.forEach((component, index) => {
    let flags = component.flags & ~MORE_COMPONENTS;
    if (index < glyph.components.length - 1) flags |= MORE_COMPONENTS;
    const xy = (flags & ARGS_ARE_XY_VALUES) !== 0;
    const fitsBytes = xy
      ? [component.arg1, component.arg2].every((value) => value >= -128 && value <= 127)
      : [component.arg1, component.arg2].every((value) => value <= 255);
    if (fitsBytes) flags &= ~ARG_1_AND_2_ARE_WORDS;
    else flags |= ARG_1_AND_2_ARE_WORDS;
    out.u16(flags);
    out.u16(component.glyphIndex);
    if (flags & ARG_1_AND_2_ARE_WORDS) {
      out.u16(component.arg1 & 0xffff);
      out.u16(component.arg2 & 0xffff);
    } else {
      out.u8(component.arg1 & 0xff);
      out.u8(component.arg2 & 0xff);
    }
    out.bytes(component.transform);
  });
  if (glyph.instructions) {
    out.u16(glyph.instructions.length);
    out.bytes(glyph.instructions);
  }
}

function boundsOf(points: readonly Point[]): [number, number, number, number] {
  if (points.length === 0) return [0, 0, 0, 0];
  let box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const point of points) {
    box = [
      Math.min(box[0], point.x),
      Math.min(box[1], point.y),
      Math.max(box[2], point.x),
      Math.max(box[3], point.y),
    ];
  }
  return box;
}

function u16At(table: Uint8Array, offset: number): number {
  return (table[offset] << 8) | table[offset + 1];
}

function setU16(table: Uint8Array, offset: number, value: number): void {
  table[offset] = (value >> 8) & 0xff;
  table[offset + 1] = value & 0xff;
}

/**
 * A static TrueType font at the given axis values, from a TrueType variable font. A font without
 * fvar and gvar comes back with only the variation tables removed.
 */
export function instantiateVariableFont(font: Uint8Array, values: AxisValues): Uint8Array {
  const { flavor, tables } = readSfnt(font);
  const fvar = tables.get('fvar');
  const gvarTable = tables.get('gvar');
  const out = new Map(tables);
  for (const tag of VARIATION_TABLES) out.delete(tag);
  if (!fvar || !gvarTable) return writeSfnt(flavor, out);

  const head = new Uint8Array(tables.get('head') as Uint8Array);
  const hhea = new Uint8Array(tables.get('hhea') as Uint8Array);
  const maxp = tables.get('maxp') as Uint8Array;
  const loca = tables.get('loca') as Uint8Array;
  const glyf = tables.get('glyf') as Uint8Array;
  const hmtx = tables.get('hmtx') as Uint8Array;
  const numGlyphs = u16At(maxp, 4);
  const longLoca = u16At(head, 50) === 1;
  const numberOfHMetrics = u16At(hhea, 34);

  const coordinates = normalizedCoordinates(fvar, tables.get('avar'), values);
  const gvar = readGvar(gvarTable);
  if (gvar.axisCount !== coordinates.length)
    throw new Error('gvar: axis count does not match fvar');

  const glyphOffset = (index: number) =>
    longLoca
      ? ((loca[index * 4] << 24) >>> 0) + ((loca[index * 4 + 1] << 16) | u16At(loca, index * 4 + 2))
      : u16At(loca, index * 2) * 2;
  const advanceOf = (index: number) => u16At(hmtx, Math.min(index, numberOfHMetrics - 1) * 4);
  const lsbOf = (index: number) => {
    const offset =
      index < numberOfHMetrics
        ? index * 4 + 2
        : numberOfHMetrics * 4 + (index - numberOfHMetrics) * 2;
    const value = u16At(hmtx, offset);
    return value & 0x8000 ? value - 0x10000 : value;
  };

  const glyfOut = new Writer();
  const offsets: number[] = [];
  const metrics: Array<{ advance: number; lsb: number }> = [];
  let fontBox: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];

  for (let index = 0; index < numGlyphs; index += 1) {
    offsets.push(glyfOut.length);
    const glyph = readGlyph(glyf.subarray(glyphOffset(index), glyphOffset(index + 1)));
    const advance = advanceOf(index);
    const lsb = lsbOf(index);
    const xMin = glyph.kind === 'empty' ? 0 : glyph.bbox[0];
    const originX = xMin - lsb;

    // Outline points (or component offsets), then the four phantom points.
    const outline: Array<[number, number]> =
      glyph.kind === 'simple'
        ? glyph.points.map((point) => [point.x, point.y])
        : glyph.kind === 'composite'
          ? glyph.components.map((component) => [component.arg1, component.arg2])
          : [];
    const coords: Array<[number, number]> = [
      ...outline,
      [originX, 0],
      [originX + advance, 0],
      [0, 0],
      [0, 0],
    ];
    const data = gvar.variationData(index);
    const deltas = data
      ? glyphDeltas(
          gvar,
          data,
          coordinates,
          coords,
          glyph.kind === 'simple' ? glyph.endPoints : null,
        )
      : coords.map((): [number, number] => [0, 0]);
    const moved = coords.map(([x, y], point) => [
      otRound(x + deltas[point][0]),
      otRound(y + deltas[point][1]),
    ]);
    const phantom = moved.length - 4;
    const newOrigin = moved[phantom][0];
    const newAdvance = Math.max(0, moved[phantom + 1][0] - newOrigin);

    if (glyph.kind === 'simple') {
      // Shift so the left phantom point is the origin again.
      const points = glyph.points.map((point, position) => ({
        x: moved[position][0] - newOrigin,
        y: moved[position][1],
        onCurve: point.onCurve,
      }));
      const box = boundsOf(points);
      writeSimpleGlyph(glyfOut, glyph.endPoints, points, box, glyph.instructions, glyph.overlap);
      metrics.push({ advance: newAdvance, lsb: box[0] });
      fontBox = [
        Math.min(fontBox[0], box[0]),
        Math.min(fontBox[1], box[1]),
        Math.max(fontBox[2], box[2]),
        Math.max(fontBox[3], box[3]),
      ];
    } else if (glyph.kind === 'composite') {
      const components = glyph.components.map((component, position) =>
        component.flags & ARGS_ARE_XY_VALUES
          ? { ...component, arg1: moved[position][0] - newOrigin, arg2: moved[position][1] }
          : component,
      );
      // The stored box is kept, shifted with the origin: renderers draw composites from their
      // components, and the box is advisory.
      const shift = otRound(originX) - newOrigin;
      const box: [number, number, number, number] = [
        glyph.bbox[0] + shift,
        glyph.bbox[1],
        glyph.bbox[2] + shift,
        glyph.bbox[3],
      ];
      writeComposite(glyfOut, { ...glyph, components }, box);
      metrics.push({ advance: newAdvance, lsb: box[0] });
    } else {
      metrics.push({ advance: newAdvance, lsb: 0 });
    }
    glyfOut.padTo(4);
  }
  offsets.push(glyfOut.length);

  const glyfBytes = glyfOut.result();
  const longFormat = glyfBytes.length > 0x1fffc;
  out.set('glyf', glyfBytes);
  out.set('loca', writeLoca(offsets, longFormat));

  // Every glyph gets its own metric, since advances no longer share the last one.
  const hmtxOut = new Writer();
  for (const metric of metrics) {
    hmtxOut.u16(metric.advance);
    hmtxOut.u16(metric.lsb & 0xffff);
  }
  out.set('hmtx', hmtxOut.result());
  setU16(hhea, 34, numGlyphs);
  setU16(hhea, 10, Math.max(...metrics.map((metric) => metric.advance)));
  out.set('hhea', hhea);

  setU16(head, 50, longFormat ? 1 : 0);
  if (Number.isFinite(fontBox[0])) {
    fontBox.forEach((value, position) => setU16(head, 36 + position * 2, value & 0xffff));
  }
  out.set('head', head);

  const os2 = tables.get('OS/2');
  if (os2 && os2.length >= 6 && typeof values.wght === 'number') {
    const copy = new Uint8Array(os2);
    setU16(copy, 4, Math.round(values.wght));
    out.set('OS/2', copy);
  }
  return writeSfnt(flavor, out);
}
