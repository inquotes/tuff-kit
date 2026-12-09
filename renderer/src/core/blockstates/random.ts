/**
 * The game's choice among weighted model alternatives, reproduced bit for bit from 26.3:
 *
 * - `SectionCompiler` seeds the block renderer's `SingleThreadedRandomSource` (a java.util.Random
 *   style 48-bit LCG) with `BlockState.getSeed(pos)`, which is `Mth.getSeed(x, y, z)`.
 * - `variants`: `WeightedList.getRandomOrThrow` takes `nextInt(totalWeight)` and walks the list.
 * - `multipart`: `MultiPartModel.collectParts` takes one `nextLong()`, then re-seeds the random
 *   with it before every matching part, so each part picks with the same seed.
 *
 * Doors, beds and double plants override `getSeed` to use their lower half's position; no vanilla
 * blockstate of theirs has weighted alternatives, so that is not modelled here.
 */

const TWO_24 = 0x1000000;
const TWO_32 = 0x100000000;
const TWO_48 = TWO_24 * TWO_24;

/** 64-bit multiply modulo 2^64 on unsigned 32-bit halves. */
function mul64(ah: number, al: number, bh: number, bl: number): [hi: number, lo: number] {
  const a = [al & 0xffff, al >>> 16, ah & 0xffff, ah >>> 16];
  const b = [bl & 0xffff, bl >>> 16, bh & 0xffff, bh >>> 16];
  const r = [0, 0, 0, 0];
  let carry = 0;
  for (let k = 0; k < 4; k++) {
    let sum = carry;
    for (let i = 0; i <= k; i++) sum += a[i]! * b[k - i]!;
    r[k] = sum % 0x10000;
    carry = Math.floor(sum / 0x10000);
  }
  return [(r[3]! * 0x10000 + r[2]!) >>> 0, (r[1]! * 0x10000 + r[0]!) >>> 0];
}

function signHigh(n: number): number {
  return n < 0 ? 0xffffffff : 0;
}

/**
 * `Mth.getSeed(x, y, z)` reduced to its low 48 bits (all that seeding the LCG uses), as a
 * number in [0, 2^48). Coordinates are int32.
 */
export function positionSeed(x: number, y: number, z: number): number {
  const a = Math.imul(x, 3129871); // int multiply, then widened
  const [zh, zl] = mul64(signHigh(z), z >>> 0, 0, 116129781);
  const lh = (signHigh(a) ^ zh ^ signHigh(y)) >>> 0;
  const ll = ((a >>> 0) ^ zl ^ (y >>> 0)) >>> 0;
  const [sh, sl] = mul64(lh, ll, lh, ll);
  const [ph, pl] = mul64(sh, sl, 0, 42317861);
  const [qh, ql] = mul64(lh, ll, 0, 11);
  const lo = pl + ql;
  const vl = lo >>> 0;
  const vh = (ph + qh + (lo >= TWO_32 ? 1 : 0)) >>> 0;
  // (v >> 16) & (2^48 - 1) = bits 16..63 of v.
  return (vh >>> 8) * TWO_24 + (((vh & 0xff) << 16) | (vl >>> 16));
}

/** The 48-bit LCG behind `LegacyRandomSource` / `SingleThreadedRandomSource`, state kept as two 24-bit halves. */
export class LegacyRandom {
  private hi = 0;
  private lo = 0;

  /** `seed48`: the low 48 bits of the Java `long` seed, in [0, 2^48). */
  constructor(seed48: number) {
    this.setSeed(seed48);
  }

  setSeed(seed48: number): void {
    this.hi = (Math.floor(seed48 / TWO_24) ^ 0x5de) >>> 0;
    this.lo = ((seed48 % TWO_24) ^ 0xece66d) >>> 0;
  }

  /** Java's `next(bits)`, 1 ≤ bits ≤ 32; signed for 32. */
  next(bits: number): number {
    // state = state * 0x5DEECE66D + 0xB mod 2^48, with the multiplier split as 0x5DE·2^24 + 0xECE66D.
    const lo = this.lo * 0xece66d + 0xb;
    const carry = Math.floor(lo / TWO_24);
    this.hi = (this.hi * 0xece66d + this.lo * 0x5de + carry) % TWO_24;
    this.lo = lo - carry * TWO_24;
    const value = Math.floor((this.hi * TWO_24 + this.lo) / 2 ** (48 - bits));
    return bits === 32 ? value | 0 : value;
  }

  nextInt(bound: number): number {
    if ((bound & (bound - 1)) === 0) return Math.floor((bound * this.next(31)) / 0x80000000);
    for (;;) {
      const bits = this.next(31);
      const value = bits % bound;
      if (((bits - value + (bound - 1)) | 0) >= 0) return value;
    }
  }

  /** `nextLong()` reduced to its low 48 bits, ready for `setSeed`. */
  nextLongLow48(): number {
    const high = this.next(32);
    const low = this.next(32);
    const t = (high & 0xffff) * TWO_32 + low;
    return ((t % TWO_48) + TWO_48) % TWO_48;
  }
}

/**
 * Picks one of `alternatives` (each with a positive integer `weight`) for the block at (x, y, z),
 * as the game does. `multipart` says whether the alternatives come from a multipart case (true)
 * or from a `variants` entry (false); the two draw differently.
 */
export function pickWeighted<T extends { readonly weight: number }>(
  alternatives: readonly T[],
  x: number,
  y: number,
  z: number,
  multipart: boolean,
): T {
  const first = alternatives[0];
  if (first === undefined) throw new Error('pickWeighted: no alternatives');
  if (alternatives.length === 1) return first;
  let total = 0;
  for (const a of alternatives) total += a.weight;
  const random = new LegacyRandom(positionSeed(x, y, z));
  if (multipart) random.setSeed(random.nextLongLow48());
  let i = random.nextInt(total);
  for (const a of alternatives) {
    i -= a.weight;
    if (i < 0) return a;
  }
  return first;
}
