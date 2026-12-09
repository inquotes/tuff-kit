import { LITTLE_ENDIAN_HOST } from '../nbt/index.ts';

/** Litematica's entry width for a Block-state table of `tableLength` entries: at least 2 bits. */
export function bitsPerEntry(tableLength: number): number {
  return Math.max(2, 32 - Math.clz32(Math.max(0, tableLength - 1)));
}

/**
 * Unpacks Litematica's tightly packed block-state array: `count` entries of `bits`
 * bits each, laid end to end from the least significant bit of long 0 upwards, so an
 * entry may straddle two longs (unlike vanilla chunk sections, which pad each long).
 *
 * Reads the longs as a stream of 32-bit words (low word first), which avoids BigInt
 * per cell. The caller checks that `longs` holds at least `count * bits` bits.
 */
export function unpackEntries(longs: BigInt64Array, bits: number, count: number): Uint32Array {
  if (bits < 1 || bits > 31) throw new RangeError(`unsupported entry width ${bits}`);
  let words = new Uint32Array(longs.buffer, longs.byteOffset, longs.length * 2);
  if (!LITTLE_ENDIAN_HOST) {
    // Make word 2i the low half of long i, as it already is on little-endian hosts.
    const swapped = new Uint32Array(words.length);
    for (let i = 0; i < words.length; i += 2) {
      swapped[i] = words[i + 1]!;
      swapped[i + 1] = words[i]!;
    }
    words = swapped;
  }

  const out = new Uint32Array(count);
  const mask = (1 << bits) - 1;
  // w/o track the current word and bit offset (`i * bits` would overflow 2^32 on huge volumes).
  for (let i = 0, w = 0, o = 0; i < count; i++) {
    let v = words[w]! >>> o;
    if (o + bits > 32) v |= words[w + 1]! << (32 - o);
    out[i] = v & mask;
    o += bits;
    if (o >= 32) {
      o -= 32;
      w++;
    }
  }
  return out;
}
