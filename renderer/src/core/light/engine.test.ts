import { describe, expect, it } from 'vitest';
import type { BlockState, Vec3 } from '../types.ts';
import { computeLight, type LightField } from './engine.ts';
import { buildLightTables } from './tables.ts';

/** A test volume: air everywhere, blocks placed by name with optional properties. */
class Scene {
  readonly states: BlockState[] = [{ name: 'minecraft:air', properties: {} }];
  readonly cells: Uint32Array;
  readonly size: Vec3;
  constructor(size: Vec3) {
    this.size = size;
    this.cells = new Uint32Array(size[0] * size[1] * size[2]);
  }

  set(x: number, y: number, z: number, block: string): this {
    const [name, props = ''] = block.split('[');
    const properties = Object.fromEntries(
      props.replace(']', '').split(',').filter(Boolean).map((p) => p.split('=') as [string, string]),
    );
    const key = JSON.stringify([name, properties]);
    let i = this.states.findIndex((s) => JSON.stringify([s.name, s.properties]) === key);
    if (i < 0) i = this.states.push({ name: `minecraft:${name}`, properties }) - 1;
    this.cells[x + z * this.size[0] + y * this.size[0] * this.size[2]] = i;
    return this;
  }

  fill(from: Vec3, to: Vec3, block: string): this {
    for (let y = from[1]; y <= to[1]; y++)
      for (let z = from[2]; z <= to[2]; z++) for (let x = from[0]; x <= to[0]; x++) this.set(x, y, z, block);
    return this;
  }

  /** A stone shell over the given box, hollow inside. */
  box(from: Vec3, to: Vec3, block = 'stone'): this {
    this.fill(from, to, block);
    return this.fill([from[0] + 1, from[1] + 1, from[2] + 1], [to[0] - 1, to[1] - 1, to[2] - 1], 'air');
  }

  light(): LightField {
    return computeLight({ size: this.size, cells: this.cells, ...buildLightTables(this.states) });
  }
}

/**
 * The same rules computed the slow, obvious way over the volume and its one-cell border: sky
 * sources by scanning columns, then relaxing every cell against its neighbours until nothing
 * changes.
 */
function relax(scene: Scene): (x: number, y: number, z: number) => [number, number] {
  const t = buildLightTables(scene.states);
  const [sx, sy, sz] = scene.size;
  const X = sx + 2, Y = sy + 2, Z = sz + 2;
  const idx = (x: number, y: number, z: number): number => x + 1 + (z + 1) * X + (y + 1) * X * Z;
  const stateAt = (x: number, y: number, z: number): number =>
    x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz ? 0 : scene.cells[x + z * sx + y * sx * sz]!;
  const side = (s: number, d: number): number => (t.occlusion[s]! >>> (4 * d)) & 0xf;
  const sky = new Uint8Array(X * Y * Z);
  const block = new Uint8Array(X * Y * Z);
  for (let z = -1; z <= sz; z++)
    for (let x = -1; x <= sx; x++) {
      let above = -1;
      for (let y = sy; y >= -1; y--) {
        const s = stateAt(x, y, z);
        if (t.dampening[s] !== 0) break;
        if (above >= 0 && (side(above, 0) | side(s, 1)) === 0xf) break;
        sky[idx(x, y, z)] = 15;
        above = s;
      }
    }
  for (let y = -1; y <= sy; y++)
    for (let z = -1; z <= sz; z++)
      for (let x = -1; x <= sx; x++) block[idx(x, y, z)] = t.emission[stateAt(x, y, z)]!;
  const dirs: Vec3[] = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
  for (let changed = true; changed; ) {
    changed = false;
    for (let y = -1; y <= sy; y++)
      for (let z = -1; z <= sz; z++)
        for (let x = -1; x <= sx; x++) {
          const s = stateAt(x, y, z);
          dirs.forEach(([dx, dy, dz], d) => {
            const [nx, ny, nz] = [x + dx, y + dy, z + dz];
            if (nx < -1 || ny < -1 || nz < -1 || nx > sx || ny > sy || nz > sz) return;
            const n = stateAt(nx, ny, nz);
            if ((side(s, d) | side(n, d ^ 1)) === 0xf) return;
            const cost = Math.max(1, t.dampening[n]!);
            for (const level of [sky, block]) {
              const next = level[idx(x, y, z)]! - cost;
              if (next > level[idx(nx, ny, nz)]!) {
                level[idx(nx, ny, nz)] = next;
                changed = true;
              }
            }
          });
        }
  }
  return (x, y, z) => [sky[idx(x, y, z)]!, block[idx(x, y, z)]!];
}

/** A small seeded random number generator, 0 ≤ n < 1. */
function mulberry32(seed: number): () => number {
  return () => {
    let t = (seed = (seed + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const at = (f: LightField, x: number, y: number, z: number): [sky: number, block: number] => [
  f.skyAt(x, y, z),
  f.blockAt(x, y, z),
];

describe('computeLight', () => {
  it('lights open air with full sky and no block light', () => {
    const f = new Scene([4, 4, 4]).light();
    expect(f.sky.every((v) => v === 15)).toBe(true);
    expect(f.block.every((v) => v === 0)).toBe(true);
  });

  it('drops torch light by one per step of Manhattan distance', () => {
    const f = new Scene([21, 21, 21]).set(10, 10, 10, 'torch').light();
    expect(f.blockAt(10, 10, 10)).toBe(14);
    expect(f.blockAt(11, 10, 10)).toBe(13);
    expect(f.blockAt(10, 13, 10)).toBe(11);
    expect(f.blockAt(12, 7, 11)).toBe(8);
    expect(f.blockAt(10, 10, 0)).toBe(4);
    expect(f.blockAt(0, 10, 0)).toBe(0); // distance 20
    for (let d = 0; d <= 10; d++) expect(f.blockAt(10 + d, 10, 10)).toBe(Math.max(0, 14 - d));
  });

  it('keeps a sealed box dark, and its torch inside', () => {
    const dark = new Scene([7, 7, 7]).box([0, 0, 0], [6, 6, 6]).light();
    expect(at(dark, 3, 3, 3)).toEqual([0, 0]);
    expect(at(dark, 1, 1, 1)).toEqual([0, 0]);
    expect(at(dark, 3, 7, 3)).toEqual([15, 0]);

    const lit = new Scene([7, 7, 7]).box([0, 0, 0], [6, 6, 6]).set(3, 3, 3, 'torch').light();
    expect(at(lit, 3, 3, 3)).toEqual([0, 14]);
    expect(at(lit, 1, 1, 1)).toEqual([0, 8]);
    expect(lit.blockAt(3, 3, 0)).toBe(0); // the wall
    expect(lit.blockAt(3, 3, -1)).toBe(0); // nothing leaks out
  });

  it('lets sky light in through a doorway, fading inward', () => {
    // A 7×5×7 room, door two high in the north wall at x = 3.
    const f = new Scene([7, 5, 7]).box([0, 0, 0], [6, 4, 6]).fill([3, 1, 0], [3, 2, 0], 'air').light();
    expect(f.skyAt(3, 1, -1)).toBe(15);
    expect(f.skyAt(3, 1, 0)).toBe(14);
    expect(f.skyAt(3, 2, 0)).toBe(14);
    expect(f.skyAt(3, 1, 1)).toBe(13);
    expect(f.skyAt(3, 1, 5)).toBe(9);
    expect(f.skyAt(1, 3, 5)).toBe(6); // eight steps from the top of the door
    expect(f.skyAt(3, 3, 1)).toBe(12);
  });

  it('shades the ground under an overhang by distance to open sky', () => {
    // Stone floor, a roof over x 0–4, walls closing the roofed part on three sides.
    const s = new Scene([9, 4, 9]).fill([0, 0, 0], [8, 0, 8], 'stone').fill([0, 3, 0], [4, 3, 8], 'stone');
    s.fill([0, 1, 0], [0, 2, 8], 'stone').fill([0, 1, 0], [4, 2, 0], 'stone').fill([0, 1, 8], [4, 2, 8], 'stone');
    const f = s.light();
    expect(f.skyAt(5, 1, 4)).toBe(15);
    expect(f.skyAt(4, 1, 4)).toBe(14);
    expect(f.skyAt(1, 1, 4)).toBe(11);
    expect(f.skyAt(1, 2, 1)).toBe(11);
    expect(f.skyAt(2, 4, 2)).toBe(15); // on the roof
  });

  it('dims sky light by one per block down water and leaves', () => {
    for (const block of ['water[level=0]', 'oak_leaves[distance=1,persistent=true,waterlogged=false]']) {
      // A one-wide well, ten deep, walled in stone.
      const s = new Scene([3, 11, 3]).fill([0, 0, 0], [2, 10, 2], 'stone').fill([1, 1, 1], [1, 10, 1], block);
      const f = s.light();
      for (let d = 0; d < 10; d++) expect(f.skyAt(1, 10 - d, 1), `${block} depth ${d}`).toBe(14 - d);
    }
  });

  it('lets sky straight down through glass and other clear blocks', () => {
    const s = new Scene([3, 6, 3]).fill([0, 0, 0], [2, 5, 2], 'stone').fill([1, 1, 1], [1, 5, 1], 'air');
    s.set(1, 5, 1, 'glass').set(1, 4, 1, 'oak_fence[east=false,north=false,south=false,west=false,waterlogged=false]');
    expect(s.light().skyAt(1, 1, 1)).toBe(15);
  });

  it('blocks light through the full side of a slab or stair, not the half sides', () => {
    const room = (roof: string): Scene =>
      new Scene([5, 4, 5]).box([0, 0, 0], [4, 4, 4]).fill([1, 3, 1], [3, 3, 3], 'stone').set(2, 3, 2, roof);
    const bottom = room('smooth_stone_slab[type=bottom,waterlogged=false]').light();
    expect(bottom.skyAt(2, 3, 2)).toBe(15); // the slab cell itself sees the sky
    expect(bottom.skyAt(2, 2, 2)).toBe(0);
    const top = room('smooth_stone_slab[type=top,waterlogged=false]').light();
    expect(top.skyAt(2, 3, 2)).toBe(0);
    expect(top.skyAt(2, 2, 2)).toBe(0);
    const stair = room('oak_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]').light();
    expect(stair.skyAt(2, 3, 2)).toBe(15);
    expect(stair.skyAt(2, 2, 2)).toBe(0);

    // Sideways: two bottom slabs leave the top half open; bottom + top close the face.
    const side = (a: string, b: string): number => {
      const s = new Scene([5, 3, 3]).fill([0, 0, 0], [4, 2, 2], 'stone').fill([1, 1, 1], [3, 1, 1], 'air');
      s.set(4, 1, 1, 'air').set(1, 1, 1, a).set(2, 1, 1, b);
      return s.set(1, 2, 1, 'stone').light().skyAt(1, 1, 1);
    };
    expect(side('stone_slab[type=bottom,waterlogged=false]', 'stone_slab[type=bottom,waterlogged=false]')).toBe(11);
    expect(side('stone_slab[type=bottom,waterlogged=false]', 'stone_slab[type=top,waterlogged=false]')).toBe(0);
  });

  it('gives emitters their level even inside opaque blocks', () => {
    const f = new Scene([5, 5, 5])
      .set(2, 2, 2, 'glowstone')
      .set(0, 0, 0, 'furnace[facing=north,lit=true]')
      .set(4, 4, 4, 'furnace[facing=north,lit=false]')
      .light();
    expect(f.blockAt(2, 2, 2)).toBe(15);
    expect(f.blockAt(2, 3, 2)).toBe(14);
    expect(f.blockAt(0, 0, 0)).toBe(13);
    expect(f.blockAt(4, 4, 4)).toBe(0); // opaque and unlit: light doesn't enter
  });

  it('reads the border exactly and beyond it as open void', () => {
    const s = new Scene([9, 1, 9]).fill([0, 0, 0], [8, 0, 8], 'stone').set(0, 0, 4, 'glowstone');
    const f = s.light();
    expect(f.skyAt(4, -1, 4)).toBe(10); // under the floor, five from its edge
    expect(f.skyAt(4, -20, 4)).toBe(10);
    expect(f.skyAt(-1, -1, 4)).toBe(15);
    expect(f.skyAt(-30, -30, -30)).toBe(15);
    expect(f.skyAt(4, 5, 4)).toBe(15);
    expect(f.blockAt(-1, 0, 4)).toBe(14);
    expect(f.blockAt(-2, 0, 4)).toBe(0);
  });

  it('matches a plain relaxation of the same rules on random scenes', () => {
    const palette = [
      'stone', 'glass', 'torch', 'glowstone', 'water[level=0]', 'oak_leaves[distance=1,persistent=true,waterlogged=false]',
      'stone_slab[type=bottom,waterlogged=false]', 'stone_slab[type=top,waterlogged=false]',
      'oak_stairs[facing=east,half=top,shape=straight,waterlogged=false]',
      'oak_stairs[facing=south,half=bottom,shape=outer_left,waterlogged=false]',
      'snow[layers=5]', 'farmland[moisture=0]', 'sea_lantern', 'lantern[hanging=false,waterlogged=false]',
    ];
    const random = mulberry32(7);
    for (let round = 0; round < 12; round++) {
      const size: Vec3 = [3 + Math.floor(random() * 8), 3 + Math.floor(random() * 8), 3 + Math.floor(random() * 8)];
      const scene = new Scene(size);
      const density = 0.2 + random() * 0.6;
      for (let y = 0; y < size[1]; y++)
        for (let z = 0; z < size[2]; z++)
          for (let x = 0; x < size[0]; x++)
            if (random() < density) scene.set(x, y, z, palette[Math.floor(random() * palette.length)]!);
      const f = scene.light();
      const ref = relax(scene);
      for (let y = -1; y <= size[1]; y++)
        for (let z = -1; z <= size[2]; z++)
          for (let x = -1; x <= size[0]; x++) {
            const r = ref(x, y, z);
            expect([f.skyAt(x, y, z), f.blockAt(x, y, z)], `round ${round} at ${x},${y},${z}`).toEqual(r);
          }
    }
  });

  it('lights hidden cells as air, exactly as if they had been taken out', () => {
    const random = mulberry32(11);
    const palette = ['stone', 'glass', 'torch', 'glowstone', 'stone_slab[type=bottom,waterlogged=false]', 'oak_leaves[distance=1,persistent=true,waterlogged=false]'];
    for (let round = 0; round < 6; round++) {
      const size: Vec3 = [6, 7, 5];
      const scene = new Scene(size);
      for (let y = 0; y < size[1]; y++)
        for (let z = 0; z < size[2]; z++)
          for (let x = 0; x < size[0]; x++) if (random() < 0.6) scene.set(x, y, z, palette[Math.floor(random() * palette.length)]!);
      const hidden = new Uint8Array(scene.cells.length);
      for (let i = 0; i < hidden.length; i++) hidden[i] = random() < 0.3 ? 1 : 0;
      const tables = buildLightTables(scene.states);
      const masked = computeLight({ size, cells: scene.cells, hidden, ...tables });
      const removed = computeLight({ size, cells: scene.cells.map((c, i) => (hidden[i] ? 0 : c)), ...tables });
      expect(masked.sky).toEqual(removed.sky);
      expect(masked.block).toEqual(removed.block);
    }
  });

  it('lights a 4M-cell volume with 100k blocks quickly', () => {
    const size: Vec3 = [160, 160, 160];
    const states = ['air', 'stone', 'glass', 'oak_slab[type=bottom,waterlogged=false]', 'water[level=0]', 'glowstone', 'torch']
      .map((block) => new Scene([1, 1, 1]).set(0, 0, 0, block).states.at(-1)!);
    const tables = buildLightTables(states);
    const random = mulberry32(1);
    const at = (x: number, y: number, z: number): number => x + z * 160 + y * 160 * 160;

    // A build: a 100×100 floor and hollow rooms of stone and glass with a lamp in each.
    const build = new Uint32Array(160 ** 3);
    let placed = 0;
    for (let x = 30; x < 130; x++) for (let z = 30; z < 130; z++, placed++) build[at(x, 20, z)] = 1;
    while (placed < 100_000) {
      const x0 = 30 + Math.floor(random() * 90), z0 = 30 + Math.floor(random() * 90), y0 = 21 + Math.floor(random() * 100);
      const w = 4 + Math.floor(random() * 8), h = 3 + Math.floor(random() * 5);
      for (let y = y0; y < y0 + h; y++)
        for (let z = z0; z < Math.min(160, z0 + w); z++)
          for (let x = x0; x < Math.min(160, x0 + w); x++) {
            if (x > x0 && x < x0 + w - 1 && z > z0 && z < z0 + w - 1 && y > y0 && y < y0 + h - 1) continue;
            build[at(x, y, z)] = random() < 0.1 ? 2 : 1;
            placed++;
          }
      build[at(x0 + 1, y0 + 1, z0 + 1)] = 5;
    }
    // Scattered: 100k blocks at random, 1% light sources.
    const scattered = new Uint32Array(160 ** 3);
    for (let i = 0; i < 100_000; i++) {
      const r = random();
      scattered[Math.floor(random() * scattered.length)] = r < 0.85 ? 1 : r < 0.9 ? 2 : r < 0.95 ? 3 : r < 0.99 ? 4 : 5;
    }
    // Torches: a third of the 100k blocks emit, so block light fills the whole volume.
    const torches = new Uint32Array(160 ** 3);
    for (let i = 0; i < 100_000; i++) torches[Math.floor(random() * torches.length)] = [1, 4, 6][i % 3]!;

    // The fastest of five runs: other test files share the machine, and a busy moment only ever
    // makes a run slower, so the minimum is the figure least disturbed by load.
    const fastest = (cells: Uint32Array): number => {
      const input = { size, cells, ...tables };
      for (let i = 0; i < 2; i++) computeLight(input);
      return Math.min(
        ...Array.from({ length: 5 }, () => {
          const start = performance.now();
          computeLight(input);
          return performance.now() - start;
        }),
      );
    };
    const t = { build: fastest(build), scattered: fastest(scattered), torches: fastest(torches) };
    console.log(
      `computeLight 160³ = 4.1M cells, 100k blocks, fastest of 5: build ${t.build.toFixed(1)} ms, ` +
        `scattered ${t.scattered.toFixed(1)} ms, a third torches ${t.torches.toFixed(1)} ms`,
    );
    // Catches an order-of-magnitude regression only (it is about 100 ms here); see the log for the real figure.
    expect(t.build).toBeLessThan(1500);
  }, 60_000); // 21 runs of a 4M-cell volume: well past the default 5 s when the machine is busy
});
