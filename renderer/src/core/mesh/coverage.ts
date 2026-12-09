/**
 * Per-side coverage: which part of each of the six block sides a block's opaque geometry fills,
 * on a 16 × 16 grid. It stands in for the game's face occlusion shapes (`VoxelShape.getFaceShape`
 * of the block's occlusion shape), which live in Java code; for the blocks that occlude, the
 * model's opaque faces lying on a side are that side's shape, closely enough.
 *
 * Each side is 256 bits in 8 uint32 words. Both sides of one axis use the same grid, laid out on
 * the two other world axes (x sides: y × z, y sides: x × z, z sides: x × y), so a side can be
 * compared bit for bit with the touching side of the neighbour.
 */

import { QUAD_FLOATS, SOLID, type BakedModel } from './bake.ts';
import { DIR_AXIS, DIR_POSITIVE, type Dir } from './directions.ts';

export const SIDE_WORDS = 8;
export const COVERAGE_WORDS = 6 * SIDE_WORDS;

const EPSILON = 1e-4;

/** Adds the opaque on-side quads of `model` to `out` (COVERAGE_WORDS words, side-major). */
export function addCoverage(model: BakedModel, out: Uint32Array, offset = 0): void {
  const g = model.geometry;
  for (let q = 0; q < model.quadCount; q++) {
    if (model.layer[q] !== SOLID) continue;
    const dir = model.face[q]! as Dir;
    const axis = DIR_AXIS[dir]!;
    const plane = DIR_POSITIVE[dir] ? 1 : 0;
    const base = q * QUAD_FLOATS;
    // In-plane axes, in grid order.
    const a = axis === 0 ? 1 : 0;
    const b = axis === 2 ? 1 : 2;
    let onSide = true;
    let aMin = Infinity;
    let aMax = -Infinity;
    let bMin = Infinity;
    let bMax = -Infinity;
    for (let v = 0; v < 4; v++) {
      const p = base + v * 3;
      if (Math.abs(g[p + axis]! - plane) > EPSILON) {
        onSide = false;
        break;
      }
      aMin = Math.min(aMin, g[p + a]!);
      aMax = Math.max(aMax, g[p + a]!);
      bMin = Math.min(bMin, g[p + b]!);
      bMax = Math.max(bMax, g[p + b]!);
    }
    if (!onSide || !isAxisAlignedRect(g, base, a, b, aMin, aMax, bMin, bMax)) continue;
    const a0 = Math.max(0, Math.ceil(aMin * 16 - EPSILON));
    const a1 = Math.min(16, Math.floor(aMax * 16 + EPSILON));
    const b0 = Math.max(0, Math.ceil(bMin * 16 - EPSILON));
    const b1 = Math.min(16, Math.floor(bMax * 16 + EPSILON));
    const side = offset + dir * SIDE_WORDS;
    for (let i = a0; i < a1; i++) {
      for (let j = b0; j < b1; j++) {
        const bit = i * 16 + j;
        out[side + (bit >>> 5)]! |= 1 << (bit & 31);
      }
    }
  }
}

/** Every corner sits on a corner of the bounding rectangle (so the quad is that rectangle). */
function isAxisAlignedRect(g: Float32Array, base: number, a: number, b: number, aMin: number, aMax: number, bMin: number, bMax: number): boolean {
  for (let v = 0; v < 4; v++) {
    const p = base + v * 3;
    const ga = g[p + a]!;
    const gb = g[p + b]!;
    if (Math.abs(ga - aMin) > EPSILON && Math.abs(ga - aMax) > EPSILON) return false;
    if (Math.abs(gb - bMin) > EPSILON && Math.abs(gb - bMax) > EPSILON) return false;
  }
  return true;
}

/** Bit d set: side d has no coverage at all. */
export function emptySides(coverage: Uint32Array, offset = 0): number {
  let mask = 0;
  for (let d = 0; d < 6; d++) {
    let any = 0;
    for (let w = 0; w < SIDE_WORDS; w++) any |= coverage[offset + d * SIDE_WORDS + w]!;
    if (any === 0) mask |= 1 << d;
  }
  return mask;
}

/** Bit d set: side d is completely covered. */
export function fullSides(coverage: Uint32Array, offset = 0): number {
  let mask = 0;
  for (let d = 0; d < 6; d++) {
    let all = -1;
    for (let w = 0; w < SIDE_WORDS; w++) all &= coverage[offset + d * SIDE_WORDS + w]!;
    if (all === -1) mask |= 1 << d;
  }
  return mask;
}

/** Whether every bit of side `a` (at `aOffset`) is also set in side `b` (at `bOffset`). */
export function sideWithin(coverage: Uint32Array, aOffset: number, bOffset: number): boolean {
  for (let w = 0; w < SIDE_WORDS; w++) {
    const own = coverage[aOffset + w]!;
    if ((own & ~coverage[bOffset + w]!) !== 0) return false;
  }
  return true;
}
