// Deflate64, the compression the IRS uses inside its Form 990 e-file batches (ZIP method 9). Node's
// zlib reads only plain Deflate (method 8). Deflate64 is the same bit format with a 64 KB window, a
// top length code that takes 16 extra bits and two more distance codes, so this is a small
// table-driven decoder after zlib's puff.c. It is given one return at a time, a few hundred KB.

const MAX_CODE_BITS = 15;
const MAX_LITERAL_CODES = 288;
const MAX_DISTANCE_CODES = 32;
const END_OF_BLOCK = 256;
const FIRST_LENGTH_SYMBOL = 257;

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 3,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 16,
];
const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577, 32769, 49153,
];
const DISTANCE_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
  14, 14,
];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

interface HuffmanTable {
  /** How many codes have each bit length. */
  count: Uint16Array;
  /** The symbols, in canonical code order. */
  symbol: Uint16Array;
}

function buildTable(lengths: ArrayLike<number>, n: number): HuffmanTable {
  const count = new Uint16Array(MAX_CODE_BITS + 1);
  for (let i = 0; i < n; i++) count[lengths[i] ?? 0]!++;
  const offsets = new Uint16Array(MAX_CODE_BITS + 2);
  for (let len = 1; len <= MAX_CODE_BITS; len++) {
    offsets[len + 1] = offsets[len]! + count[len]!;
  }
  const symbol = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const length = lengths[i] ?? 0;
    if (length !== 0) symbol[offsets[length]!++] = i;
  }
  return { count, symbol };
}

function fixedTables(): { literal: HuffmanTable; distance: HuffmanTable } {
  const lengths = new Uint8Array(MAX_LITERAL_CODES);
  lengths.fill(8, 0, 144);
  lengths.fill(9, 144, 256);
  lengths.fill(7, 256, 280);
  lengths.fill(8, 280, 288);
  const distances = new Uint8Array(MAX_DISTANCE_CODES).fill(5);
  return {
    literal: buildTable(lengths, MAX_LITERAL_CODES),
    distance: buildTable(distances, MAX_DISTANCE_CODES),
  };
}

const FIXED = fixedTables();

class BitReader {
  private position = 0;
  private buffer = 0;
  private available = 0;

  constructor(private readonly input: Uint8Array) {}

  /** The next count bits, least significant first. count is at most 16. */
  bits(count: number): number {
    let value = this.buffer;
    while (this.available < count) {
      if (this.position >= this.input.length) throw new Error('Deflate64: ran out of input');
      value |= this.input[this.position++]! << this.available;
      this.available += 8;
    }
    this.buffer = value >>> count;
    this.available -= count;
    return value & ((1 << count) - 1);
  }

  decode(table: HuffmanTable): number {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= MAX_CODE_BITS; len++) {
      code |= this.bits(1);
      const count = table.count[len]!;
      if (code - count < first) return table.symbol[index + (code - first)]!;
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new Error('Deflate64: no such code');
  }

  /** Copy a stored block's bytes, which start on the next byte boundary. */
  stored(output: Uint8Array, at: number): number {
    this.buffer = 0;
    this.available = 0;
    if (this.position + 4 > this.input.length) throw new Error('Deflate64: ran out of input');
    const length = this.input[this.position]! | (this.input[this.position + 1]! << 8);
    const check = this.input[this.position + 2]! | (this.input[this.position + 3]! << 8);
    if (length !== (~check & 0xffff)) throw new Error('Deflate64: stored block length is wrong');
    this.position += 4;
    if (this.position + length > this.input.length) throw new Error('Deflate64: ran out of input');
    if (at + length > output.length) throw new Error('Deflate64: output is longer than expected');
    output.set(this.input.subarray(this.position, this.position + length), at);
    this.position += length;
    return at + length;
  }
}

function dynamicTables(reader: BitReader): { literal: HuffmanTable; distance: HuffmanTable } {
  const literalCount = reader.bits(5) + FIRST_LENGTH_SYMBOL;
  const distanceCount = reader.bits(5) + 1;
  const codeLengthCount = reader.bits(4) + 4;
  if (literalCount > MAX_LITERAL_CODES || distanceCount > MAX_DISTANCE_CODES) {
    throw new Error('Deflate64: too many codes');
  }
  const codeLengths = new Uint8Array(CODE_LENGTH_ORDER.length);
  for (let i = 0; i < codeLengthCount; i++) codeLengths[CODE_LENGTH_ORDER[i]!] = reader.bits(3);
  const codeTable = buildTable(codeLengths, CODE_LENGTH_ORDER.length);

  const total = literalCount + distanceCount;
  const lengths = new Uint8Array(total);
  let index = 0;
  while (index < total) {
    const symbol = reader.decode(codeTable);
    if (symbol < 16) {
      lengths[index++] = symbol;
      continue;
    }
    let previous = 0;
    let repeat: number;
    if (symbol === 16) {
      if (index === 0) throw new Error('Deflate64: repeat with no previous length');
      previous = lengths[index - 1]!;
      repeat = 3 + reader.bits(2);
    } else if (symbol === 17) {
      repeat = 3 + reader.bits(3);
    } else {
      repeat = 11 + reader.bits(7);
    }
    if (index + repeat > total) throw new Error('Deflate64: too many lengths');
    lengths.fill(previous, index, index + repeat);
    index += repeat;
  }
  return {
    literal: buildTable(lengths, literalCount),
    distance: buildTable(lengths.subarray(literalCount), distanceCount),
  };
}

function inflateBlock(
  reader: BitReader,
  tables: { literal: HuffmanTable; distance: HuffmanTable },
  output: Uint8Array,
  start: number,
): number {
  let at = start;
  for (;;) {
    let symbol = reader.decode(tables.literal);
    if (symbol < END_OF_BLOCK) {
      if (at >= output.length) throw new Error('Deflate64: output is longer than expected');
      output[at++] = symbol;
      continue;
    }
    if (symbol === END_OF_BLOCK) return at;
    symbol -= FIRST_LENGTH_SYMBOL;
    if (symbol >= LENGTH_BASE.length) throw new Error('Deflate64: invalid length code');
    const length = LENGTH_BASE[symbol]! + reader.bits(LENGTH_EXTRA[symbol]!);
    const distanceSymbol = reader.decode(tables.distance);
    if (distanceSymbol >= DISTANCE_BASE.length) throw new Error('Deflate64: invalid distance code');
    const distance = DISTANCE_BASE[distanceSymbol]! + reader.bits(DISTANCE_EXTRA[distanceSymbol]!);
    if (distance > at) throw new Error('Deflate64: distance is before the start of the output');
    if (at + length > output.length) throw new Error('Deflate64: output is longer than expected');
    // One byte at a time: a match may overlap the bytes it is writing.
    for (let i = 0; i < length; i++, at++) output[at] = output[at - distance]!;
  }
}

/** Inflate a raw Deflate64 stream whose uncompressed size is known from the ZIP directory. */
export function inflateDeflate64(input: Uint8Array, expectedSize: number): Uint8Array {
  const reader = new BitReader(input);
  const output = new Uint8Array(expectedSize);
  let at = 0;
  let last: number;
  do {
    last = reader.bits(1);
    const type = reader.bits(2);
    if (type === 0) at = reader.stored(output, at);
    else if (type === 1) at = inflateBlock(reader, FIXED, output, at);
    else if (type === 2) at = inflateBlock(reader, dynamicTables(reader), output, at);
    else throw new Error('Deflate64: invalid block type');
  } while (last === 0);
  if (at !== expectedSize) throw new Error('Deflate64: output is shorter than expected');
  return output;
}
