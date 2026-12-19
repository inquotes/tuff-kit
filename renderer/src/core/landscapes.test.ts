import { describe, expect, it } from 'vitest';
import { approach, landscapeKey, landscapeTint, landscapeVolume } from './landscapes.ts';
import { defaultPhoto } from './photo.ts';
import type { BlockVolume } from './types.ts';

function house(): BlockVolume {
  return {
    size: [9, 3, 6], origin: [-3, 1, 10],
    states: ['air', 'oak_door', 'stone_stairs', 'dirt_path', 'bricks'].map(id => ({ name: 'minecraft:' + id, properties: {} })),
    cells: new Uint32Array(162), regionOf: new Uint16Array(162), regionNames: ['House'],
    entities: [], blockEntities: new Map(), warnings: [],
  };
}

describe('photograph landscapes', () => {
  it.each([
    ['spruce', 'spruce_log', 'podzol'], ['cherry', 'cherry_log', 'pink_petals'],
    ['winter', 'spruce_log', 'snow'], ['desert', 'jungle_log', 'cactus'], ['garden', 'lantern', 'stone_bricks'],
    ['lake', 'water', 'sugar_cane'], ['valley', 'snow_block', 'tuff'], ['autumn', 'dark_oak_log', 'leaf_litter'],
  ] as const)(
    'generates distinct, repeatable %s scenery around a rotated build', (landscape, feature, cover) => {
      const build = house();
      const settings = { ...defaultPhoto(build.size), landscape, east: 4, south: -8, rotation: 90, variation: 17 };
      const field = landscapeVolume(build, settings);
      const contains = (name: string) => field.cells.includes(field.states.findIndex(s => s.name === 'minecraft:' + name));
      expect(contains(feature)).toBe(true);
      expect(contains(cover)).toBe(true);
      const repeat = landscapeVolume(build, settings);
      expect(field.cells.every((n, i) => n === repeat.cells[i])).toBe(true);
      const other = landscapeVolume(build, { ...settings, variation: 18 });
      expect(field.cells.some((n, i) => n !== other.cells[i])).toBe(true);
    });

  it('aligns the dock with the front steps and keeps the lake out of the footprint', () => {
    const build = house();
    build.cells[6 + 5 * 9] = 2;
    const field = landscapeVolume(build, { ...defaultPhoto(build.size), landscape: 'lake' });
    const [ox, , oz] = field.origin;
    const surface = (x: number, z: number) => field.states[field.cells[x - ox + (z - oz) * field.size[0]]!]!.name;
    for (let x = 0; x < 9; x++) for (let z = 0; z < 6; z++) expect(surface(x, z)).toBe('minecraft:grass_block');
    for (let z = 7; z <= 13; z++) expect(surface(6, z)).toBe('minecraft:spruce_planks');
    expect(surface(6, 14)).toBe('minecraft:water');
  });

  it('scopes seasonal tints to autumn foliage, preserving the original resolver', () => {
    const normal = () => 0x123456;
    const autumn = landscapeTint('autumn', normal);
    const oak = { name: 'minecraft:oak_leaves', properties: {} };
    expect(autumn(oak, 0)).not.toBe(normal());
    expect(autumn({ ...oak, name: 'minecraft:water' }, 0)).toBe(normal());
    expect(landscapeTint('meadow', normal)(oak, 0)).toBe(normal());
  });

  it('reuses terrain within a camera sector and extends the foreground for a narrow lens', () => {
    const base = defaultPhoto([51, 13, 48]);
    expect(landscapeKey({ ...base, orbit: 30, zoom: 120, tilt: 2, sun: 17 })).toBe(landscapeKey(base));
    for (const patch of [{ orbit: -35 }, { fov: 32 }, { south: -1 }, { rotation: 180 }, { variation: 1 }]) {
      expect(landscapeKey({ ...base, ...patch })).not.toBe(landscapeKey(base));
    }
    const build: BlockVolume = { ...house(), size: [51, 13, 48], cells: new Uint32Array(51 * 13 * 48) };
    const field = landscapeVolume(build, { ...base, tilt: 2, fov: 32, zoom: 75 });
    expect(field.origin[2] + field.size[2]).toBeGreaterThan(225);
  });

  it('lines up with a path, steps or door in order of preference', () => {
    const build = house();
    expect(approach(build)).toBe(0);
    build.cells[2 + 4 * 9 + 54] = 1;
    expect(approach(build)).toBe(-2);
    build.cells[7 + 5 * 9] = 2;
    expect(approach(build)).toBe(3);
    build.cells[3 + 5 * 9] = 3;
    expect(approach(build)).toBe(-1);
  });

  it('keeps the clearing level, leaves the house untouched and repeats exactly', () => {
    const build = house();
    build.cells[7 + 5 * 9] = 2;
    const original = build.cells.slice();
    const field = landscapeVolume(build);
    const [w, h, d] = field.size;
    const [ox, oy, oz] = field.origin;
    const at = (x: number, y: number, z: number) => field.cells[x - ox + w * (z - oz + d * (y - oy))]!;
    for (let z = 0; z < 6; z++) for (let x = 0; x < 9; x++) {
      expect(field.states[at(x, -1, z)]!.name).toBe('minecraft:grass_block');
      for (let y = 0; y < h - 1; y++) expect(at(x, y, z)).toBe(0);
    }
    expect(field.states[at(7, -1, 6)]!.name).toMatch(/dirt_path|gravel|coarse_dirt/);
    expect(at(7, 0, 6)).toBe(0);
    const repeat = landscapeVolume(build);
    expect(repeat.cells.every((state, i) => field.cells[i] === state)).toBe(true);
    expect(build.cells).toEqual(original);
  });

  it('plants along inset walls while keeping doorways, overhangs and enclosed air clear', () => {
    const build = house();
    for (let x = 0; x < 9; x++) build.cells[x + 3 * 9] = 4;
    build.cells[4 + 3 * 9] = 1;
    build.cells[8 + 2 * 9] = 4;
    build.cells[1 + 4 * 9 + 2 * 54] = 4;
    const field = landscapeVolume(build);
    const [w, , d] = field.size;
    const [ox, oy, oz] = field.origin;
    const ground = (x: number, z: number) => field.cells[x - ox + w * (z - oz - d * oy)];
    expect(ground(0, 4)).not.toBe(0);
    expect(ground(1, 4)).toBe(0);
    expect(ground(4, 4)).toBe(0);
    expect(ground(7, 2)).toBe(0);
    for (let x = 0; x < 9; x++) expect(ground(x, 3)).toBe(0);
  });

  it('keeps terrain at ground level for a tall farm', () => {
    const build:BlockVolume = { ...house(), size:[9,144,6], cells:new Uint32Array(9 * 144 * 6) };
    const field = landscapeVolume(build);
    expect(field.size[1]).toBe(36);
    expect(field.origin[1]).toBe(-1);
  });

  it('rejects oversized landscapes before allocating the field', () => {
    expect(() => landscapeVolume({ ...house(), size: [65, 1, 1] })).toThrow(/64/);
    expect(() => landscapeVolume({ ...house(), size: [1, 161, 1] })).toThrow(/160/);
  });
});
