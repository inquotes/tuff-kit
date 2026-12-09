/** Positions, directions and the map of placed blocks. */

import type { Pos } from './materials.ts';

export type Direction = 'north' | 'east' | 'south' | 'west';
export const HORIZONTAL: readonly Direction[] = ['north', 'east', 'south', 'west'];

/** Minecraft's axes: +x east, +y up, +z south. */
export const STEP: Readonly<Record<Direction | 'up' | 'down', Pos>> = {
  north: [0, 0, -1],
  south: [0, 0, 1],
  east: [1, 0, 0],
  west: [-1, 0, 0],
  up: [0, 1, 0],
  down: [0, -1, 0],
};

export function isDirection(value: unknown): value is Direction {
  return typeof value === 'string' && (HORIZONTAL as readonly string[]).includes(value);
}

export function opposite(d: Direction): Direction {
  return HORIZONTAL[(HORIZONTAL.indexOf(d) + 2) % 4]!;
}
/** Clockwise seen from above: north → east. */
export function clockwise(d: Direction): Direction {
  return HORIZONTAL[(HORIZONTAL.indexOf(d) + 1) % 4]!;
}
/** Counter-clockwise seen from above: north → west. */
export function counterClockwise(d: Direction): Direction {
  return HORIZONTAL[(HORIZONTAL.indexOf(d) + 3) % 4]!;
}
export function axisOf(d: Direction): 'x' | 'z' {
  return d === 'east' || d === 'west' ? 'x' : 'z';
}

export function add(p: Pos, q: Pos): Pos {
  return [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
}
export function step(p: Pos, d: Direction | 'up' | 'down', n = 1): Pos {
  const s = STEP[d];
  return [p[0] + s[0] * n, p[1] + s[1] * n, p[2] + s[2] * n];
}

export function key(p: Pos): string {
  return `${p[0]},${p[1]},${p[2]}`;
}
export function unkey(k: string): Pos {
  const [x, y, z] = k.split(',').map(Number);
  return [x!, y!, z!];
}

export function formatPos(p: Pos): string {
  return `(${p[0]}, ${p[1]}, ${p[2]})`;
}

/** The inclusive box between two corners given in any order. */
export function box(a: Pos, b: Pos): { min: Pos; max: Pos } {
  return {
    min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
    max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
  };
}

/** Every position of the inclusive box, y then z then x (the order a Region stores cells in). */
export function* positions(min: Pos, max: Pos): Generator<Pos> {
  for (let y = min[1]; y <= max[1]; y++) for (let z = min[2]; z <= max[2]; z++) for (let x = min[0]; x <= max[0]; x++) yield [x, y, z];
}

/** Sorts positions y, then z, then x: the order used for everything written, so output never depends on placing order. */
export function comparePos(a: Pos, b: Pos): number {
  return a[1] - b[1] || a[2] - b[2] || a[0] - b[0];
}
