/**
 * Picking a block along a ray: a grid walk (Amanatides & Woo) through the volume's cells, testing
 * each visited cell's shape boxes. Pure maths over plain arrays, so it is unit-tested directly and
 * runs the same in a window or headless.
 *
 * Coordinates are volume cells: cell (x, y, z) spans [x, x + 1] × [y, y + 1] × [z, z + 1], which is
 * also how the content is placed in the 3D scene.
 */

import type { Vec3 } from '../types.ts';

/** A box inside one cell, in block units relative to the cell's minimum corner: [x0, y0, z0, x1, y1, z1]. */
export type Box = readonly [number, number, number, number, number, number];

export const FULL_BOX: Box = [0, 0, 0, 1, 1, 1];

/** What can be hit in one cell. */
export interface CellShape {
  readonly boxes: readonly Box[];
  /**
   * A soft shape (water, lava) is only hit when nothing solid lies behind it along the ray, so a
   * click goes through a pond to its floor but open water can still be identified.
   */
  readonly soft?: boolean;
}

export interface PickGrid {
  readonly size: Vec3;
  /** The shape of the cell at `index` (`x + z * sizeX + y * sizeX * sizeZ`), or undefined when nothing can be hit there. */
  shapeAt(index: number, x: number, y: number, z: number): CellShape | undefined;
  /** One byte per cell, non-zero = hidden: never hit. */
  readonly hidden?: Uint8Array | undefined;
}

export interface Ray {
  readonly origin: Vec3;
  /** Need not be normalised; `t` in the result is in units of its length. */
  readonly direction: Vec3;
}

export interface PickHit {
  readonly index: number;
  readonly cell: Vec3;
  /** Distance along the ray, in units of `direction`. */
  readonly t: number;
  readonly point: Vec3;
  /** The box that was hit, relative to the cell. */
  readonly box: Box;
  /** Outward normal of the face that was hit (axis-aligned unit vector). */
  readonly normal: Vec3;
  readonly soft: boolean;
}

/** Upper bound on cells visited, as a guard against a degenerate ray. */
const MAX_STEPS = 1 << 20;

/** The first block the ray hits, respecting shapes and the hidden mask; undefined on a miss. */
export function pickBlock(grid: PickGrid, ray: Ray): PickHit | undefined {
  const [sx, sy, sz] = grid.size;
  if (sx <= 0 || sy <= 0 || sz <= 0) return undefined;
  const o = ray.origin;
  const d = ray.direction;
  if (d[0] === 0 && d[1] === 0 && d[2] === 0) return undefined;

  // Clip the ray to the volume.
  const entry = slab(o, d, 0, 0, 0, sx, sy, sz);
  if (entry === undefined) return undefined;
  const tStart = Math.max(0, entry.tNear);
  if (tStart > entry.tFar) return undefined;

  const start = [o[0] + d[0] * tStart, o[1] + d[1] * tStart, o[2] + d[2] * tStart];
  const size = [sx, sy, sz];
  const cell = [0, 0, 0];
  const step = [0, 0, 0];
  const tMax = [Infinity, Infinity, Infinity];
  const tDelta = [Infinity, Infinity, Infinity];
  for (let a = 0; a < 3; a++) {
    const da = d[a]!;
    // Nudge inwards so a start exactly on the far face lands in the last cell.
    let c = Math.floor(start[a]!);
    if (da < 0 && start[a] === Math.floor(start[a]!)) c -= 1;
    cell[a] = Math.min(size[a]! - 1, Math.max(0, c));
    if (da > 0) {
      step[a] = 1;
      tMax[a] = (cell[a]! + 1 - o[a]!) / da;
      tDelta[a] = 1 / da;
    } else if (da < 0) {
      step[a] = -1;
      tMax[a] = (cell[a]! - o[a]!) / da;
      tDelta[a] = -1 / da;
    }
  }

  let soft: PickHit | undefined;
  const hidden = grid.hidden;
  for (let steps = 0; steps < MAX_STEPS; steps++) {
    const [x, y, z] = cell as [number, number, number];
    const index = x + z * sx + y * sx * sz;
    if (hidden === undefined || hidden[index] === 0) {
      const shape = grid.shapeAt(index, x, y, z);
      if (shape !== undefined && shape.boxes.length > 0) {
        const hit = hitShape(shape, index, x, y, z, o, d, tStart);
        if (hit !== undefined) {
          if (!hit.soft) return hit;
          soft ??= hit;
        }
      }
    }
    // Step to the next cell.
    let axis = 0;
    if (tMax[1]! < tMax[axis]!) axis = 1;
    if (tMax[2]! < tMax[axis]!) axis = 2;
    if (tMax[axis]! > entry.tFar) break;
    cell[axis]! += step[axis]!;
    if (cell[axis]! < 0 || cell[axis]! >= size[axis]!) break;
    tMax[axis]! += tDelta[axis]!;
  }
  return soft;
}

function hitShape(shape: CellShape, index: number, x: number, y: number, z: number, o: Vec3, d: Vec3, tMin: number): PickHit | undefined {
  let best: PickHit | undefined;
  for (const box of shape.boxes) {
    const hit = slab(o, d, x + box[0], y + box[1], z + box[2], x + box[3], y + box[4], z + box[5]);
    if (hit === undefined) continue;
    // A ray starting inside a box hits it where it starts.
    const t = Math.max(hit.tNear, tMin);
    if (t > hit.tFar) continue;
    if (best !== undefined && t >= best.t) continue;
    const normal: [number, number, number] = [0, 0, 0];
    normal[hit.axis] = d[hit.axis]! > 0 ? -1 : 1;
    best = {
      index,
      cell: [x, y, z],
      t,
      point: [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t],
      box,
      normal,
      soft: shape.soft === true,
    };
  }
  return best;
}

/** Ray against an axis-aligned box: the entry and exit distances and the axis of entry, or undefined on a miss. */
function slab(
  o: Vec3,
  d: Vec3,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
): { tNear: number; tFar: number; axis: number } | undefined {
  const lo = [x0, y0, z0];
  const hi = [x1, y1, z1];
  let tNear = -Infinity;
  let tFar = Infinity;
  let axis = 0;
  for (let a = 0; a < 3; a++) {
    const da = d[a]!;
    const oa = o[a]!;
    if (da === 0) {
      if (oa < lo[a]! || oa > hi[a]!) return undefined;
      continue;
    }
    let t0 = (lo[a]! - oa) / da;
    let t1 = (hi[a]! - oa) / da;
    if (t0 > t1) [t0, t1] = [t1, t0];
    if (t0 > tNear) {
      tNear = t0;
      axis = a;
    }
    if (t1 < tFar) tFar = t1;
    if (tNear > tFar) return undefined;
  }
  if (tFar < 0) return undefined;
  return { tNear, tFar, axis };
}
