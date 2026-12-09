import { describe, expect, it } from 'vitest';
import { NO_REGION, type BlockVolume, type Vec3 } from '../types.ts';
import { parseLitematic } from './litematic.ts';
import { litematic, type TestRegion } from './test-litematic.ts';
import { buildVolume } from './volume.ts';

const index = (v: BlockVolume, [x, y, z]: Vec3) => x + z * v.size[0] + y * v.size[0] * v.size[2];
const nameAt = (v: BlockVolume, p: Vec3) => v.states[v.cells[index(v, p)]!]!.name;

describe('buildVolume', () => {
  // A: 3×1×1 stone at x 0..2. B: 2×1×1 at x 2..3 (drawn with negative Size from x 3),
  // holding air over A's last cell, then glass. C: 1×1×1 far away at x 6, leaving a gap.
  const a: TestRegion = {
    name: 'A', position: [0, 0, 0], size: [3, 1, 1],
    table: [{ name: 'minecraft:air' }, { name: 'minecraft:stone' }, { name: 'minecraft:chest', properties: { facing: 'north', type: 'single' } }],
    cells: [1, 1, 2],
    blockEntities: [{ pos: [2, 0, 0], id: 'minecraft:chest' }, { pos: [1, 0, 0], id: 'minecraft:fake' }],
    entities: [{ pos: [0.5, 0, 0.5], id: 'minecraft:pig' }],
  };
  const b: TestRegion = {
    name: 'B', position: [3, 0, 0], size: [-2, 1, 1],
    table: [{ name: 'minecraft:air' }, { name: 'minecraft:glass' }],
    cells: [0, 1],
    entities: [{ pos: [0.5, 0, 0.5], id: 'minecraft:cow' }],
  };
  const c: TestRegion = {
    name: 'C', position: [6, 2, -1], size: [1, 1, 1],
    // Same chest state as A but with properties in another order: must dedupe.
    table: [{ name: 'minecraft:chest', properties: { type: 'single', facing: 'north' } }],
    cells: [0],
    blockEntities: [{ pos: [0, 0, 0], id: 'minecraft:chest' }],
  };
  const volume = buildVolume(parseLitematic(litematic([a, b, c])));

  it('spans all Regions with air at state 0 and deduplicated states', () => {
    expect(volume.origin).toEqual([0, 0, -1]);
    expect(volume.size).toEqual([7, 3, 2]);
    expect(volume.states.map((s) => s.name)).toEqual(['minecraft:air', 'minecraft:stone', 'minecraft:chest', 'minecraft:glass']);
    expect(volume.regionNames).toEqual(['A', 'B', 'C']);
  });

  it('lets the later Region win overlaps, air included', () => {
    const row = [0, 1, 2, 3, 4, 5, 6].map((x) => nameAt(volume, [x, 0, 1]));
    expect(row).toEqual(['minecraft:stone', 'minecraft:stone', 'minecraft:air', 'minecraft:glass', 'minecraft:air', 'minecraft:air', 'minecraft:air']);
    const owners = [0, 1, 2, 3, 4].map((x) => volume.regionOf[index(volume, [x, 0, 1])]);
    expect(owners).toEqual([0, 0, 1, 1, NO_REGION]);
    expect(nameAt(volume, [6, 2, 0])).toBe('minecraft:chest');
    expect(volume.regionOf[index(volume, [6, 2, 0])]).toBe(2);
  });

  it('keeps only block entities of the Region that supplied their cell', () => {
    expect([...volume.blockEntities.keys()]).toEqual([index(volume, [1, 0, 1]), index(volume, [6, 2, 0])]);
    expect(volume.blockEntities.get(index(volume, [6, 2, 0]))!.pos).toEqual([6, 2, 0]);
    expect(volume.blockEntities.get(index(volume, [1, 0, 1]))!.nbt['id']).toBe('minecraft:fake');
  });

  it('translates entities into volume coordinates', () => {
    expect(volume.entities.map((e) => [e.id, e.pos])).toEqual([
      ['minecraft:pig', [0.5, 0, 1.5]],
      ['minecraft:cow', [3.5, 0, 1.5]], // relative to B's Position (x 3), not its minimum corner (x 2)
    ]);
  });

  it('warns about overlaps and how many cells differed', () => {
    expect(volume.warnings).toEqual([
      'Regions "A" and "B" overlap in 1 cells; their contents differ in 1 of them. "B", later in the file, wins.',
    ]);
    const same: TestRegion = { ...a, name: 'A2', blockEntities: [], entities: [] };
    const v = buildVolume(parseLitematic(litematic([a, same])));
    expect(v.warnings).toEqual(['Regions "A" and "A2" overlap in 3 cells; their contents differ in 0 of them. "A2", later in the file, wins.']);
    expect(v.blockEntities.size).toBe(0);
  });

  it('handles a Schematic without Regions', () => {
    const v = buildVolume(parseLitematic(litematic([])));
    expect(v.size).toEqual([0, 0, 0]);
    expect(v.states).toEqual([{ name: 'minecraft:air', properties: {} }]);
  });
});
