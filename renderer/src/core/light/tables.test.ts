import { describe, expect, it } from 'vitest';
import type { BlockState } from '../types.ts';
import { blockLight, emission } from './blocks.ts';
import { buildLightTables } from './tables.ts';

const state = (name: string, properties: Record<string, string> = {}): BlockState => ({
  name: `minecraft:${name}`,
  properties,
});

describe('emission', () => {
  it.each([
    ['torch', {}, 14],
    ['wall_torch', { facing: 'north' }, 14],
    ['soul_torch', {}, 10],
    ['redstone_torch', { lit: 'true' }, 7],
    ['redstone_torch', { lit: 'false' }, 0],
    ['glowstone', {}, 15],
    ['sea_lantern', {}, 15],
    ['lantern', { hanging: 'false', waterlogged: 'false' }, 15],
    ['soul_lantern', { hanging: 'false', waterlogged: 'false' }, 10],
    ['furnace', { facing: 'north', lit: 'true' }, 13],
    ['furnace', { facing: 'north', lit: 'false' }, 0],
    ['redstone_lamp', { lit: 'true' }, 15],
    ['candle', { candles: '3', lit: 'true', waterlogged: 'false' }, 9],
    ['candle', { candles: '3', lit: 'false', waterlogged: 'false' }, 0],
    ['sea_pickle', { pickles: '4', waterlogged: 'true' }, 15],
    ['sea_pickle', { pickles: '4', waterlogged: 'false' }, 0],
    ['light', { level: '9', waterlogged: 'false' }, 9],
    ['respawn_anchor', { charges: '2' }, 7],
    ['cave_vines', { age: '0', berries: 'true' }, 14],
    ['glow_lichen', { down: 'true', east: 'false', north: 'false', south: 'false', up: 'false', west: 'false', waterlogged: 'false' }, 7],
    ['exposed_copper_bulb', { lit: 'true', powered: 'false' }, 12],
    ['magma_block', {}, 3],
    ['lava', { level: '0' }, 15],
    ['end_rod', { facing: 'up' }, 14],
    ['stone', {}, 0],
  ])('%s %o emits %i', (name, props, level) => {
    expect(emission(state(name, props))).toBe(level);
  });
});

describe('blockLight', () => {
  it('describes opacity and shapes as the game does', () => {
    expect(blockLight(state('stone'))).toMatchObject({ dampening: 15, solid: true, occlusion: 0, shade: 0.2 });
    expect(blockLight(state('glass'))).toMatchObject({ dampening: 0, solid: false, shade: 1 });
    expect(blockLight(state('tinted_glass'))).toMatchObject({ dampening: 15, solid: false });
    expect(blockLight(state('water', { level: '0' })).dampening).toBe(1);
    expect(blockLight(state('oak_leaves', { distance: '1', persistent: 'true', waterlogged: 'false' }))).toMatchObject({
      dampening: 1,
      shade: 0.2,
    });
    expect(blockLight(state('oak_fence', { waterlogged: 'true' })).dampening).toBe(1);
    // A bottom slab's down side is whole; its sides are covered on their lower half.
    const slab = blockLight(state('oak_slab', { type: 'bottom', waterlogged: 'false' }));
    expect(slab.dampening).toBe(0);
    expect(slab.occlusion & 0xf).toBe(0xf);
    expect((slab.occlusion >>> 4) & 0xf).toBe(0);
    expect((slab.occlusion >>> 8) & 0xf).toBe(0b0011);
    expect(blockLight(state('magma_block')).emissive).toBe(true);
  });
});

describe('buildLightTables', () => {
  it('fills per-state arrays, treating unknown full cubes as stone', () => {
    const states = [state('air'), state('torch'), state('stone'), { name: 'mod:ore', properties: {} }, { name: 'mod:rail', properties: {} }];
    const t = buildLightTables(states, (s) => ({ fullOpaqueCube: s.name === 'mod:ore' }));
    expect([...t.emission]).toEqual([0, 14, 0, 0, 0]);
    expect([...t.dampening]).toEqual([0, 0, 15, 15, 0]);
    expect([...t.solid]).toEqual([0, 0, 1, 1, 0]);
  });
});
