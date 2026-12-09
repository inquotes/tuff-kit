import { describe, expect, it } from 'vitest';
import { BlockModelResolver } from '../blockstates/BlockModelResolver.ts';
import { jsonSource } from '../models/testing/sources.ts';
import { NO_REGION, type BlockState, type BlockVolume, type Vec3 } from '../types.ts';
import { CUTOUT, SOLID, type TextureLookup } from './bake.ts';
import type { MeshBuffers } from './buffers.ts';
import { VolumeMesher } from './mesher.ts';
import { planStates } from './plan.ts';
import { defaultSources, type GeometrySource } from './sources.ts';

const m = (name: string) => `assets/minecraft/models/block/${name}.json`;
const bs = (name: string) => `assets/minecraft/blockstates/${name}.json`;
const faces = (texture: string, cull = true) =>
  Object.fromEntries(
    ['down', 'up', 'north', 'south', 'west', 'east'].map((d) => [d, { texture, ...(cull ? { cullface: d } : {}) }]),
  );

const files = {
  [m('cube')]: { textures: { particle: '#all' }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: faces('#all') }] },
  [m('stone')]: { parent: 'block/cube', textures: { all: 'block/stone' } },
  [m('glass')]: { parent: 'block/cube', textures: { all: 'block/glass' } },
  [m('slab')]: {
    textures: { all: 'block/stone' },
    elements: [
      {
        from: [0, 0, 0],
        to: [16, 8, 16],
        faces: {
          down: { texture: '#all', cullface: 'down' },
          up: { texture: '#all' },
          north: { texture: '#all', cullface: 'north' },
          south: { texture: '#all', cullface: 'south' },
          west: { texture: '#all', cullface: 'west' },
          east: { texture: '#all', cullface: 'east' },
        },
      },
    ],
  },
  // Stairs facing east: full bottom half, top half over the east side; the back (east) side is full.
  [m('stairs')]: {
    textures: { all: 'block/stone' },
    elements: [
      { from: [0, 0, 0], to: [16, 8, 16], faces: faces('#all') },
      {
        from: [8, 8, 0],
        to: [16, 16, 16],
        faces: {
          up: { texture: '#all', cullface: 'up' },
          north: { texture: '#all', cullface: 'north' },
          south: { texture: '#all', cullface: 'south' },
          west: { texture: '#all' },
          east: { texture: '#all', cullface: 'east' },
        },
      },
    ],
  },
  [bs('stone')]: { variants: { '': { model: 'block/stone' } } },
  [bs('glass')]: { variants: { '': { model: 'block/glass' } } },
  [bs('stone_slab')]: { variants: { 'type=bottom': { model: 'block/slab' } } },
  [bs('stone_stairs')]: { variants: { 'facing=east': { model: 'block/stairs' }, 'facing=west': { model: 'block/stairs', y: 180 } } },
  [bs('chest')]: { variants: { '': { model: 'block/chest' } } },
  [m('chest')]: { textures: { particle: 'block/oak_planks' } },
};

const textures: TextureLookup = {
  rect: () => ({ u0: 0, v0: 0, u1: 1, v1: 1 }),
  layer: (id) => (id.endsWith('glass') ? CUTOUT : SOLID),
};

const AIR: BlockState = { name: 'minecraft:air', properties: {} };

/** A volume from a map of 'x,y,z' → state, sized to fit. */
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
  return {
    origin: [0, 0, 0],
    size,
    states,
    cells,
    regionOf: new Uint16Array(cells.length).fill(NO_REGION),
    regionNames: [],
    blockEntities: new Map(),
    entities: [],
    warnings: [],
  };
}

const block = (name: string, properties: Record<string, string> = {}): BlockState => ({ name: `minecraft:${name}`, properties });

function mesh(v: BlockVolume, hidden?: Uint8Array): MeshBuffers {
  const resolver = new BlockModelResolver(jsonSource(files));
  const plan = planStates(v, defaultSources({ resolver, assets: jsonSource(files), tint: () => -1 }), resolver);
  return new VolumeMesher(v, plan.parts, textures, () => -1).mesh(hidden === undefined ? {} : { hidden });
}

const quads = (buffers: MeshBuffers) => buffers.layers.reduce((n, l) => n + l.quadCount, 0);

describe('face culling', () => {
  it('hides the touching faces of two full blocks', () => {
    expect(quads(mesh(volume([2, 1, 1], { '0,0,0': block('stone'), '1,0,0': block('stone') })))).toBe(10);
  });

  it('keeps faces against air and the volume edge', () => {
    expect(quads(mesh(volume([3, 1, 1], { '0,0,0': block('stone'), '2,0,0': block('stone') })))).toBe(12);
  });

  it('hides a slab side against a slab side, but not a full side against a slab side', () => {
    const slabs = mesh(volume([2, 1, 1], { '0,0,0': block('stone_slab', { type: 'bottom' }), '1,0,0': block('stone_slab', { type: 'bottom' }) }));
    expect(quads(slabs)).toBe(10);
    // Stone's east face (full) isn't covered by the slab's half side; the slab's west face is covered by the stone.
    const mixed = mesh(volume([2, 1, 1], { '0,0,0': block('stone'), '1,0,0': block('stone_slab', { type: 'bottom' }) }));
    expect(quads(mixed)).toBe(6 + 5);
  });

  it('keeps the face under a block standing on a bottom slab', () => {
    // The slab's top (no cullface) stays; the stone's bottom isn't covered by the slab's empty top side.
    expect(quads(mesh(volume([1, 2, 1], { '0,0,0': block('stone_slab', { type: 'bottom' }), '0,1,0': block('stone') })))).toBe(12);
  });

  it('hides a full face against the back of stairs, and the stairs back against it', () => {
    // Stairs at x=0 face east, so their full back is on the east side, against stone at x=1.
    const both = mesh(volume([2, 1, 1], { '0,0,0': block('stone_stairs', { facing: 'east' }), '1,0,0': block('stone') }));
    const alone = mesh(volume([1, 1, 1], { '0,0,0': block('stone_stairs', { facing: 'east' }) }));
    expect(quads(both)).toBe(quads(alone) - 2 + 5);
  });

  it('keeps a full face against the front of stairs', () => {
    // Stairs facing west at x=0 (their full back is on the west): the low side faces the stone at x=1.
    const both = mesh(volume([2, 1, 1], { '0,0,0': block('stone_stairs', { facing: 'west' }), '1,0,0': block('stone') }));
    const alone = mesh(volume([1, 1, 1], { '0,0,0': block('stone_stairs', { facing: 'west' }) }));
    // Stone keeps its west face (only the bottom half is covered); the stairs lose their east bottom face.
    expect(quads(both)).toBe(6 + quads(alone) - 1);
  });

  it('draws a non-occluding block next to a full block, but hides its face against it', () => {
    // Glass doesn't occlude: the stone keeps its face; the glass face against stone is hidden.
    expect(quads(mesh(volume([2, 1, 1], { '0,0,0': block('glass'), '1,0,0': block('stone') })))).toBe(5 + 6);
  });

  it('hides glass faces against glass (HalfTransparentBlock) but not against other blocks that skip themselves', () => {
    expect(quads(mesh(volume([2, 1, 1], { '0,0,0': block('glass'), '1,0,0': block('glass') })))).toBe(10);
  });

  it('keeps a non-occluding face against the full back of stairs (its own side is empty)', () => {
    const both = mesh(volume([2, 1, 1], { '0,0,0': block('stone_stairs', { facing: 'east' }), '1,0,0': block('glass') }));
    const alone = mesh(volume([1, 1, 1], { '0,0,0': block('stone_stairs', { facing: 'east' }) }));
    // The stairs keep their east face (glass doesn't occlude); glass keeps its west face too.
    expect(quads(both)).toBe(quads(alone) + 6);
  });

  it('puts faces in the layer their texture needs', () => {
    const buffers = mesh(volume([2, 1, 1], { '0,0,0': block('glass'), '1,0,0': block('stone') }));
    expect(buffers.layers[SOLID].quadCount).toBe(6);
    expect(buffers.layers[CUTOUT].quadCount).toBe(5);
  });
});

describe('visibility mask', () => {
  const two = () => volume([2, 1, 1], { '0,0,0': block('stone'), '1,0,0': block('stone') });

  it('draws nothing for hidden cells and treats them as air', () => {
    const hidden = new Uint8Array(2);
    hidden[1] = 1;
    const buffers = mesh(two(), hidden);
    expect(quads(buffers)).toBe(6);
    // Every vertex belongs to the visible cell.
    for (let i = 0; i < buffers.layers[SOLID].positions.length; i += 3) expect(buffers.layers[SOLID].positions[i]).toBeLessThanOrEqual(1);
  });

  it('rejects a mask of the wrong size', () => {
    expect(() => mesh(two(), new Uint8Array(3))).toThrow(/mask/);
  });
});

describe('load plan', () => {
  it('counts Unknown blocks, families not drawn yet and non-air blocks', () => {
    const v = volume([4, 1, 1], {
      '0,0,0': block('stone'),
      '1,0,0': block('chest'),
      '2,0,0': block('mystery_block'),
      '3,0,0': block('cave_air'),
    });
    const resolver = new BlockModelResolver(jsonSource(files));
    // A stub in front stands for a family whose source isn't written yet, so the test doesn't
    // depend on which families the built-in sources draw today.
    const stub: GeometrySource = {
      name: 'stub',
      resolve: (state) => (state.name === 'minecraft:chest' ? { part: { kind: 'not-drawn-yet', family: 'chest' } } : undefined),
    };
    const sources = [stub, ...defaultSources({ resolver, assets: jsonSource(files), tint: () => -1 })];
    const plan = planStates(v, sources, resolver);
    expect(plan.blockCount).toBe(3);
    expect(plan.unknownBlocks).toEqual([{ name: 'minecraft:mystery_block', count: 1 }]);
    expect(plan.notDrawnYet).toEqual([{ name: 'chest', count: 1 }]);
    expect(plan.noGeometry).toEqual([]);
    // Stone and the Unknown block's magenta cube keep all their faces: the chest draws nothing yet.
    const buffers = new VolumeMesher(v, plan.parts, textures, () => -1).mesh();
    expect(quads(buffers)).toBe(12);
  });
});

describe('vertex colour', () => {
  it('multiplies the shade byte by the tint per channel, as the game does', () => {
    const v = volume([1, 1, 1], { '0,0,0': block('stone') });
    const resolver = new BlockModelResolver(jsonSource(files));
    const plan = planStates(v, defaultSources({ resolver, assets: jsonSource(files), tint: () => -1 }), resolver);
    const buffers = new VolumeMesher(v, plan.parts, textures, () => 0x80ff40).mesh();
    const colors = buffers.layers[SOLID].colors;
    // Untinted: up 255, down 127, north/south 204, west/east 153.
    const seen = new Set<number>();
    for (let i = 0; i < colors.length; i += 4) seen.add(colors[i]!);
    expect([...seen].sort((a, b) => a - b)).toEqual([127, 153, 204, 255]);
  });
});
