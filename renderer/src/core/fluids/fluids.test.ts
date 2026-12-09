import { describe, expect, it } from 'vitest';
import { TRANSLUCENT } from '../mesh/bake.ts';
import type { CellQuad } from '../mesh/sources.ts';
import { OVERLAY, SOLID } from './blockFacts.ts';
import { cornerHeights, emitFluid, flowOf, scaleRgb, type FluidLook, type FluidNeighbourhood } from './fluidGeometry.ts';
import { amountOf, fluidCode, fluidOf, isFalling, kindOf, LAVA, WATER } from './fluidState.ts';
import { emitEndGateway, emitEndPortal } from './portal.ts';
import { sideCovers } from './source.ts';
import { readBlockTag } from './tags.ts';
import { layerColors, layerTransform } from '../../scene/portalMesh.ts';

const F = Math.fround;
const SRC = fluidCode(WATER, 8, false);
const flowing = (level: number) => fluidCode(WATER, 8 - level, false);

type Shape = 'full' | 'slab' | 'none';
interface Cell {
  fluid?: number;
  facts?: number;
  shape?: Shape;
}
const STONE: Cell = { facts: SOLID, shape: 'full' };
const GLASS: Cell = { facts: SOLID | OVERLAY, shape: 'none' };
const BOTTOM_SLAB: Cell = { facts: SOLID, shape: 'slab' };

/** A sparse world; everything not set is air. The neighbourhood is centred on `at`. */
class World {
  private readonly cells = new Map<string, Cell>();
  set(x: number, y: number, z: number, cell: Cell): this {
    this.cells.set(`${x},${y},${z}`, cell);
    return this;
  }
  get(x: number, y: number, z: number): Cell {
    return this.cells.get(`${x},${y},${z}`) ?? {};
  }
  at(x: number, y: number, z: number): FluidNeighbourhood {
    const cell = (dx: number, dy: number, dz: number) => this.get(x + dx, y + dy, z + dz);
    return {
      fluid: (dx, dy, dz) => cell(dx, dy, dz).fluid ?? 0,
      facts: (dx, dy, dz) => cell(dx, dy, dz).facts ?? 0,
      solidRender: (dx, dy, dz) => cell(dx, dy, dz).shape === 'full',
      covers: (dx, dy, dz, side, rows) => {
        const shape = cell(dx, dy, dz).shape;
        if (shape === 'full') return true;
        if (shape !== 'slab') return false;
        if (side === 0) return true;
        if (side === 1) return false;
        return rows <= 8;
      },
    };
  }
}

/** A stone floor under (x0..x1, z0..z1) at y = -1. */
function floor(world: World, x0: number, x1: number, z0: number, z1: number): World {
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) world.set(x, -1, z, STONE);
  return world;
}

const LOOK: FluidLook = {
  still: 'still',
  flowing: 'flow',
  overlay: 'overlay',
  layer: TRANSLUCENT,
  tint: 0x3f76e4,
  emission: 0,
};

interface Captured {
  texture: string;
  positions: number[];
  uvs: number[];
  color: number;
}
function capture(n: FluidNeighbourhood, look = LOOK): Captured[] {
  const quads: Captured[] = [];
  emitFluid(n, look, {
    quad: (q: CellQuad) => quads.push({ texture: q.texture, positions: Array.from(q.positions), uvs: Array.from(q.uvs), color: q.color }),
  });
  return quads;
}
/** Quads facing roughly along the axis vector (by the normal of corners 0, 1, 2). */
function facing(quads: Captured[], nx: number, ny: number, nz: number): Captured[] {
  return quads.filter((q) => {
    const p = q.positions;
    const ax = p[3]! - p[0]!, ay = p[4]! - p[1]!, az = p[5]! - p[2]!;
    const bx = p[6]! - p[0]!, by = p[7]! - p[1]!, bz = p[8]! - p[2]!;
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    return cx * nx + cy * ny + cz * nz > 1e-6;
  });
}

const EAST_X = 1 - F(0.001);
const WEST_X = F(0.001);
/** Quads lying in the plane x = `x` (the inset east or west side). */
function onPlaneX(quads: Captured[], x: number): Captured[] {
  return quads.filter((q) => [0, 3, 6, 9].every((i) => q.positions[i] === x));
}

describe('fluid states', () => {
  it('reads water and lava levels: source, flowing, falling', () => {
    const water = (level: string) => fluidOf({ name: 'minecraft:water', properties: { level } });
    expect([kindOf(water('0')), amountOf(water('0')), isFalling(water('0'))]).toEqual([WATER, 8, false]);
    expect(amountOf(water('3'))).toBe(5);
    expect(amountOf(water('7'))).toBe(1);
    expect([amountOf(water('8')), isFalling(water('8'))]).toEqual([8, true]);
    expect([amountOf(water('15')), isFalling(water('15'))]).toEqual([8, true]);
    const lava = fluidOf({ name: 'minecraft:lava', properties: { level: '2' } });
    expect([kindOf(lava), amountOf(lava)]).toEqual([LAVA, 6]);
  });

  it('finds the water in waterlogged and always-watery blocks', () => {
    const source = fluidCode(WATER, 8, false);
    expect(fluidOf({ name: 'minecraft:oak_stairs', properties: { facing: 'east', waterlogged: 'true' } })).toBe(source);
    expect(fluidOf({ name: 'minecraft:oak_stairs', properties: { facing: 'east', waterlogged: 'false' } })).toBe(0);
    for (const name of ['kelp', 'kelp_plant', 'seagrass', 'tall_seagrass', 'bubble_column']) {
      expect(fluidOf({ name: `minecraft:${name}`, properties: { age: '3', half: 'lower', drag: 'true' } })).toBe(source);
    }
    expect(fluidOf({ name: 'minecraft:stone', properties: {} })).toBe(0);
    expect(fluidOf({ name: 'minecraft:sea_pickle', properties: { pickles: '1', waterlogged: 'false' } })).toBe(0);
  });
});

describe('corner heights', () => {
  it('a source next to air on every side: (8/9 × 10) / 12', () => {
    const world = floor(new World(), -1, 1, -1, 1).set(0, 0, 0, { fluid: SRC });
    const expected = F(F(F(8 / 9) * 10) / 12);
    expect(expected).toBeCloseTo(0.7407407, 6);
    expect(cornerHeights(world.at(0, 0, 0))).toEqual([expected, expected, expected, expected]);
  });

  it('a source in a pool: 8/9 everywhere, also at the walls', () => {
    const world = floor(new World(), -1, 3, -1, 3);
    for (let x = 0; x < 3; x++) for (let z = 0; z < 3; z++) world.set(x, 0, z, { fluid: SRC });
    for (let i = -1; i <= 3; i++) {
      world.set(i, 0, -1, STONE).set(i, 0, 3, STONE).set(-1, 0, i, STONE).set(3, 0, i, STONE);
    }
    // (4 × 8/9 × 10) / 40 in float: 8/9 to within one float step.
    for (const h of cornerHeights(world.at(1, 0, 1))) expect(h).toBeCloseTo(8 / 9, 6);
    // Corner cell: stone sides are left out (−1), so only its own height counts there.
    for (const h of cornerHeights(world.at(0, 0, 0))) expect(h).toBeCloseTo(8 / 9, 6);
  });

  it('a pool edge open to air drops to the air side', () => {
    const world = floor(new World(), -1, 3, -1, 1);
    for (let x = 0; x < 3; x++) world.set(x, 0, 0, { fluid: SRC });
    // East cell (x = 2), air to the east, north and south.
    const [ne, nw] = cornerHeights(world.at(2, 0, 0));
    expect(ne).toBeCloseTo(0.7407407, 6); // self + two air sides
    // NW: west neighbour is a source, so the diagonal (air, 0) is read too: (8.889 + 8.889) / 22.
    expect(nw).toBeCloseTo(F(F(F(F(8 / 9) * 10) * 2) / 22), 6);
  });

  it('flowing levels down a slope: weights 10 for ≥ 0.8, 1 below', () => {
    // A stream along +x: source, level 1, level 2, on stone, air either side.
    const world = floor(new World(), -1, 3, -1, 1)
      .set(0, 0, 0, { fluid: SRC })
      .set(1, 0, 0, { fluid: flowing(1) })
      .set(2, 0, 0, { fluid: flowing(2) });
    const [ne, nw, se, sw] = cornerHeights(world.at(1, 0, 0));
    const self = 7 / 9;
    const east = 6 / 9;
    const src = 8 / 9;
    // NE: diagonal air (0, weight 1), self, east, north air: (0 + 7/9 + 6/9 + 0) / 4.
    expect(ne).toBeCloseTo((self + east) / 4, 5);
    expect(se).toBeCloseTo((self + east) / 4, 5);
    // NW: diagonal air, self, west source ×10, north air: (7/9 + 80/9) / 13.
    expect(nw).toBeCloseTo((self + src * 10) / 13, 5);
    expect(sw).toBeCloseTo(nw, 6);
  });

  it('fluid above: the cell is full, and a neighbour with fluid above makes the shared corners full', () => {
    const world = floor(new World(), -1, 2, -1, 1).set(0, 0, 0, { fluid: SRC }).set(0, 1, 0, { fluid: SRC });
    expect(cornerHeights(world.at(0, 0, 0))).toEqual([1, 1, 1, 1]);
    world.set(1, 0, 0, { fluid: flowing(1) });
    const [ne, nw, se, sw] = cornerHeights(world.at(1, 0, 0));
    expect([nw, sw]).toEqual([1, 1]);
    expect(ne).toBeLessThan(1);
    expect(se).toBeLessThan(1);
  });
});

describe('flow', () => {
  it('runs from the source towards lower levels', () => {
    const world = floor(new World(), -1, 3, -1, 1)
      .set(0, 0, 0, { fluid: SRC })
      .set(1, 0, 0, { fluid: flowing(1) })
      .set(2, 0, 0, { fluid: flowing(2) });
    const [x, y, z] = flowOf(world.at(1, 0, 0));
    expect(x).toBeCloseTo(1, 6);
    expect(y).toBe(0);
    expect(z).toBeCloseTo(0, 6);
    // A lone source on a floor has no flow; over an edge (air with water below) it flows that way.
    expect(flowOf(world.at(0, 0, 0))[0]).toBeGreaterThan(0);
    const lone = floor(new World(), -1, 1, -1, 1).set(0, 0, 0, { fluid: SRC });
    expect(flowOf(lone.at(0, 0, 0))).toEqual([0, 0, 0]);
  });

  it('turns the flowing texture to the flow; still texture when there is none', () => {
    const world = floor(new World(), -1, 3, -1, 1)
      .set(0, 0, 0, { fluid: SRC })
      .set(1, 0, 0, { fluid: flowing(1) })
      .set(2, 0, 0, { fluid: flowing(2) });
    const top = facing(capture(world.at(1, 0, 0)), 0, 1, 0)[0]!;
    expect(top.texture).toBe('flow');
    // Flow east: v runs from 0.25 on the west corners to 0.75 on the east ones.
    expect(top.uvs.map((v) => Math.round(v * 100) / 100)).toEqual([0.75, 0.25, 0.25, 0.25, 0.25, 0.75, 0.75, 0.75]);
    const lone = floor(new World(), -1, 1, -1, 1).set(0, 0, 0, { fluid: SRC });
    const still = facing(capture(lone.at(0, 0, 0)), 0, 1, 0)[0]!;
    expect(still.texture).toBe('still');
    expect(still.uvs).toEqual([0, 0, 0, 1, 1, 1, 1, 0]);
  });
});

describe('faces', () => {
  it('a source in open air: top (both sides), four double-sided sides, no bottom on stone', () => {
    const world = floor(new World(), -1, 1, -1, 1).set(0, 0, 0, { fluid: SRC });
    const quads = capture(world.at(0, 0, 0));
    expect(facing(quads, 0, 1, 0)).toHaveLength(1);
    expect(facing(quads, 0, -1, 0)).toHaveLength(1); // the top seen from below
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) expect(facing(quads, x, 0, z)).toHaveLength(2);
    expect(quads).toHaveLength(2 + 8);
    // Top corners 0.001 below the surface height; sides inset 0.001.
    const top = facing(quads, 0, 1, 0)[0]!;
    expect(top.positions[1]).toBeCloseTo(F(0.7407407) - 0.001, 6);
    const north = quads.find((q) => q.positions[2] === F(0.001) && q.positions[0] === 0)!;
    expect(north.texture).toBe('flow');
    expect(north.positions[7]).toBe(0); // bottom at 0: no bottom face drawn
  });

  it('no faces between cells of the same fluid, none against stone', () => {
    const world = floor(new World(), -1, 2, -1, 1).set(0, 0, 0, { fluid: SRC }).set(1, 0, 0, { fluid: SRC }).set(-1, 0, 0, STONE);
    const quads = capture(world.at(0, 0, 0));
    expect(onPlaneX(quads, EAST_X)).toHaveLength(0);
    expect(onPlaneX(quads, WEST_X)).toHaveLength(0);
    expect(onPlaneX(quads, EAST_X).length + facing(quads, 0, 0, 1).length).toBe(2); // only the south side, both ways
  });

  it('against glass: the overlay texture, one-sided', () => {
    const world = floor(new World(), -1, 1, -1, 1).set(0, 0, 0, { fluid: SRC }).set(1, 0, 0, GLASS);
    const east = onPlaneX(capture(world.at(0, 0, 0)), EAST_X);
    expect(east).toHaveLength(1);
    expect(east[0]!.texture).toBe('overlay');
  });

  it('a slab next to a source hides only the part of the side it covers', () => {
    // A full source (top at 8/9 − 0.001 = 0.888) is taller than a slab (0.5): drawn.
    const world = floor(new World(), -1, 1, -1, 1).set(0, 0, 0, { fluid: SRC }).set(1, 0, 0, BOTTOM_SLAB);
    expect(onPlaneX(capture(world.at(0, 0, 0)), EAST_X)).toHaveLength(2);
    // Flowing level 5 (amount 3) reaches ≤ 0.5 at every corner: hidden by the slab.
    const low = floor(new World(), -1, 1, -1, 1).set(0, 0, 0, { fluid: flowing(5) }).set(1, 0, 0, BOTTOM_SLAB);
    expect(onPlaneX(capture(low.at(0, 0, 0)), EAST_X)).toHaveLength(0);
  });

  it('under a solid block the top is still drawn (the surface is below it)', () => {
    const world = floor(new World(), -1, 1, -1, 1).set(0, 0, 0, { fluid: SRC }).set(0, 1, 0, STONE);
    expect(facing(capture(world.at(0, 0, 0)), 0, 1, 0)).toHaveLength(1);
  });

  it('a bottom face over air, at 0.001, with the sides starting there', () => {
    const world = new World().set(0, 0, 0, { fluid: SRC });
    const quads = capture(world.at(0, 0, 0));
    const bottom = facing(quads, 0, -1, 0).filter((q) => q.texture === 'still' && q.positions[1] === F(0.001));
    expect(bottom).toHaveLength(1);
    expect(bottom[0]!.color).toBe(scaleRgb(0x3f76e4, 0.5));
  });

  it('shades: top 1, bottom 0.5, z sides 0.8, x sides 0.6, as scaleRGB', () => {
    expect(scaleRgb(0x3f76e4, F(0.8))).toBe((50 << 16) | (94 << 8) | 182);
    expect(scaleRgb(-1, F(0.6))).toBe(0x999999);
  });
});

describe('side coverage', () => {
  // x side (west, 4): bit = y × 16 + z; z side (north, 2): bit = x × 16 + y.
  const side = (cells: (i: number, j: number) => boolean) => {
    const out = new Uint32Array(8);
    for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) if (cells(i, j)) out[(i * 16 + j) >>> 5]! |= 1 << ((i * 16 + j) & 31);
    return out;
  };
  it('covers rows from the bottom up on x and z sides', () => {
    const slabX = side((y) => y < 8);
    expect(sideCovers(slabX, 0, 4, 8)).toBe(true);
    expect(sideCovers(slabX, 0, 4, 9)).toBe(false);
    const slabZ = side((_, y) => y < 8);
    expect(sideCovers(slabZ, 0, 2, 8)).toBe(true);
    expect(sideCovers(slabZ, 0, 2, 15)).toBe(false);
    expect(sideCovers(new Uint32Array(8), 0, 2, 0)).toBe(false);
    expect(sideCovers(side(() => true), 0, 0, 3)).toBe(true);
  });
});

describe('portal surfaces', () => {
  it('end portal: up and down faces of the box from 0.375 to 0.75, 15 layers', () => {
    const quads: CellQuad[] = [];
    emitEndPortal({ quad: (q) => quads.push(q) });
    expect(quads.map((q) => [q.positions[1], q.portal])).toEqual([[0.375, 15], [0.75, 15]]);
  });

  it('end gateway: a cube of 16 layers, faces against full sides left out', () => {
    const quads: CellQuad[] = [];
    emitEndGateway((_dx, dy) => dy === -1, { quad: (q) => quads.push(q) });
    expect(quads).toHaveLength(5);
    expect(quads.every((q) => q.portal === 16)).toBe(true);
  });

  it('reads the layer colours from the shader and builds the layer transforms', () => {
    const shader = `const vec3[] COLORS = vec3[](\n${Array.from({ length: 16 }, (_, i) => `    vec3(0.${i}1, 0.5, 1.0)`).join(',\n')}\n);`;
    const colors = layerColors(new TextEncoder().encode(shader));
    expect(colors[3]).toEqual([0.31, 0.5, 1]);
    expect(layerColors(undefined)).toHaveLength(16);
    const { matrix, offset } = layerTransform(1);
    // Layer 1: scale 8.5, turned 8660° = 20° (mod 360), halved; x shifted by 17 / 2 + 0.25.
    expect(matrix[0]).toBeCloseTo(4.25 * Math.cos((20 * Math.PI) / 180), 9);
    expect(offset).toEqual([8.75, 0.25]);
  });
});

describe('block tags', () => {
  it('expands nested tags', () => {
    const files: Record<string, string> = {
      'data/minecraft/tags/block/a.json': JSON.stringify({ values: ['#minecraft:b', 'stone', { id: 'minecraft:dirt', required: false }] }),
      'data/minecraft/tags/block/b.json': JSON.stringify({ values: ['minecraft:glass', '#minecraft:a'] }),
    };
    const assets = {
      label: 'test',
      has: (p: string) => p in files,
      read: (p: string) => (p in files ? new TextEncoder().encode(files[p]) : undefined),
      list: () => [],
    };
    expect([...readBlockTag(assets, 'a')].sort()).toEqual(['minecraft:dirt', 'minecraft:glass', 'minecraft:stone']);
  });
});
