import { describe, expect, it } from 'vitest';
import type { CellQuad, CellContext, StatePart } from '../mesh/sources.ts';
import { memorySource } from '../assets/index.ts';
import type { BlockState, NbtCompound } from '../types.ts';
import { bakeEntityModel, Pose } from './boxes.ts';
import { bellSource } from './bell.ts';
import { CHEST_MODELS, chestPose, chestSource, chestTexture, chestTextureBase, chestTypeOf } from './chest.ts';
import { conduitSource } from './conduit.ts';
import { decoratedPotSource, potPose, potSherds, sherdPattern } from './pot.ts';
import { shulkerBoxSource, shulkerPose, shulkerTexture } from './shulker.ts';
import { copperGolemStatueSource, STATUE_MODELS, statuePoseOf, statueTexture } from './statue.ts';

const state = (name: string, properties: Record<string, string> = {}): BlockState => ({ name: `minecraft:${name}`, properties });
const r = (v: number) => Math.round(v * 1e4) / 1e4 + 0;

function bounds(quads: readonly CellQuad[]): number[][] {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const q of quads) {
    for (let i = 0; i < 12; i++) {
      min[i % 3] = Math.min(min[i % 3]!, q.positions[i]!);
      max[i % 3] = Math.max(max[i % 3]!, q.positions[i]!);
    }
  }
  return [min.map(r), max.map(r)];
}

/** Quads a cell part draws in a cell with the given block entity data. */
function emitted(part: StatePart, nbt?: NbtCompound): CellQuad[] {
  if (part.kind !== 'cell') throw new Error(`not a cell part: ${part.kind}`);
  const out: CellQuad[] = [];
  const cell = { blockEntity: nbt === undefined ? undefined : { pos: [0, 0, 0], nbt } } as unknown as CellContext;
  part.emit(cell, { quad: (q) => out.push(q) });
  return out;
}

const text = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const potPatterns = memorySource({
  'data/minecraft/decorated_pot_pattern/angler.json': text({ asset_id: 'minecraft:angler_pottery_pattern' }),
  'data/minecraft/decorated_pot_pattern/heart.json': text({ asset_id: 'minecraft:heart_pottery_pattern' }),
  'assets/minecraft/textures/entity/decorated_pot/angler_pottery_pattern.png': new Uint8Array(1),
  'assets/minecraft/textures/entity/decorated_pot/heart_pottery_pattern.png': new Uint8Array(1),
}, 'test');
const context = { assets: potPatterns, resolver: undefined as never, tint: () => -1 } as never;

/** The latch: the quads of the lock part. */
const lockOf = (type: 'single' | 'left' | 'right', facing: string) => bounds(bakeEntityModel({ ...CHEST_MODELS[type], parts: [CHEST_MODELS[type].parts[2]!] }, chestPose(facing), { texture: 't', renderType: 'solid' }));

describe('chests', () => {
  it('picks each kind’s texture and half (waxed copper shares the stage; ender has no halves)', () => {
    expect(chestTextureBase('minecraft:chest')).toBe('normal');
    expect(chestTextureBase('minecraft:trapped_chest')).toBe('trapped');
    expect(chestTextureBase('minecraft:ender_chest')).toBe('ender');
    expect(chestTextureBase('minecraft:copper_chest')).toBe('copper');
    expect(chestTextureBase('minecraft:waxed_weathered_copper_chest')).toBe('copper_weathered');
    expect(chestTextureBase('minecraft:oxidized_copper_chest')).toBe('copper_oxidized');
    expect(chestTextureBase('minecraft:barrel')).toBeUndefined();
    expect(chestTexture('normal', 'left')).toBe('minecraft:entity/chest/normal_left');
    expect(chestTexture('trapped', 'right')).toBe('minecraft:entity/chest/trapped_right');
    expect(chestTexture('ender', 'single')).toBe('minecraft:entity/chest/ender');
    expect(chestTypeOf(state('ender_chest', { facing: 'north' }))).toBe('single');
  });

  it('draws a single chest 14×10(+lid)×14 inside the block, latch on the facing side', () => {
    const part = chestSource(context).resolve(state('chest', { facing: 'south', type: 'single', waterlogged: 'false' }))!.part;
    expect(bounds(emitted(part))).toEqual([[r(1 / 16), 0, r(1 / 16)], [r(15 / 16), r(14 / 16), 1]]);
    expect(lockOf('single', 'south')).toEqual([[r(7 / 16), r(7 / 16), r(15 / 16)], [r(9 / 16), r(11 / 16), 1]]);
    expect(lockOf('single', 'north')).toEqual([[r(7 / 16), r(7 / 16), 0], [r(9 / 16), r(11 / 16), r(1 / 16)]]);
    expect(lockOf('single', 'east')[0]![0]).toBe(r(15 / 16));
    expect(lockOf('single', 'west')[1]![0]).toBe(r(1 / 16));
  });

  it('puts double-chest halves flush with the seam on the clockwise side and the latch halves at it', () => {
    // Facing south: the left half's partner is west (x − 1), the right half's is east.
    const left = chestSource(context).resolve(state('chest', { facing: 'south', type: 'left' }))!.part;
    const right = chestSource(context).resolve(state('chest', { facing: 'south', type: 'right' }))!.part;
    expect(bounds(emitted(left))[0]![0]).toBe(0);
    expect(bounds(emitted(left))[1]![0]).toBe(r(15 / 16));
    expect(bounds(emitted(right))[0]![0]).toBe(r(1 / 16));
    expect(bounds(emitted(right))[1]![0]).toBe(1);
    expect(lockOf('left', 'south').map((c) => c[0])).toEqual([0, r(1 / 16)]);
    expect(lockOf('right', 'south').map((c) => c[0])).toEqual([r(15 / 16), 1]);
    // No faces at the seam: nothing of the left half faces west at x = 0.
    const atSeam = emitted(left).filter((q) => [0, 3, 6, 9].every((i) => q.positions[i] === 0));
    expect(atSeam).toHaveLength(0);
    expect(emitted(left).every((q) => q.texture === 'minecraft:entity/chest/normal_left')).toBe(true);
  });

  it('ignores neighbours: a state draws the same whatever is next to it', () => {
    const source = chestSource(context);
    const a = emitted(source.resolve(state('trapped_chest', { facing: 'south', type: 'single' }))!.part);
    expect(a.every((q) => q.texture === 'minecraft:entity/chest/trapped')).toBe(true);
    expect(source.resolve(state('stone'))).toBeUndefined();
  });
});

describe('shulker boxes', () => {
  it('maps every colour and the undyed box to its texture', () => {
    expect(shulkerTexture('minecraft:shulker_box')).toBe('minecraft:entity/shulker/shulker');
    expect(shulkerTexture('minecraft:light_blue_shulker_box')).toBe('minecraft:entity/shulker/shulker_light_blue');
    expect(shulkerTexture('minecraft:rainbow_shulker_box')).toBeUndefined();
  });

  it('fills the block (less 0.0005) and turns the lid towards facing', () => {
    const part = shulkerBoxSource(context).resolve(state('red_shulker_box', { facing: 'up' }))!.part;
    expect(bounds(emitted(part))).toEqual([[0.0003, 0.0003, 0.0003], [0.9998, 0.9998, 0.9998]].map((c) => c.map((v) => r(v))));
    // The lid's top centre (model (0, 8, 0) px under the lid pivot) ends up at the facing side.
    const lidTop = (facing: string) => shulkerPose(facing).apply(0, 0.5, 0).map(r);
    expect(lidTop('up')).toEqual([0.5, r(0.5 + 0.9995 * 0.5), 0.5]);
    expect(lidTop('down')[1]).toBe(r(0.5 - 0.9995 * 0.5));
    expect(lidTop('north')[2]).toBe(r(0.5 - 0.9995 * 0.5));
    expect(lidTop('south')[2]).toBe(r(0.5 + 0.9995 * 0.5));
    expect(lidTop('west')[0]).toBe(r(0.5 - 0.9995 * 0.5));
    expect(lidTop('east')[0]).toBe(r(0.5 + 0.9995 * 0.5));
  });

  it('draws both sides (entityCutout)', () => {
    expect(emitted(shulkerBoxSource(context).resolve(state('shulker_box', { facing: 'up' }))!.part)).toHaveLength(24);
  });
});

describe('bell body and conduit', () => {
  it('adds the body, the same for every attachment', () => {
    const source = bellSource();
    const floor = source.resolve(state('bell', { attachment: 'floor', facing: 'north' }))!;
    const wall = source.resolve(state('bell', { attachment: 'double_wall', facing: 'east' }))!;
    expect(floor.adds).toBe(true);
    expect(wall.part).toBe(floor.part);
    expect(bounds(emitted(floor.part))).toEqual([[0.25, 0.25, 0.25], [0.75, r(13 / 16), 0.75]]);
    expect(source.resolve(state('stone'))).toBeUndefined();
  });

  it('draws the inactive conduit shell centred, 6 px wide', () => {
    const part = conduitSource().resolve(state('conduit', { waterlogged: 'true' }))!.part;
    expect(bounds(emitted(part))).toEqual([[r(5 / 16), r(5 / 16), r(5 / 16)], [r(11 / 16), r(11 / 16), r(11 / 16)]]);
  });
});

describe('decorated pots', () => {
  it('reads sherds from the 26.3 compound and the older list', () => {
    expect(potSherds({ sherds: { front: { id: 'minecraft:heart_pottery_sherd', count: 1 }, back: 'minecraft:angler_pottery_sherd' } })).toEqual({
      back: 'minecraft:angler_pottery_sherd',
      left: undefined,
      right: undefined,
      front: 'minecraft:heart_pottery_sherd',
    });
    expect(potSherds({ sherds: ['minecraft:brick', 'minecraft:a_pottery_sherd', 'minecraft:brick', 'minecraft:b_pottery_sherd'] })).toEqual({
      back: 'minecraft:brick',
      left: 'minecraft:a_pottery_sherd',
      right: 'minecraft:brick',
      front: 'minecraft:b_pottery_sherd',
    });
    expect(potSherds(undefined).front).toBeUndefined();
    expect(sherdPattern('minecraft:arms_up_pottery_sherd')).toBe('minecraft:arms_up');
    expect(sherdPattern('minecraft:brick')).toBeUndefined();
  });

  it('textures each side from its sherd via the pattern registry, the plain side otherwise', () => {
    const part = decoratedPotSource(context).resolve(state('decorated_pot', { facing: 'north', cracked: 'false' }))!.part;
    expect(part.kind === 'cell' && part.textures).toEqual([
      'minecraft:entity/decorated_pot/decorated_pot_base',
      'minecraft:entity/decorated_pot/decorated_pot_side',
      'minecraft:entity/decorated_pot/angler_pottery_pattern',
      'minecraft:entity/decorated_pot/heart_pottery_pattern',
    ]);
    const quads = emitted(part, { sherds: { front: { id: 'minecraft:heart_pottery_sherd' }, left: 'minecraft:brick' } });
    // Facing north: the front faces south (z = 15/16).
    const front = quads.find((q) => q.texture.endsWith('heart_pottery_pattern'))!;
    expect([0, 3, 6, 9].map((i) => r(front.positions[i + 2]!))).toEqual([r(15 / 16), r(15 / 16), r(15 / 16), r(15 / 16)]);
    expect(quads.filter((q) => q.texture.endsWith('decorated_pot_side'))).toHaveLength(3);
    // The neck's lip, shrunk by 0.1 px, tops out at 19.9 px.
    expect(bounds(quads)[1]![1]).toBeCloseTo(19.9 / 16, 3);
    expect(emitted(part).filter((q) => q.texture.endsWith('decorated_pot_side'))).toHaveLength(4);
  });

  it('turns the front away from facing', () => {
    const front = (facing: string) => potPose(facing).apply(0.5, 0.5, 15 / 16).map(r);
    expect(front('north')).toEqual([0.5, 0.5, r(15 / 16)]);
    expect(front('south')).toEqual([0.5, 0.5, r(1 / 16)]);
    expect(front('east')).toEqual([r(1 / 16), 0.5, 0.5]);
    expect(front('west')).toEqual([r(15 / 16), 0.5, 0.5]);
  });
});

describe('copper golem statues', () => {
  it('maps stages (waxed shares) to textures and reads the pose', () => {
    expect(statueTexture('minecraft:copper_golem_statue')).toBe('minecraft:entity/copper_golem/copper_golem');
    expect(statueTexture('minecraft:waxed_oxidized_copper_golem_statue')).toBe('minecraft:entity/copper_golem/copper_golem_oxidized');
    expect(statueTexture('minecraft:copper_golem')).toBeUndefined();
    expect(statuePoseOf('star')).toBe('star');
    expect(statuePoseOf(undefined)).toBe('standing');
  });

  it('stands on the block’s floor, 24 px tall, looking towards facing', () => {
    const source = copperGolemStatueSource(context);
    const standing = emitted(source.resolve(state('copper_golem_statue', { facing: 'south', copper_golem_pose: 'standing' }))!.part);
    const [min, max] = bounds(standing);
    expect(min![1]!).toBe(0);
    expect(max![1]!).toBeCloseTo(24 / 16, 2);
    // The nose (the only box reaching 6 px in front of the head) is on the facing side.
    expect(max![2]!).toBeCloseTo(0.5 + 6 / 16, 2);
    const north = bounds(emitted(source.resolve(state('copper_golem_statue', { facing: 'north', copper_golem_pose: 'standing' }))!.part));
    expect(north[0]![2]!).toBeCloseTo(0.5 - 6 / 16, 2);
  });

  it('has a model for every pose, each one drawn both sides', () => {
    for (const pose of ['standing', 'sitting', 'running', 'star'] as const) {
      const quads = bakeEntityModel(STATUE_MODELS[pose], Pose.IDENTITY, { texture: 't', renderType: 'cutout' });
      expect(quads.length % 2).toBe(0);
      expect(quads.length).toBeGreaterThan(100);
    }
  });
});
