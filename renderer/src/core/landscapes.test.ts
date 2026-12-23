import { describe, expect, it } from 'vitest';
import { suggestedLocation } from './location.ts';
import { groundProfile } from './ground.ts';
import { approach, landscapeLayout, TERRAIN_CELLS, landscapeKey, landscapeTint, landscapeVolume } from './landscapes.ts';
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
    ['glacier', 'packed_ice', 'snow_block'], ['badlands', 'red_sand', 'orange_terracotta'],
    ['ocean', 'sand', 'bubble_coral_block'], ['spruce', 'spruce_log', 'podzol'], ['cherry', 'cherry_log', 'pink_petals'],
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

  it('keeps the same forest around the full orbit and clears the camera path', () => {
    const build = house();
    const p = { ...defaultPhoto(build.size), landscape: 'spruce' as const };
    const clearance = { radius: 26, height: 8 };
    const key = landscapeKey(p, clearance);
    expect(landscapeKey({ ...p, orbit: -140 }, clearance)).toBe(key);
    expect(landscapeKey(p)).not.toBe(key);
    expect(landscapeKey(p, { ...clearance, height: 17 })).not.toBe(key);
    const field = landscapeVolume(build, p, clearance);
    const [w, , d] = field.size;
    expect(w).toBe(d);
    expect(field.cells.length).toBeLessThanOrEqual(TERRAIN_CELLS);
    const trunk = field.states.findIndex(s => s.name === 'minecraft:spruce_log');
    const quadrants = new Set<string>();
    let nearest = Infinity;
    field.cells.forEach((state, i) => {
      if (state !== trunk) return;
      const x = i % w - Math.floor(w / 2);
      const z = Math.floor(i / w) % d - Math.floor(d / 2);
      quadrants.add([x < 0, z < 0].join('/'));
      nearest = Math.min(nearest, Math.hypot(x, z));
    });
    expect(quadrants.size).toBe(4);
    expect(nearest).toBeGreaterThan(clearance.radius);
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

  it('budgets the actual view before inspecting or allocating a field', () => {
    for (const size of [[65,14,49], [9,161,6], [96,8,40]] as const) {
      const build = { ...house(), size, cells: new Uint32Array(size[0]*size[1]*size[2]) };
      const field = landscapeVolume(build);
      expect(field.cells.length).toBeLessThanOrEqual(TERRAIN_CELLS);
      expect(field.origin[0]).toBeLessThan(0);
      expect(field.origin[0] + field.size[0]).toBeGreaterThan(size[0]);
    }
    const view = { ...defaultPhoto([128,12,40]), landscape: 'glacier' as const, fov: 40 };
    const plan = landscapeLayout([128,12,40], view);
    expect(plan.height).toBeLessThan(42);
    expect(plan.width * plan.height * plan.depth).toBeLessThanOrEqual(TERRAIN_CELLS);
    expect(() => landscapeVolume({ ...house(), size: [512, 1, 1] }, view)).toThrow(/too much terrain/);
    expect(() => landscapeVolume({ ...house(), size: [1, 1600, 1] })).toThrow(/too much terrain/);
  });

  it.each(['badlands','glacier','ocean','meadow','lake'] as const)('continues the four edges without filling the %s footprint', landscape => {
    const base = house();
    const build = { ...base, states: [...base.states.slice(0,4), { name: 'minecraft:terracotta', properties: {} }] };
    build.cells.fill(4, 0, 54);
    build.cells.fill(4, 54, 63);
    build.cells[108] = 2; // a stair is not terrain
    const before = build.cells.slice();
    const field = landscapeVolume(build, { ...defaultPhoto(build.size), landscape, rotation: 90, east: 3 });
    const [w,,d] = field.size, [ox,oy,oz] = field.origin;
    const at = (x: number, y: number, z: number) => field.cells[x-ox + w*(z-oz + d*(y-oy))];
    for (let z = 0; z < 6; z++) for (let x = 0; x < 9; x++) {
      expect(at(x, 0, z)).toBe(0);
      for (const [u,v] of [[x,-1],[x,6],[-1,z],[9,z]] as const) {
        const top = v <= 0 ? 1 : 0;
        expect(at(u,top,v)).toBeGreaterThan(0);
        expect(at(u,top+1,v)).toBe(0);
      }
    }
    expect(build.cells).toEqual(before);
    expect(groundProfile(build, 'level')).toBeUndefined();
    build.cells.fill(0, 54);
    expect(groundProfile(build, 'auto')).toBeUndefined();
    expect(groundProfile(build, 'blend')!.at(1, 0)).toBe(1);
  });

  it('keeps render-only changes out of the terrain cache and respects surface, height and planting controls', () => {
    const build = house(), base = defaultPhoto(build.size);
    expect(landscapeKey({ ...base, waterline: 95 })).toBe(landscapeKey(base));
    for (const patch of [{ relief: 30 }, { vegetation: 0 }, { surface: 'sand' }, { ground: 'blend' }] as const)
      expect(landscapeKey({ ...base, ...patch })).not.toBe(landscapeKey(base));
    for (const landscape of ['spruce','badlands','ocean','glacier'] as const) {
      const field = landscapeVolume(build, { ...base, landscape, surface: 'gravel', vegetation: 0, relief: 0 });
      const area = field.size[0] * field.size[2];
      expect(field.cells.subarray(area).some(Boolean)).toBe(false);
      expect(field.states[field.cells[0]!]!.name).toEqual('minecraft:gravel');
    }
  });

  it('suggests biomes from placed materials and needs corroborating evidence to submerge a Build', () => {
    const states = ['air','packed_ice','terracotta','red_sand','prismarine','water','kelp'].map(id => ({ name: 'minecraft:' + id, properties: {} }));
    const build = { ...house(), states };
    expect(suggestedLocation(build)).toBe('meadow');
    build.cells.fill(1);
    expect(suggestedLocation(build)).toBe('glacier');
    build.cells.fill(2).fill(3, 80);
    expect(suggestedLocation(build)).toBe('badlands');
    build.cells.fill(4).fill(5, 130);
    expect(suggestedLocation(build)).toBe('meadow');
    build.cells.fill(6, 150);
    expect(suggestedLocation(build)).toBe('ocean');
  });
});
