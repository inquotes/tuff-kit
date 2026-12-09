import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseNbt } from '../nbt/index.ts';
import type { BlockVolume, NbtCompound, Schematic, Vec3 } from '../types.ts';
import { parseLitematic } from './litematic.ts';
import { buildVolume } from './volume.ts';

const samples = fileURLToPath(new URL('../../../samples/', import.meta.url));
const MOSSFARM = `${samples}mossfarm/mossfarm.litematic`;
const MIS012 = `${samples}local/mis012/mis012.litematic`;

const AIR_LIKE = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air']);

/** Block-entity ID → which block names may own it. */
function ownsBlockEntity(blockName: string, beId: string): boolean {
  const block = blockName.replace(/^minecraft:/, '');
  const id = beId.replace(/^minecraft:/, '');
  const patterns: Record<string, RegExp> = {
    sign: /_sign$/,
    hanging_sign: /_hanging_sign$/,
    shelf: /_shelf$/,
    bed: /_bed$/,
    banner: /_banner$/,
    skull: /_(skull|head)$/,
    shulker_box: /shulker_box$/,
  };
  return patterns[id]?.test(block) ?? block === id;
}

interface Loaded {
  schematic: Schematic;
  volume: BlockVolume;
  metadata: NbtCompound;
  names: Map<string, number>;
}

function load(path: string): Loaded {
  const bytes = readFileSync(path);
  const schematic = parseLitematic(bytes);
  const volume = buildVolume(schematic);
  const metadata = parseNbt(bytes).value['Metadata'] as NbtCompound;
  const names = new Map<string, number>();
  for (const c of volume.cells) {
    const n = volume.states[c]!.name;
    names.set(n, (names.get(n) ?? 0) + 1);
  }
  return { schematic, volume, metadata, names };
}

const nameAt = (v: BlockVolume, [x, y, z]: Vec3) => v.states[v.cells[x + z * v.size[0] + y * v.size[0] * v.size[2]]!]!.name;
const countMatching = (names: Map<string, number>, re: RegExp) =>
  [...names].filter(([n]) => re.test(n)).reduce((sum, [, c]) => sum + c, 0);

/** The ground truth: the file's own Metadata, and block entities sitting on blocks that own them. */
function crossCheck({ schematic, volume, metadata, names }: Loaded): void {
  const enclosing = metadata['EnclosingSize'] as NbtCompound;
  expect(volume.size).toEqual([enclosing['x'], enclosing['y'], enclosing['z']]);
  expect(volume.size[0] * volume.size[1] * volume.size[2]).toBe(metadata['TotalVolume']);
  expect(schematic.regions).toHaveLength(metadata['RegionCount'] as number);
  const nonAir = [...names].filter(([n]) => !AIR_LIKE.has(n)).reduce((sum, [, c]) => sum + c, 0);
  expect(nonAir).toBe(metadata['TotalBlocks']);

  expect(volume.blockEntities.size).toBeGreaterThan(0);
  const misplaced = [...volume.blockEntities.values()]
    .filter((be) => !ownsBlockEntity(nameAt(volume, be.pos), be.nbt['id'] as string))
    .map((be) => `${String(be.nbt['id'])} at ${be.pos.join(',')} on ${nameAt(volume, be.pos)}`);
  expect(misplaced).toEqual([]);

  // And the converse: every container/sign cell has its block entity.
  volume.cells.forEach((c, i) => {
    if (/(chest|hopper|_sign|shulker_box|barrel)$/.test(volume.states[c]!.name)) {
      expect(volume.blockEntities.has(i), `${volume.states[c]!.name} at cell ${i}`).toBe(true);
    }
  });
  expect(volume.warnings).toEqual([]);
}

describe('mossfarm sample', () => {
  const loaded = load(MOSSFARM);
  const { schematic, volume, names } = loaded;

  it('matches what the file says about itself', () => {
    expect(schematic).toMatchObject({ formatVersion: 7, dataVersion: 5023, author: 'alexinquotes', name: 'Unnamed' });
    const [region] = schematic.regions;
    expect(region!.origin).toEqual([0, 0, 0]); // Position (57, 30, 0) with Size (-58, -31, 53)
    expect(region!.size).toEqual([58, 31, 53]);
    expect(region!.states).toHaveLength(342);
    crossCheck(loaded);
  });

  it('contains water, lava, a bed and chests', () => {
    expect(names.get('minecraft:water')).toBeGreaterThan(0);
    expect(names.get('minecraft:lava')).toBeGreaterThan(0);
    expect(names.get('minecraft:cyan_bed')).toBe(2);
    expect(names.get('minecraft:chest')).toBe(48);
  });

  it('places both hopper minecarts on rails', () => {
    expect(volume.entities.map((e) => e.id)).toEqual(['minecraft:hopper_minecart', 'minecraft:hopper_minecart']);
    for (const e of volume.entities) {
      expect(nameAt(volume, e.pos.map(Math.floor) as unknown as Vec3)).toMatch(/rail$/);
    }
  });
});

describe.skipIf(!existsSync(MIS012))('mis012 sample (local only)', () => {
  it('matches what the file says about itself', () => {
    const loaded = load(MIS012);
    const { schematic, volume, names } = loaded;
    expect(schematic.formatVersion).toBe(7);
    expect(schematic.regions[0]!.size).toEqual([19, 14, 43]);
    expect(schematic.regions[0]!.states).toHaveLength(256);
    crossCheck(loaded);
    expect(names.get('minecraft:chest')).toBe(895);
    expect(countMatching(names, /_sign$/)).toBe(73);
    expect(names.get('minecraft:shulker_box')).toBe(1);
    expect(names.get('minecraft:ender_chest')).toBe(1);
    const beIds = [...volume.blockEntities.values()].map((b) => b.nbt['id']);
    expect(beIds.filter((id) => id === 'minecraft:chest')).toHaveLength(895);
    expect(beIds.filter((id) => id === 'minecraft:sign')).toHaveLength(73);
  });
});
