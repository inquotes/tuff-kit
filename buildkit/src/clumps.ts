/**
 * Clumps: small touching groups of blocks, placed by seed and position alone, for mixes that read
 * as patches of wear rather than scattered dots.
 *
 * Space is cut into a grid of cells G blocks wide. Each cell may hold one clump, at a random offset
 * inside it, with a random shape from `SHAPES`. Every shape is built so that any flat, axis-aligned
 * slice through it (a wall, a floor) shows either nothing or 2 or more touching blocks, never one:
 * a 2x2x1 plate, or a 2x2x2 cube with up to two blocks taken off (never two diagonal on one face)
 * and maybe a two-block bump on one side. So a wall facing any way sees clumps of 2-6 blocks of
 * varied shape. Whether a position is in a clump depends only on the seed, the salt and the cells
 * around it, so reruns and edits elsewhere never move a clump.
 */

import { random01 } from './materials.ts';
import type { Pos } from './materials.ts';

type Cell = readonly [number, number, number];

/** A clump shape: its cells, relative to the clump's anchor, all within -1..2 on every axis. */
interface Shape {
  readonly cells: ReadonlySet<string>;
}

const k = (c: Cell): string => `${c[0]},${c[1]},${c[2]}`;

function buildShapes(): { plates: Shape[]; cubes: Shape[]; bumped: Shape[] } {
  const plates: Shape[] = [];
  for (let thin = 0; thin < 3; thin++) {
    const cells: Cell[] = [];
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      const c = [0, 0, 0];
      c[(thin + 1) % 3] = a;
      c[(thin + 2) % 3] = b;
      cells.push(c as unknown as Cell);
    }
    plates.push({ cells: new Set(cells.map(k)) });
  }
  const cube: Cell[] = [];
  for (let x = 0; x < 2; x++) for (let y = 0; y < 2; y++) for (let z = 0; z < 2; z++) cube.push([x, y, z]);
  const diff = (a: Cell, b: Cell): number => (a[0] !== b[0] ? 1 : 0) + (a[1] !== b[1] ? 1 : 0) + (a[2] !== b[2] ? 1 : 0);
  // Removals that keep every slice of the cube at 2+ touching blocks: none, one, or two that are face-adjacent or opposite corners.
  const removals: Cell[][] = [[], ...cube.map((c) => [c])];
  for (let i = 0; i < cube.length; i++) for (let j = i + 1; j < cube.length; j++) {
    const d = diff(cube[i]!, cube[j]!);
    if (d === 1 || d === 3) removals.push([cube[i]!, cube[j]!]);
  }
  const cubes = removals.map((r) => ({ cells: new Set(cube.filter((c) => !r.includes(c)).map(k)) }));
  const bumped: Shape[] = [];
  for (let axis = 0; axis < 3; axis++) {
    for (const side of [-1, 2]) {
      for (const along of [(axis + 1) % 3, (axis + 2) % 3]) {
        const fixed = 3 - axis - along;
        for (let f = 0; f < 2; f++) {
          const bump: Cell[] = [0, 1].map((v) => {
            const c = [0, 0, 0];
            c[axis] = side;
            c[along] = v;
            c[fixed] = f;
            return c as unknown as Cell;
          });
          const touching = bump.map((b) => {
            const c = [...b];
            c[axis] = side === -1 ? 0 : 1;
            return k(c as unknown as Cell);
          });
          for (const r of removals) {
            if (r.some((c) => touching.includes(k(c)))) continue;
            bumped.push({ cells: new Set([...cube.filter((c) => !r.includes(c)).map(k), ...bump.map(k)]) });
          }
        }
      }
    }
  }
  return { plates, cubes, bumped };
}

const SHAPES = buildShapes();

/** Which family of shapes a clump takes: plates are the smallest, bumped cubes the largest. */
function shapeOf(r: number, r2: number): Shape {
  const list = r < 0.4 ? SHAPES.plates : r < 0.75 ? SHAPES.cubes : SHAPES.bumped;
  return list[Math.floor(r2 * list.length)]!;
}

export interface ClumpHit {
  /** A number in [0, 1) for the whole clump: the same at every one of its positions. */
  readonly r: number;
  /** The clump's anchor position (its 2x2x2 core's lowest corner). */
  readonly anchor: Pos;
}

/** The clump covering `pos`, if any. `density` is the chance a grid cell holds a clump; `grid` its size. */
export function clumpAt(seed: number, salt: number, pos: Pos, density: number, grid: number): ClumpHit | undefined {
  const lo = pos.map((v) => Math.floor((v - grid - 1) / grid));
  const hi = pos.map((v) => Math.floor((v + 1) / grid));
  let best: { order: number; hit: ClumpHit } | undefined;
  for (let cx = lo[0]!; cx <= hi[0]!; cx++) for (let cy = lo[1]!; cy <= hi[1]!; cy++) for (let cz = lo[2]!; cz <= hi[2]!; cz++) {
    const cell: Pos = [cx, cy, cz];
    if (random01(seed, cell, salt) >= density) continue;
    const anchor: Pos = [
      cx * grid + Math.floor(random01(seed, cell, salt + 1) * grid),
      cy * grid + Math.floor(random01(seed, cell, salt + 2) * grid),
      cz * grid + Math.floor(random01(seed, cell, salt + 3) * grid),
    ];
    const shape = shapeOf(random01(seed, cell, salt + 4), random01(seed, cell, salt + 5));
    if (!shape.cells.has(`${pos[0] - anchor[0]},${pos[1] - anchor[1]},${pos[2] - anchor[2]}`)) continue;
    // Where clumps overlap, one wins everywhere they meet (the lowest order), so neither is cut into dots.
    const order = random01(seed, cell, salt + 6);
    if (best === undefined || order < best.order) best = { order, hit: { r: random01(seed, cell, salt + 7), anchor } };
  }
  return best?.hit;
}

const coverageTables = new Map<number, number[]>();

/** Share of positions clumps cover at densities 0, 0.05 … 1 (measured once per grid size on a sample). */
function coverageTable(grid: number): number[] {
  let table = coverageTables.get(grid);
  if (table === undefined) {
    table = [];
    const n = 18;
    for (let i = 0; i <= 20; i++) {
      let covered = 0;
      for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) for (let z = 0; z < n; z++) if (clumpAt(12345, 99, [x, y, z], i / 20, grid) !== undefined) covered++;
      table.push(covered / n ** 3);
    }
    coverageTables.set(grid, table);
  }
  return table;
}

/** The grid size and density that make clumps cover about `share` (0-1) of all positions. */
export function densityFor(share: number): { grid: number; density: number } {
  for (const grid of [3, 2]) {
    const table = coverageTable(grid);
    if (share > table[table.length - 1]! && grid !== 2) continue;
    for (let i = 1; i < table.length; i++) {
      if (table[i]! >= share) {
        const t = (share - table[i - 1]!) / (table[i]! - table[i - 1]! || 1);
        return { grid, density: (i - 1 + t) / 20 };
      }
    }
    return { grid, density: 1 };
  }
  return { grid: 2, density: 1 };
}

/**
 * Smooth 3D value noise in [0, 1): random values on a lattice `scale` blocks apart, blended with
 * smoothstep. Neighbouring positions get close values, so thresholds on it make wavy edges and
 * patches, not dots.
 */
export function smoothNoise(seed: number, salt: number, pos: Pos, scale: number): number {
  // Sheared, so the lattice never lines up with the block grid and edges don't run straight along it.
  const [x, y, z] = [pos[0] + 0.5, pos[1] + 0.5, pos[2] + 0.5];
  const f = [x + 0.43 * y, y + 0.37 * z, z + 0.31 * x].map((v) => v / scale);
  const i = f.map(Math.floor);
  const t = f.map((v, a) => {
    const u = v - i[a]!;
    return u * u * (3 - 2 * u);
  });
  let total = 0;
  for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) for (let dz = 0; dz < 2; dz++) {
    const w = (dx ? t[0]! : 1 - t[0]!) * (dy ? t[1]! : 1 - t[1]!) * (dz ? t[2]! : 1 - t[2]!);
    total += w * random01(seed, [i[0]! + dx, i[1]! + dy, i[2]! + dz], salt);
  }
  return Math.min(total, 0.999999);
}

let noiseQuantiles: number[] | undefined;

/** The value of `smoothNoise` (scale 3) below which a share `p` (0-1) of positions fall. */
export function noiseQuantile(p: number): number {
  if (noiseQuantiles === undefined) {
    const sample: number[] = [];
    for (let x = 0; x < 24; x++) for (let y = 0; y < 24; y++) for (let z = 0; z < 24; z++) sample.push(smoothNoise(4242, 7, [x, y, z], 3));
    noiseQuantiles = sample.sort((a, b) => a - b);
  }
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  return noiseQuantiles[Math.floor(p * (noiseQuantiles.length - 1))]!;
}

/**
 * `pick` without single dots: a position whose pick matches neither neighbour along at least two of
 * the three axes would show as a lone block in some flat slice (a wall, a floor), so it takes the
 * pick most of its six neighbours have instead. Clumps match along two axes or more and stay.
 * Still depends only on the position (and what `pick` does around it).
 */
export function withoutDots(pick: (pos: Pos) => string): (pos: Pos) => string {
  return (pos) => {
    const own = pick(pos);
    const around: string[] = [];
    let axes = 0;
    for (let a = 0; a < 3; a++) {
      const l = pick(pos.map((v, i) => (i === a ? v - 1 : v)) as unknown as Pos);
      const h = pick(pos.map((v, i) => (i === a ? v + 1 : v)) as unknown as Pos);
      around.push(l, h);
      if (l === own || h === own) axes++;
    }
    if (axes >= 2) return own;
    const counts = new Map<string, number>();
    for (const b of around) counts.set(b, (counts.get(b) ?? 0) + 1);
    return [...counts.entries()].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))[0]![0];
  };
}
