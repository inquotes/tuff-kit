import { describe, expect, it } from 'vitest';
import { memorySource } from '../assets/index.ts';
import { BlockModelResolver } from '../blockstates/BlockModelResolver.ts';
import type { CellContext, CellQuad, StatePart } from '../mesh/sources.ts';
import type { BlockEntity, BlockState, BlockVolume, NbtCompound } from '../types.ts';
import type { ItemBounds, ItemStack } from '../items/index.ts';
import { Pose } from './boxes.ts';
import { isShelf, shelfItems, shelfLift, shelfSlotPose, shelfSource } from './shelf.ts';
import { isVault, VAULT_ITEM_POSE, vaultDisplayItem, vaultSource } from './vault.ts';

const r = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
const at = (pose: Pose, x: number, y: number, z: number) => {
  const m = pose.m;
  return [m[0]! * x + m[1]! * y + m[2]! * z + m[3]!, m[4]! * x + m[5]! * y + m[6]! * z + m[7]!, m[8]! * x + m[9]! * y + m[10]! * z + m[11]!].map(r);
};
const state = (name: string, properties: Record<string, string> = {}): BlockState => ({ name: `minecraft:${name}`, properties });
const item = (slot: number, id: string) => ({ Slot: slot, id: `minecraft:${id}`, count: 1 });

describe('shelves', () => {
  it('recognises every wood type’s shelf', () => {
    for (const wood of ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak', 'bamboo', 'crimson', 'warped']) {
      expect(isShelf(state(`${wood}_shelf`))).toBe(true);
    }
    expect(isShelf(state('bookshelf'))).toBe(false);
    expect(isShelf(state('chiseled_bookshelf'))).toBe(false);
  });

  it('places the three slots left to right along the back, a quarter size', () => {
    // Facing south (front towards +z): slots run west → east, 5 px apart, 4 px in front of the back.
    expect([0, 1, 2].map((slot) => at(shelfSlotPose('south', slot, false), 0, 0, 0))).toEqual([
      [0.1875, 0.5, 0.25],
      [0.5, 0.5, 0.25],
      [0.8125, 0.5, 0.25],
    ]);
    // Facing north: the same, turned 180° (slot 0 is now at the east end).
    expect([0, 1, 2].map((slot) => at(shelfSlotPose('north', slot, false), 0, 0, 0))).toEqual([
      [0.8125, 0.5, 0.75],
      [0.5, 0.5, 0.75],
      [0.1875, 0.5, 0.75],
    ]);
    expect(at(shelfSlotPose('east', 0, false), 0, 0, 0)).toEqual([0.25, 0.5, 0.8125]);
    expect(at(shelfSlotPose('west', 0, false), 0, 0, 0)).toEqual([0.75, 0.5, 0.1875]);
    // Aligned to the bottom: 4 px lower. A quarter of the item's size.
    expect(at(shelfSlotPose('south', 1, true), 0, 0, 0)).toEqual([0.5, 0.25, 0.25]);
    expect(at(shelfSlotPose('south', 1, true), 1, 0, 0)).toEqual([0.75, 0.25, 0.25]);
  });

  it('lifts each item by its box: bottom on the shelf when aligned, middle on the slot centre otherwise', () => {
    expect(shelfLift(-0.2, 0.6, true)).toBeCloseTo(0.2);
    expect(shelfLift(-0.2, 0.6, false)).toBeCloseTo(-0.2);
    const box: ItemBounds = { min: [-0.5, -0.2, -0.5], max: [0.5, 0.6, 0.5] };
    const renderer = { bounds: (stack: ItemStack) => (stack.id === 'minecraft:air_like' ? undefined : box) };
    const nbt: NbtCompound = { Items: [item(0, 'stick'), item(2, 'apple')], align_items_to_bottom: 1 };
    const placed = shelfItems(state('oak_shelf', { facing: 'south' }), nbt, renderer);
    expect(placed.map((p) => [p.stack.id, p.display])).toEqual([['minecraft:stick', 'on_shelf'], ['minecraft:apple', 'on_shelf']]);
    expect(at(placed[0]!.pose, 0, -0.2, 0)[1]).toBe(0.25); // box bottom on the shelf floor
    expect(at(placed[1]!.pose, 0, 0, 0)[0]).toBe(0.8125); // slot 2
    const centred = shelfItems(state('oak_shelf', { facing: 'south' }), { ...nbt, align_items_to_bottom: 0 }, renderer);
    expect(at(centred[0]!.pose, 0, 0.2, 0)[1]).toBe(0.5); // box middle at the slot centre
  });
});

describe('vaults', () => {
  it('reads shared_data.display_item and draws it at the centre, 0.4 up', () => {
    expect(isVault(state('vault', { ominous: 'true' }))).toBe(true);
    expect(vaultDisplayItem({ shared_data: { display_item: { id: 'minecraft:diamond', count: 1 } } })?.id).toBe('minecraft:diamond');
    expect(vaultDisplayItem({ shared_data: {} })).toBeUndefined();
    expect(vaultDisplayItem({})).toBeUndefined();
    expect(at(VAULT_ITEM_POSE, 0, 0, 0)).toEqual([0.5, 0.4, 0.5]);
  });
});

describe('item block sources', () => {
  const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const assets = memorySource(
    {
      'assets/minecraft/items/stone.json': json({ model: { type: 'model', model: 'minecraft:block/stone' } }),
      'assets/minecraft/models/block/stone.json': json({
        textures: { all: 'minecraft:block/stone' },
        elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(['up', 'down', 'north', 'south', 'east', 'west'].map((f) => [f, { texture: '#all' }])) }],
      }),
    },
    'test',
  );
  const context = { assets, resolver: new BlockModelResolver(assets), tint: () => -1 };

  function volumeOf(cells: [BlockState, NbtCompound | undefined][]) {
    const blockEntities = new Map<number, BlockEntity>();
    const entities = cells.map(([, nbt], i) => {
      if (nbt === undefined) return undefined;
      const be: BlockEntity = { pos: [i, 0, 0], nbt };
      blockEntities.set(i, be);
      return be;
    });
    const volume = { origin: [0, 0, 0], size: [cells.length, 1, 1], states: cells.map(([s]) => s), cells: Uint32Array.from(cells.map((_, i) => i)), blockEntities } as unknown as BlockVolume;
    return { volume, entities };
  }

  function emitted(part: StatePart, entity: BlockEntity | undefined): CellQuad[] {
    if (part.kind !== 'cell') throw new Error(`not a cell part: ${part.kind}`);
    const out: CellQuad[] = [];
    part.emit({ blockEntity: entity } as unknown as CellContext, { quad: (q) => out.push(q) });
    return out;
  }

  it('names the item textures in prepareTextures and draws only prepared block entities', async () => {
    const shelf = state('oak_shelf', { facing: 'south' });
    const source = shelfSource(context);
    const { volume, entities } = volumeOf([
      [shelf, { Items: [item(0, 'stone'), item(1, 'no_such_item')] }],
      [state('stone'), undefined],
    ]);
    const prepared = await source.prepareTextures!(volume);
    expect([...(prepared?.textures ?? [])].sort()).toEqual(['minecraft:block/stone', 'tuff-kit:item/fallback']);
    expect([...(prepared?.images?.keys() ?? [])]).toEqual(['tuff-kit:item/fallback']);
    const result = source.resolve(shelf)!;
    expect(result.adds).toBe(true);
    const quads = emitted(result.part, entities[0]);
    expect(quads.filter((q) => q.texture === 'minecraft:block/stone')).toHaveLength(6);
    expect(quads.some((q) => q.texture === 'tuff-kit:item/fallback')).toBe(true);
    // A block entity the last prepare didn't see: nothing (its textures may not be in the atlas).
    expect(emitted(result.part, { pos: [9, 9, 9], nbt: { Items: [item(0, 'stone')] } })).toEqual([]);
    expect(source.resolve(state('stone'))).toBeUndefined();
  });

  it('a vault with a display item draws it; one without prepares nothing', async () => {
    const vault = state('vault', { facing: 'north' });
    const source = vaultSource(context);
    const empty = volumeOf([[vault, { shared_data: {} }]]);
    expect(await source.prepareTextures!(empty.volume)).toBeUndefined();
    const { volume, entities } = volumeOf([[vault, { shared_data: { display_item: { id: 'minecraft:stone', count: 1 } } }]]);
    await source.prepareTextures!(volume);
    const quads = emitted(source.resolve(vault)!.part, entities[0]);
    expect(quads).toHaveLength(6);
    // `ground` with no display entry: the unit cube centred on the pose origin.
    const ys = quads.flatMap((q) => [1, 4, 7, 10].map((i) => r(q.positions[i]!)));
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([-0.1, 0.9]);
  });
});
