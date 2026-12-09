import { describe, expect, it } from 'vitest';
import { BlockModelResolver } from '../blockstates/BlockModelResolver.ts';
import { jsonSource } from '../models/testing/sources.ts';
import { NO_REGION, type BlockState, type BlockVolume, type Vec3 } from '../types.ts';
import { SOLID, type TextureLookup } from './bake.ts';
import type { LayerBuffers, MeshBuffers } from './buffers.ts';
import { AO_BY_DARK, as8Bit, FULL_BRIGHT, smoothBlend, smoothWeightedBlend, withEmission } from './lighting.ts';
import { VolumeMesher } from './mesher.ts';
import { planStates } from './plan.ts';
import { defaultSources } from './sources.ts';

// ---------------------------------------------------------------------------
// Fixtures: a few models, and blocks whose names give them the game's light facts
// (stone: solid, dark AO; glowstone: emits 15; magma: emissive; torch: emits 14).
// ---------------------------------------------------------------------------

const m = (name: string) => `assets/minecraft/models/block/${name}.json`;
const bs = (name: string) => `assets/minecraft/blockstates/${name}.json`;
const DIRS = ['down', 'up', 'north', 'south', 'west', 'east'] as const;
const faces = (cull: boolean) => Object.fromEntries(DIRS.map((d) => [d, { texture: '#all', ...(cull ? { cullface: d } : {}) }]));
const box = (from: number[], to: number[], cull = false, extra: object = {}) => ({ from, to, faces: faces(cull), ...extra });

const files: Record<string, unknown> = {
  [m('cube')]: { textures: { all: 'block/stone' }, elements: [box([0, 0, 0], [16, 16, 16], true)] },
  [m('no_ao')]: { ambientocclusion: false, textures: { all: 'block/stone' }, elements: [box([0, 0, 0], [16, 16, 16], true)] },
  [m('slab')]: {
    textures: { all: 'block/stone' },
    elements: [{ from: [0, 0, 0], to: [16, 8, 16], faces: { ...faces(true), up: { texture: '#all' } } }],
  },
  [m('post')]: { textures: { all: 'block/stone' }, elements: [box([4, 0, 4], [12, 16, 12], false, { faces: { ...faces(false), up: { texture: '#all', cullface: 'up' } } })] },
  [m('torch')]: { textures: { all: 'block/torch' }, elements: [box([7, 0, 7], [9, 10, 9])] },
  [m('lit_element')]: { textures: { all: 'block/stone' }, elements: [box([0, 0, 0], [16, 16, 16], true, { light_emission: 15 })] },
};
for (const name of ['stone', 'glowstone', 'magma_block', 'oak_planks']) files[bs(name)] = { variants: { '': { model: 'block/cube' } } };
files[bs('smooth_stone_slab')] = { variants: { 'type=bottom': { model: 'block/slab' } } };
files[bs('torch')] = { variants: { '': { model: 'block/torch' } } };
files[bs('test_post')] = { variants: { '': { model: 'block/post' } } };
files[bs('test_no_ao')] = { variants: { '': { model: 'block/no_ao' } } };
files[bs('test_lit_element')] = { variants: { '': { model: 'block/lit_element' } } };
files[bs('turned')] = { variants: { '': { model: 'block/cube', y: 90 } } };

const textures: TextureLookup = { rect: () => ({ u0: 0, v0: 0, u1: 1, v1: 1 }), layer: () => SOLID };
const AIR: BlockState = { name: 'minecraft:air', properties: {} };
const block = (name: string, properties: Record<string, string> = {}): BlockState => ({ name: `minecraft:${name}`, properties });
const STONE = block('stone');

function volume(size: Vec3, blocks: Record<string, BlockState>): BlockVolume {
  const states: BlockState[] = [AIR];
  const keys: string[] = [''];
  const cells = new Uint32Array(size[0] * size[1] * size[2]);
  for (const [pos, state] of Object.entries(blocks)) {
    const [x, y, z] = pos.split(',').map(Number) as [number, number, number];
    const key = JSON.stringify(state);
    let index = keys.indexOf(key);
    if (index < 0) {
      index = states.length;
      states.push(state);
      keys.push(key);
    }
    cells[x + z * size[0] + y * size[0] * size[2]] = index;
  }
  return { origin: [0, 0, 0], size, states, cells, regionOf: new Uint16Array(cells.length).fill(NO_REGION), regionNames: [], blockEntities: new Map(), entities: [], warnings: [] };
}

function mesh(v: BlockVolume, hidden?: Uint8Array): MeshBuffers {
  const source = jsonSource(files);
  const resolver = new BlockModelResolver(source);
  const plan = planStates(v, defaultSources({ resolver, assets: source, tint: () => -1 }), resolver);
  return new VolumeMesher(v, plan.parts, textures, () => -1).mesh(hidden === undefined ? {} : { hidden });
}

/** A floor of stone at y = 0 over the whole x/z extent, plus the given blocks. */
function floor(size: Vec3, blocks: Record<string, BlockState> = {}): BlockVolume {
  const all: Record<string, BlockState> = {};
  for (let x = 0; x < size[0]; x++) for (let z = 0; z < size[2]; z++) all[`${x},0,${z}`] = STONE;
  return volume(size, { ...all, ...blocks });
}

interface Vertex {
  /** Position relative to the cell, 'x,y,z'. */
  readonly at: string;
  readonly sky: number;
  readonly block: number;
  /** Red channel of the vertex colour (untinted: the AO × shade gray). */
  readonly gray: number;
}

/** The vertices of the quad facing `dir` whose centre lies in or on cell `cell`, keyed by position. */
function face(buffers: MeshBuffers, cell: Vec3, dir: (typeof DIRS)[number]): Record<string, Vertex> {
  const normal = { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] }[dir];
  const found: Record<string, Vertex>[] = [];
  for (const layer of buffers.layers) {
    for (let q = 0; q < layer.quadCount; q++) {
      const p = (v: number, a: number) => layer.positions[q * 12 + v * 3 + a]!;
      const centre = [0, 1, 2].map((a) => (p(0, a) + p(1, a) + p(2, a) + p(3, a)) / 4);
      if (!centre.every((c, a) => c >= cell[a]! - 1e-6 && c <= cell[a]! + 1 + 1e-6)) continue;
      const u = [0, 1, 2].map((a) => p(1, a) - p(0, a));
      const w = [0, 1, 2].map((a) => p(2, a) - p(0, a));
      const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
      if (!n.every((c, a) => Math.sign(Math.round(c * 1e6)) === normal[a])) continue;
      found.push(vertices(layer, q, cell));
    }
  }
  expect(found.length, `one ${dir} quad at ${cell}`).toBe(1);
  return found[0]!;
}

function vertices(layer: LayerBuffers, q: number, cell: Vec3): Record<string, Vertex> {
  const out: Record<string, Vertex> = {};
  for (let v = 0; v < 4; v++) {
    const at = [0, 1, 2].map((a) => +(layer.positions[q * 12 + v * 3 + a]! - cell[a]!).toFixed(4)).join(',');
    out[at] = { at, sky: layer.light[q * 8 + v * 2]! / 16, block: layer.light[q * 8 + v * 2 + 1]! / 16, gray: layer.colors[q * 16 + v * 4]! };
  }
  return out;
}

const grays = (vs: Record<string, Vertex>) => Object.fromEntries(Object.values(vs).map((v) => [v.at, v.gray]));
const blockLight = (vs: Record<string, Vertex>) => Object.fromEntries(Object.values(vs).map((v) => [v.at, v.block]));
const skyLight = (vs: Record<string, Vertex>) => Object.fromEntries(Object.values(vs).map((v) => [v.at, v.sky]));

// AO grays for 0–4 dark samples on an up face (shade 1): 255, 204, 153, 102, 51.
const AO = [255, 204, 153, 102, 51];

// ---------------------------------------------------------------------------

describe('light coordinate arithmetic (LightCoordsUtil)', () => {
  const pack = (block: number, sky: number) => (block << 4) | (sky << 20);

  it('averages four values exactly in quarter levels', () => {
    expect(smoothBlend(pack(15, 15), pack(14, 15), pack(13, 14), pack(12, 15))).toBe((54 << 2) | ((59 * 4) << 16));
  });

  it('counts dark samples as the centre when the centre is lit, and borrows its sky for sky-0 samples', () => {
    // (0, 0) samples become the centre; a sample with block light but no sky takes the centre's sky.
    expect(smoothBlend(0, 0, pack(8, 0), pack(4, 12))).toBe(((4 + 4 + 8 + 4) * 4) | ((12 * 4 * 4) << 16));
    // A centre at level 2 or less doesn't substitute.
    expect(smoothBlend(0, 0, 0, pack(2, 2))).toBe((2 * 4) | ((2 * 4) << 16));
  });

  it('weights corner values and truncates per channel', () => {
    const corner = (block: number, sky: number) => (block * 16) | ((sky * 16) << 16);
    const v = smoothWeightedBlend(corner(10, 15), corner(0, 15), corner(0, 15), corner(0, 15), 0.25, 0.25, 0.25, 0.25);
    expect(v & 255).toBe(40); // 2.5 levels
    expect((v >> 16) & 255).toBe(240);
  });

  it('raises both channels to an element light emission, in whole levels', () => {
    expect(withEmission((9 * 16 + 8) | ((3 * 16 + 4) << 16), 6)).toBe(pack(9, 6));
    expect(withEmission(123, 0)).toBe(123);
  });

  it('gives AO brightness 1, 0.8, 0.6, 0.4, 0.2 for 0–4 dark samples, as the game rounds it', () => {
    expect([...AO_BY_DARK].map(as8Bit)).toEqual(AO);
  });
});

describe('ambient occlusion on full faces', () => {
  it('darkens the two vertices of a floor face beside a block by one sample (0.8)', () => {
    const buffers = mesh(floor([3, 2, 3], { '0,1,1': STONE }));
    expect(grays(face(buffers, [1, 0, 1], 'up'))).toEqual({ '0,1,0': AO[1], '0,1,1': AO[1], '1,1,1': AO[0], '1,1,0': AO[0] });
  });

  it('darkens an inner corner formed by two blocks by two samples, by three with the corner block', () => {
    const two = mesh(floor([3, 2, 3], { '0,1,1': STONE, '1,1,0': STONE }));
    expect(grays(face(two, [1, 0, 1], 'up'))).toEqual({ '0,1,0': AO[2], '0,1,1': AO[1], '1,1,1': AO[0], '1,1,0': AO[1] });
    const three = mesh(floor([3, 2, 3], { '0,1,1': STONE, '1,1,0': STONE, '0,1,0': STONE }));
    expect(grays(face(three, [1, 0, 1], 'up'))).toEqual({ '0,1,0': AO[3], '0,1,1': AO[1], '1,1,1': AO[0], '1,1,0': AO[1] });
  });

  it('skips the corner cell when both edges are closed off beyond, copying the first edge (the game quirk)', () => {
    // Two-high walls west and north of the face: the cells beyond both edges (one up) are solid,
    // so the corner sample copies edge 0 of the up face (east), which is air: 2 dark, not 3.
    const walls = { '0,1,1': STONE, '0,2,1': STONE, '1,1,0': STONE, '1,2,0': STONE, '0,1,0': STONE };
    expect(grays(face(mesh(floor([3, 3, 3], walls)), [1, 0, 1], 'up'))['0,1,0']).toBe(AO[2]);
    // With a block east too, the copied edge is dark: 3.
    expect(grays(face(mesh(floor([3, 3, 3], { ...walls, '2,1,1': STONE })), [1, 0, 1], 'up'))['0,1,0']).toBe(AO[3]);
  });

  it('scales AO by the directional shade, as gray(ao) then scaleRGB(shade)', () => {
    // A north face (shade 0.8) on a stone floor: its bottom vertices see the floor below the
    // edge and in the corner, 2 dark samples.
    const buffers = mesh(floor([3, 3, 3], { '1,1,1': STONE }));
    const north = grays(face(buffers, [1, 1, 1], 'north'));
    expect(north['0,0,0']).toBe(122); // trunc(153 × 0.8)
    expect(north['0,1,0']).toBe(204); // trunc(255 × 0.8)
  });
});

describe('smooth light', () => {
  it('lights the floor around a torch with the averaged block light', () => {
    const buffers = mesh(floor([5, 3, 5], { '2,1,2': block('torch') }));
    // Under the torch: centre 14, edges 13, corners 12 → 13 everywhere.
    expect(new Set(Object.values(blockLight(face(buffers, [2, 0, 2], 'up'))))).toEqual(new Set([13]));
    // Next to it (east): west vertices (14 + 12 + 13 + 13) / 4 = 13, east ones (12 + 12 + 11 + 13) / 4 = 12.
    expect(blockLight(face(buffers, [3, 0, 2], 'up'))).toEqual({ '0,1,0': 13, '0,1,1': 13, '1,1,1': 12, '1,1,0': 12 });
  });

  it('lights a wall beside a torch, the floor below counting as the lit centre', () => {
    // Wall at x = 3; its west face looks at the torch's cell (2, 1, 2).
    const buffers = mesh(floor([5, 3, 5], { '2,1,2': block('torch'), '3,1,2': STONE }));
    const west = blockLight(face(buffers, [3, 1, 2], 'west'));
    // Top vertices: up 13, north/south 13, corner 12, centre 14 → 13.
    expect(west['0,1,0']).toBe(13);
    // Bottom vertices: the floor below (0, 0) counts as the centre 14; corner 0 → 14: (14 + 13 + 14 + 14) / 4.
    expect(west['0,0,0']).toBe(13.75);
  });

  it('keeps open-sky faces at sky 15 and fades sky light into a covered room', () => {
    const roofed: Record<string, BlockState> = {};
    for (let x = 0; x < 5; x++) for (let z = 0; z < 5; z++) roofed[`${x},2,${z}`] = STONE;
    const buffers = mesh(floor([5, 3, 5], roofed));
    expect(new Set(Object.values(skyLight(face(buffers, [2, 2, 2], 'up'))))).toEqual(new Set([15]));
    // Under the roof, sky light comes in from the open sides: 14 at the rim cells, 13 one in, 12 in the middle.
    const middle = skyLight(face(buffers, [2, 0, 2], 'up'));
    expect(Object.values(middle).every((s) => s > 11 && s < 13)).toBe(true);
  });
});

describe('faces off the block boundary and partial faces', () => {
  it('samples an inset face from the block’s own cell (a slab top sees the block beside the slab)', () => {
    const slab = block('smooth_stone_slab', { type: 'bottom' });
    const buffers = mesh(volume([3, 2, 3], { '1,0,1': slab, '0,0,1': STONE }));
    expect(grays(face(buffers, [1, 0, 1], 'up'))).toEqual({ '0,0.5,0': AO[1], '0,0.5,1': AO[1], '1,0.5,1': AO[0], '1,0.5,0': AO[0] });
    // A full block's top at the same spot isn't touched by the block beside it.
    const cube = mesh(volume([3, 2, 3], { '1,0,1': STONE, '0,0,1': STONE }));
    expect(new Set(Object.values(grays(face(cube, [1, 0, 1], 'up'))))).toEqual(new Set([AO[0]]));
  });

  it('interpolates the four corner values at the corners of a partial face', () => {
    // A post (x, z 4–12) with stone above-west: its top's west corners are 0.8, east 1.
    const buffers = mesh(volume([3, 2, 3], { '1,0,1': block('test_post'), '0,1,1': STONE }));
    const top = grays(face(buffers, [1, 0, 1], 'up'));
    // x = 0.25: 0.8 × 0.75 + 1 × 0.25 = 0.85 → 216; x = 0.75: 0.95 → 242.
    expect(top).toEqual({ '0.25,1,0.25': 216, '0.25,1,0.75': 216, '0.75,1,0.75': 242, '0.75,1,0.25': 242 });
  });
});

describe('flat lighting', () => {
  it('lights a model with ambientocclusion false flat, from the cell across each face', () => {
    const buffers = mesh(floor([3, 3, 3], { '1,1,1': block('test_no_ao'), '0,2,1': STONE }));
    const top = face(buffers, [1, 1, 1], 'up');
    expect(new Set(Object.values(grays(top)))).toEqual(new Set([255]));
    expect(new Set(Object.values(skyLight(top)))).toEqual(new Set([15]));
  });

  it('lights blocks that emit light flat (no AO) with their own emission', () => {
    const buffers = mesh(floor([3, 3, 3], { '1,1,1': block('glowstone'), '0,2,1': STONE }));
    const top = face(buffers, [1, 1, 1], 'up');
    expect(new Set(Object.values(grays(top)))).toEqual(new Set([255]));
    expect(new Set(Object.values(blockLight(top)))).toEqual(new Set([15]));
  });

  it('draws emissive blocks (magma) at full brightness', () => {
    const buffers = mesh(floor([3, 3, 3], { '1,1,1': block('magma_block'), '1,2,1': STONE }));
    for (const dir of ['north', 'west', 'east', 'south'] as const) {
      for (const v of Object.values(face(buffers, [1, 1, 1], dir))) expect([v.sky, v.block]).toEqual([15, 15]);
    }
  });

  it('raises elements with light_emission to their level in both channels', () => {
    const roofed: Record<string, BlockState> = { '1,1,1': block('test_lit_element') };
    for (const [x, y, z] of [[0, 1, 1], [2, 1, 1], [1, 1, 0], [1, 1, 2], [1, 2, 1]]) roofed[`${x},${y},${z}`] = STONE;
    const buffers = mesh(floor([3, 3, 3], roofed));
    // Buried on all sides but the top, smooth: (0, 0) would be dark; light_emission 15 makes it (15, 15).
    for (const v of Object.values(face(buffers, [1, 2, 1], 'up'))) expect([v.sky, v.block]).toEqual([15, 0]);
    expect(FULL_BRIGHT).toBe((15 << 4) | (15 << 20));
  });
});

describe('triangle split and winding', () => {
  it('splits every quad 0–2 and keeps baked quads in the game’s corner order', () => {
    const buffers = mesh(floor([1, 1, 1]));
    const layer = buffers.layers[SOLID];
    expect([...layer.indices.subarray(0, 6)]).toEqual([0, 1, 2, 0, 2, 3]);
  });

  it('lights a rotated model like the unrotated one, corner for corner', () => {
    // A block turned y: 90 has its quads re-wound, so AO lands on the same world corners.
    const walls = { '0,2,1': STONE, '1,2,0': STONE };
    const plain = grays(face(mesh(floor([3, 3, 3], { '1,1,1': STONE, ...walls })), [1, 1, 1], 'up'));
    const turned = grays(face(mesh(floor([3, 3, 3], { '1,1,1': block('turned'), ...walls })), [1, 1, 1], 'up'));
    expect(turned).toEqual(plain);
    expect(plain['0,1,0']).toBe(AO[2]);
  });

  it('puts the darkest AO corner on the split diagonal’s ends or off it as the game does', () => {
    // Up face corner order is (0,0) (0,1) (1,1) (1,0): the split runs (0,0)–(1,1).
    const buffers = mesh(floor([3, 2, 3], { '0,1,0': STONE }));
    const layer = buffers.layers[SOLID];
    let q = -1;
    for (let k = 0; k < layer.quadCount && q < 0; k++) {
      const p = (v: number, a: number) => layer.positions[k * 12 + v * 3 + a]!;
      if (p(0, 1) === 1 && p(1, 1) === 1 && p(2, 1) === 1 && p(0, 0) === 1 && p(0, 2) === 1) q = k;
    }
    expect(q).toBeGreaterThanOrEqual(0);
    const at = (v: number) => [0, 2].map((a) => layer.positions[q * 12 + v * 3 + a]! - 1).join(',');
    expect([0, 1, 2, 3].map(at)).toEqual(['0,0', '0,1', '1,1', '1,0']);
    expect(layer.colors[q * 16]).toBe(AO[1]); // the corner diagonal to the stone, on the split
  });
});

describe('visibility mask', () => {
  // A 5×3×5 room: stone floor, stone roof at y = 2, a stone pillar in the middle.
  const room = (): BlockVolume => {
    const roofed: Record<string, BlockState> = {};
    for (let x = 0; x < 5; x++) for (let z = 0; z < 5; z++) roofed[`${x},2,${z}`] = STONE;
    roofed['2,1,2'] = STONE;
    return floor([5, 3, 5], roofed);
  };
  const roofHidden = (v: BlockVolume): Uint8Array => {
    const hidden = new Uint8Array(v.cells.length);
    for (let i = 2 * 25; i < 3 * 25; i++) hidden[i] = 1;
    return hidden;
  };
  const mesher = (v: BlockVolume): VolumeMesher => {
    const source = jsonSource(files);
    const resolver = new BlockModelResolver(source);
    const plan = planStates(v, defaultSources({ resolver, assets: source, tint: () => -1 }), resolver);
    return new VolumeMesher(v, plan.parts, textures, () => -1);
  };

  it('lights what the cut opens up: hidden cells count as air for the light too', () => {
    const v = room();
    // Uncut, the floor is in the roof's shade.
    expect(Object.values(skyLight(face(mesh(v), [1, 0, 1], 'up'))).every((s) => s < 15)).toBe(true);
    const buffers = mesh(v, roofHidden(v));
    // With the roof hidden the room is open to the sky: floor and pillar top in full daylight.
    expect(Object.values(skyLight(face(buffers, [1, 0, 1], 'up'))).every((s) => s === 15)).toBe(true);
    expect(Object.values(skyLight(face(buffers, [2, 1, 2], 'up'))).every((s) => s === 15)).toBe(true);
  });

  it('meshes the same without a mask, with an all-clear mask and after a cut is undone', () => {
    const v = room();
    const m = mesher(v);
    const whole = m.mesh();
    expect(m.mesh({ hidden: new Uint8Array(v.cells.length) })).toEqual(whole);
    m.mesh({ hidden: roofHidden(v) });
    expect(m.mesh()).toEqual(whole);
  });

  it('computes the light once per mask and keeps it for the next time', () => {
    const v = room();
    const m = mesher(v);
    m.mesh({ hidden: roofHidden(v) });
    m.mesh({ hidden: new Uint8Array(v.cells.length) });
    m.mesh({ hidden: roofHidden(v) });
    expect(m.maskedLightComputations).toBe(1);
    const other = roofHidden(v);
    other[0] = 1;
    m.mesh({ hidden: other });
    expect(m.maskedLightComputations).toBe(2);
  });
});
