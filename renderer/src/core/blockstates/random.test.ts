import { describe, expect, it } from 'vitest';
import { LegacyRandom, pickWeighted, positionSeed } from './random.ts';

// Straight BigInt transcriptions of the 26.3 bytecode, to check the fast number versions against.
const MASK48 = (1n << 48n) - 1n;

function refGetSeed(x: number, y: number, z: number): bigint {
  let l = BigInt(Math.imul(x, 3129871)) ^ (BigInt(z) * 116129781n) ^ BigInt(y);
  l = BigInt.asIntN(64, l);
  l = BigInt.asIntN(64, l * l * 42317861n + l * 11n);
  return l >> 16n;
}

class RefRandom {
  seed = 0n;
  constructor(seed: bigint) {
    this.setSeed(seed);
  }
  setSeed(seed: bigint) {
    this.seed = (seed ^ 0x5deece66dn) & MASK48;
  }
  next(bits: number): number {
    this.seed = (this.seed * 0x5deece66dn + 0xbn) & MASK48;
    return Number(BigInt.asIntN(32, this.seed >> BigInt(48 - bits)));
  }
  nextInt(bound: number): number {
    if ((bound & (bound - 1)) === 0) return Number((BigInt(bound) * BigInt(this.next(31))) >> 31n);
    for (;;) {
      const bits = this.next(31);
      const val = bits % bound;
      if (((bits - val + (bound - 1)) | 0) >= 0) return val;
    }
  }
  nextLong(): bigint {
    return BigInt.asIntN(64, (BigInt(this.next(32)) << 32n) + BigInt(this.next(32)));
  }
}

function refPick(weights: number[], x: number, y: number, z: number, multipart: boolean): number {
  const r = new RefRandom(refGetSeed(x, y, z));
  if (multipart) r.setSeed(r.nextLong());
  let i = r.nextInt(weights.reduce((a, b) => a + b, 0));
  for (let k = 0; k < weights.length; k++) {
    i -= weights[k]!;
    if (i < 0) return k;
  }
  throw new Error('unreachable');
}

function* positions(): Generator<[number, number, number]> {
  let s = 12345;
  const rnd = () => {
    s = (Math.imul(s, 1103515245) + 12345) | 0;
    return s;
  };
  for (const p of [[0, 0, 0], [1, 2, 3], [-1, -1, -1], [2147483647, -2147483648, 7], [-30000000, 320, 29999999]] as const) yield [...p];
  for (let i = 0; i < 2000; i++) yield [rnd() % 30_000_000, (rnd() % 400) - 64, rnd() % 30_000_000];
}

describe('vanilla position random', () => {
  it('matches java.util.Random for known seeds', () => {
    expect(new LegacyRandom(0).next(32)).toBe(-1155484576);
    expect(new LegacyRandom(42).next(32)).toBe(-1170105035);
    expect(new LegacyRandom(42).nextInt(10)).toBe(0);
    expect(new LegacyRandom(0).nextLongLow48()).toBe(Number(BigInt.asUintN(48, -4962768465676381896n)));
  });

  it('computes Mth.getSeed like the game', () => {
    for (const [x, y, z] of positions()) {
      expect(positionSeed(x, y, z), `${x},${y},${z}`).toBe(Number(BigInt.asUintN(48, refGetSeed(x, y, z))));
    }
  });

  it('picks the same alternative as the game for variants and multipart', () => {
    const weightSets = [[1, 1, 1, 1], [1, 1, 1], [2, 1], [1, 2, 3, 4, 5], [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]];
    for (const weights of weightSets) {
      const alternatives = weights.map((weight, index) => ({ weight, index }));
      for (const [x, y, z] of positions()) {
        for (const multipart of [false, true]) {
          expect(pickWeighted(alternatives, x, y, z, multipart).index).toBe(refPick(weights, x, y, z, multipart));
        }
      }
    }
  });

  it('is deterministic and spreads over the alternatives', () => {
    const alternatives = [0, 1, 2, 3].map((index) => ({ weight: 1, index }));
    const counts = [0, 0, 0, 0];
    for (let x = 0; x < 32; x++) for (let z = 0; z < 32; z++) counts[pickWeighted(alternatives, x, 64, z, false).index]!++;
    for (const c of counts) expect(c).toBeGreaterThan(150);
    expect(pickWeighted(alternatives, 5, 6, 7, false)).toBe(pickWeighted(alternatives, 5, 6, 7, false));
  });
});
