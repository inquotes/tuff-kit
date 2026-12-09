import { describe, expect, it } from 'vitest';
import type { BlockState, BlockVolume, Vec3 } from '../types.ts';
import { NO_REGION } from '../types.ts';
import { buildMask, clampLayers, hidesNothing, invisibleCells, regionBlockCounts } from './mask.ts';
import { FULL_BOX, pickBlock, type Box, type CellShape, type PickGrid } from './ray.ts';
import { elementBox } from './shapes.ts';
import { summarizeBlockEntity } from './blockEntity.ts';

const BOTTOM_SLAB: Box = [0, 0, 0, 1, 0.5, 1];
const TOP_SLAB: Box = [0, 0.5, 0, 1, 1, 1];
/** A fence post with arms to the north and south only: open gaps to the east and west of the post. */
const FENCE_NS: Box[] = [
  [0.375, 0, 0.375, 0.625, 1, 0.625],
  [0.4375, 0.75, 0, 0.5625, 0.9375, 0.375],
  [0.4375, 0.75, 0.625, 0.5625, 0.9375, 1],
];

/** A grid from a map of "x,y,z" → shape. */
function grid(size: Vec3, shapes: Record<string, CellShape>, hidden?: Uint8Array): PickGrid {
  const [sx, , sz] = size;
  const byIndex = new Map<number, CellShape>();
  for (const [key, shape] of Object.entries(shapes)) {
    const [x, y, z] = key.split(',').map(Number) as [number, number, number];
    byIndex.set(x + z * sx + y * sx * sz, shape);
  }
  return { size, shapeAt: (i) => byIndex.get(i), hidden };
}

const full: CellShape = { boxes: [FULL_BOX] };

describe('pickBlock', () => {
  it('hits a full block from outside the volume, on the face facing the ray', () => {
    const g = grid([3, 3, 3], { '1,1,1': full });
    const hit = pickBlock(g, { origin: [1.5, 1.5, -10], direction: [0, 0, 1] });
    expect(hit?.cell).toEqual([1, 1, 1]);
    expect(hit?.normal).toEqual([0, 0, -1]);
    expect(hit?.point[2]).toBeCloseTo(1);
  });

  it('misses when the ray passes beside the volume or points away', () => {
    const g = grid([3, 3, 3], { '1,1,1': full });
    expect(pickBlock(g, { origin: [5, 1.5, -10], direction: [0, 0, 1] })).toBeUndefined();
    expect(pickBlock(g, { origin: [1.5, 1.5, -10], direction: [0, 0, -1] })).toBeUndefined();
    expect(pickBlock(g, { origin: [0.5, 0.5, -10], direction: [0, 0, 1] })).toBeUndefined();
  });

  it('takes the nearest of several blocks along the ray', () => {
    const g = grid([4, 1, 1], { '1,0,0': full, '3,0,0': full });
    expect(pickBlock(g, { origin: [10, 0.5, 0.5], direction: [-1, 0, 0] })?.cell).toEqual([3, 0, 0]);
    expect(pickBlock(g, { origin: [-10, 0.5, 0.5], direction: [1, 0, 0] })?.cell).toEqual([1, 0, 0]);
  });

  it('walks diagonally through the grid', () => {
    const g = grid([4, 4, 4], { '3,3,3': full });
    const hit = pickBlock(g, { origin: [-1, -1, -1], direction: [1, 1, 1] });
    expect(hit?.cell).toEqual([3, 3, 3]);
  });

  it("goes over a bottom slab's empty half and hits what is behind", () => {
    const g = grid([2, 1, 1], { '0,0,0': { boxes: [BOTTOM_SLAB] }, '1,0,0': full });
    expect(pickBlock(g, { origin: [-5, 0.75, 0.5], direction: [1, 0, 0] })?.cell).toEqual([1, 0, 0]);
    expect(pickBlock(g, { origin: [-5, 0.25, 0.5], direction: [1, 0, 0] })?.cell).toEqual([0, 0, 0]);
  });

  it('hits the top of a bottom slab from above at half height, and a top slab at the top', () => {
    const g = grid([2, 1, 1], { '0,0,0': { boxes: [BOTTOM_SLAB] }, '1,0,0': { boxes: [TOP_SLAB] } });
    expect(pickBlock(g, { origin: [0.5, 5, 0.5], direction: [0, -1, 0] })?.point[1]).toBeCloseTo(0.5);
    expect(pickBlock(g, { origin: [1.5, 5, 0.5], direction: [0, -1, 0] })?.point[1]).toBeCloseTo(1);
  });

  it("goes through a fence's gap beside the post", () => {
    const g = grid([1, 1, 3], { '0,0,1': { boxes: FENCE_NS }, '0,0,2': full });
    // Through the gap at low height, east of the post: the block behind is hit.
    expect(pickBlock(g, { origin: [0.8, 0.3, -5], direction: [0, 0, 1] })?.cell).toEqual([0, 0, 2]);
    // Through the post.
    expect(pickBlock(g, { origin: [0.5, 0.3, -5], direction: [0, 0, 1] })?.cell).toEqual([0, 0, 1]);
    // Along the arm.
    expect(pickBlock(g, { origin: [0.5, 0.8, -5], direction: [0, 0, 1] })?.point[2]).toBeCloseTo(1);
  });

  it('skips masked cells, so what is behind them is hit', () => {
    const size: Vec3 = [3, 1, 1];
    const hidden = new Uint8Array(3);
    hidden[0] = 1;
    const g = grid(size, { '0,0,0': full, '2,0,0': full }, hidden);
    expect(pickBlock(g, { origin: [-5, 0.5, 0.5], direction: [1, 0, 0] })?.cell).toEqual([2, 0, 0]);
    hidden[2] = 1;
    expect(pickBlock(g, { origin: [-5, 0.5, 0.5], direction: [1, 0, 0] })).toBeUndefined();
  });

  it('hits soft shapes (water) only when nothing solid is behind', () => {
    const water: CellShape = { boxes: [FULL_BOX], soft: true };
    const g = grid([1, 3, 1], { '0,2,0': water, '0,1,0': water, '0,0,0': full });
    expect(pickBlock(g, { origin: [0.5, 10, 0.5], direction: [0, -1, 0] })?.cell).toEqual([0, 0, 0]);
    const open = grid([1, 2, 1], { '0,1,0': water });
    const hit = pickBlock(open, { origin: [0.5, 10, 0.5], direction: [0, -1, 0] });
    expect(hit?.cell).toEqual([0, 1, 0]);
    expect(hit?.soft).toBe(true);
  });

  it('starts inside the volume when the camera is inside it', () => {
    const g = grid([5, 1, 1], { '1,0,0': full, '4,0,0': full });
    expect(pickBlock(g, { origin: [2.5, 0.5, 0.5], direction: [1, 0, 0] })?.cell).toEqual([4, 0, 0]);
  });

  it('handles rays along the volume boundary planes and from exact corners', () => {
    const g = grid([2, 2, 2], { '1,1,1': full });
    expect(pickBlock(g, { origin: [2, 2, 2], direction: [-1, -1, -1] })?.cell).toEqual([1, 1, 1]);
    expect(pickBlock(g, { origin: [1.5, 1.5, 5], direction: [0, 0, -1] })?.cell).toEqual([1, 1, 1]);
  });
});

describe('elementBox', () => {
  it('turns element pixels into block units', () => {
    expect(elementBox({ from: [0, 0, 0], to: [16, 8, 16], rotation: undefined }, { x: 0, y: 0, z: 0 })).toEqual(BOTTOM_SLAB);
  });

  it('applies the placement rotation (y: 90 turns north to east)', () => {
    const arm = elementBox({ from: [7, 12, 0], to: [9, 15, 9], rotation: undefined }, { x: 0, y: 90, z: 0 });
    expect(arm).toEqual([7 / 16, 12 / 16, 7 / 16, 1, 15 / 16, 9 / 16]);
  });

  it('flips a bottom slab to the top with x: 180', () => {
    expect(elementBox({ from: [0, 0, 0], to: [16, 8, 16], rotation: undefined }, { x: 180, y: 0, z: 0 })).toEqual(TOP_SLAB);
  });

  it('thickens flat elements so they can be clicked', () => {
    const [, y0, , , y1] = elementBox({ from: [0, 1, 0], to: [16, 1, 16], rotation: undefined }, { x: 0, y: 0, z: 0 });
    expect(y1 - y0).toBeCloseTo(1 / 16);
  });

  it('bounds a rotated element', () => {
    const box = elementBox(
      { from: [0.8, 0, 8], to: [15.2, 16, 8], rotation: { origin: [8, 8, 8], axis: 'y', angle: 45, rescale: true } },
      { x: 0, y: 0, z: 0 },
    );
    // A cross plant's plane: 0.8–15.2 px, rescaled by √2 and turned 45°, spans 0.05–0.95 on x and z.
    expect(box[0]).toBeCloseTo(0.05);
    expect(box[3]).toBeCloseTo(0.95);
    expect(box[2]).toBeCloseTo(0.05);
    expect(box[5]).toBeCloseTo(0.95);
  });
});

function volume(size: Vec3, states: BlockState[], cells: number[], regionOf?: number[], regionNames = ['main']): BlockVolume {
  return {
    origin: [0, 0, 0],
    size,
    states,
    cells: Uint32Array.from(cells),
    regionOf: Uint16Array.from(regionOf ?? cells.map(() => 0)),
    regionNames,
    blockEntities: new Map(),
    entities: [],
    warnings: [],
  };
}

const AIR: BlockState = { name: 'minecraft:air', properties: {} };
const STONE: BlockState = { name: 'minecraft:stone', properties: {} };
const BARRIER: BlockState = { name: 'minecraft:barrier', properties: {} };

describe('buildMask', () => {
  // 1 × 4 × 2 (x, y, z): cells ordered x + z * 1 + y * 2.
  const v = volume([1, 4, 2], [AIR, STONE], [1, 1, 1, 1, 1, 1, 1, 1], [0, 1, 0, 1, 0, 1, 0, 1], ['a', 'b']);

  it('is undefined when nothing is hidden', () => {
    expect(buildMask(v, { minY: 0, maxY: 3, hiddenRegions: new Set() })).toBeUndefined();
    expect(hidesNothing(v, { minY: 0, maxY: 3, hiddenRegions: new Set() })).toBe(true);
  });

  it('hides everything above the top bound and below the bottom bound', () => {
    expect([...buildMask(v, { minY: 0, maxY: 1, hiddenRegions: new Set() })!]).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect([...buildMask(v, { minY: 2, maxY: 2, hiddenRegions: new Set() })!]).toEqual([1, 1, 1, 1, 0, 0, 1, 1]);
  });

  it('hides Regions and combines them with the layer bounds', () => {
    expect([...buildMask(v, { minY: 0, maxY: 3, hiddenRegions: new Set([1]) })!]).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
    expect([...buildMask(v, { minY: 1, maxY: 2, hiddenRegions: new Set([0]) })!]).toEqual([1, 1, 1, 0, 1, 0, 1, 1]);
  });

  it('leaves cells outside every Region alone unless the layers hide them', () => {
    const w = volume([1, 1, 2], [AIR, STONE], [1, 0], [0, NO_REGION]);
    expect([...buildMask(w, { minY: 0, maxY: 0, hiddenRegions: new Set([0]) })!]).toEqual([1, 0]);
  });
});

describe('clampLayers', () => {
  it('keeps the bounds inside the volume and in order', () => {
    expect(clampLayers(10, -3, 20, 'max')).toEqual({ minY: 0, maxY: 9 });
    expect(clampLayers(10, 6, 4, 'min')).toEqual({ minY: 6, maxY: 6 });
    expect(clampLayers(10, 6, 4, 'max')).toEqual({ minY: 4, maxY: 4 });
  });
});

describe('regionBlockCounts and invisibleCells', () => {
  const v = volume([4, 1, 1], [AIR, STONE, BARRIER], [1, 0, 2, 1], [0, 0, 1, 1], ['a', 'b']);
  it('counts non-air blocks per Region', () => {
    expect(regionBlockCounts(v)).toEqual([1, 2]);
  });
  it('lists invisible blocks with their cells, respecting the mask', () => {
    expect(invisibleCells(v)).toEqual([{ index: 2, cell: [2, 0, 0], name: 'minecraft:barrier' }]);
    expect(invisibleCells(v, Uint8Array.from([0, 0, 1, 0]))).toEqual([]);
  });
});

describe('summarizeBlockEntity', () => {
  it("shows a sign's text lines", () => {
    const lines = summarizeBlockEntity('minecraft:oak_sign', {
      front_text: { messages: ['"Welcome"', '{"text":"to the farm"}', '""', '""'], color: 'black', has_glowing_text: 0 },
      back_text: { messages: ['', '', '', ''], color: 'black', has_glowing_text: 0 },
    });
    expect(lines).toEqual([{ label: 'Front', text: 'Welcome\nto the farm' }]);
  });

  it("counts a container's items by kind", () => {
    const lines = summarizeBlockEntity('minecraft:chest', {
      Items: [
        { Slot: 0, id: 'minecraft:stone', count: 64 },
        { Slot: 1, id: 'minecraft:stone', count: 10 },
        { Slot: 5, id: 'minecraft:torch', Count: 3 },
      ],
    });
    expect(lines).toEqual([
      { label: 'Contents', text: '77 items in 3 slots' },
      { label: '', text: '74 × stone' },
      { label: '', text: '3 × torch' },
    ]);
  });

  it('says when a container is empty and shows a custom name', () => {
    expect(summarizeBlockEntity('minecraft:barrel', { Items: [], CustomName: '"Loot"' })).toEqual([
      { label: 'Name', text: 'Loot' },
      { label: 'Contents', text: 'empty' },
    ]);
  });

  it("shows a head's owner and a spawner's entity", () => {
    expect(summarizeBlockEntity('minecraft:player_head', { profile: { name: 'Steve' } })).toEqual([{ label: 'Owner', text: 'Steve' }]);
    expect(summarizeBlockEntity('minecraft:spawner', { SpawnData: { entity: { id: 'minecraft:zombie' } } })).toEqual([
      { label: 'Spawns', text: 'zombie' },
    ]);
  });
});
