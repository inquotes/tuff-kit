import { LITTLE_ENDIAN_HOST } from '../nbt/index.ts';

/**
 * Packs `cells` (each below 2^bits) the way Litematica stores BlockStates: entries
 * laid end to end from the least significant bit of long 0 upwards, an entry
 * straddling two longs where it falls across a boundary, and the last long padded
 * with zero bits. The inverse of `unpackEntries`.
 */
export function packEntries(cells: ArrayLike<number>, bits: number): BigInt64Array {
  if (bits < 1 || bits > 31) throw new RangeError(`unsupported entry width ${bits}`);
  const longs = Math.ceil((cells.length * bits) / 64);
  // Word 2i is the low half of long i.
  const words = new Uint32Array(longs * 2);
  const limit = 2 ** bits;
  for (let i = 0, w = 0, o = 0; i < cells.length; i++) {
    const v = cells[i]!;
    if (!(v >= 0 && v < limit)) throw new RangeError(`cell ${i} holds ${v}, which does not fit in ${bits} bits`);
    words[w] = words[w]! | (v << o);
    if (o + bits > 32) words[w + 1] = v >>> (32 - o);
    o += bits;
    if (o >= 32) {
      o -= 32;
      w++;
    }
  }
  if (!LITTLE_ENDIAN_HOST) {
    for (let i = 0; i < words.length; i += 2) {
      const lo = words[i]!;
      words[i] = words[i + 1]!;
      words[i + 1] = lo;
    }
  }
  return new BigInt64Array(words.buffer);
}
