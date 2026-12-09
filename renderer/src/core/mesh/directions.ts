import type { Direction } from '../types.ts';

/**
 * Directions as small integers, in the game's `Direction` order: down, up, north, south, west,
 * east. The mesher stores these in typed arrays, so it works with indices, not names.
 */
export const DOWN = 0;
export const UP = 1;
export const NORTH = 2;
export const SOUTH = 3;
export const WEST = 4;
export const EAST = 5;

/** A direction index 0–5. */
export type Dir = 0 | 1 | 2 | 3 | 4 | 5;

export const DIRECTION_NAMES: readonly Direction[] = ['down', 'up', 'north', 'south', 'west', 'east'];

const BY_NAME: Readonly<Record<Direction, Dir>> = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };

export function dirOf(name: Direction): Dir {
  return BY_NAME[name];
}

/** Unit vector of each direction. */
export const DIR_VECTORS: readonly (readonly [number, number, number])[] = [
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1],
  [-1, 0, 0],
  [1, 0, 0],
];

export const OPPOSITE: readonly Dir[] = [UP, DOWN, SOUTH, NORTH, EAST, WEST];

/** Axis of each direction: 0 = x, 1 = y, 2 = z. */
export const DIR_AXIS: readonly (0 | 1 | 2)[] = [1, 1, 2, 2, 0, 0];

/** Whether the direction points along +axis. */
export const DIR_POSITIVE: readonly boolean[] = [false, true, false, true, false, true];

/**
 * The direction whose unit vector has the largest positive dot product with (x, y, z), or -1
 * when the vector is zero or not finite (the game's `FaceBakery.findClosestDirection`; ties go
 * to the earlier direction).
 */
export function nearestDirection(x: number, y: number, z: number): Dir | -1 {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return -1;
  let best: Dir | -1 = -1;
  let bestDot = 0;
  for (let d = 0 as Dir; d < 6; d = (d + 1) as Dir) {
    const v = DIR_VECTORS[d]!;
    const dot = x * v[0] + y * v[1] + z * v[2];
    if (dot >= 0 && dot > bestDot) {
      bestDot = dot;
      best = d;
    }
  }
  return best;
}
