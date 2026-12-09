// Real-jar checks of the block catalog against the Target version's client jar. Skipped when the jar isn't installed.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { openZip } from '../assets/zip.ts';
import { buildCatalog } from './build.ts';
import { parseCatalog, serializeCatalog } from './json.ts';
import { shapedVariant } from './lookup.ts';
import type { Catalog } from './types.ts';

const JAR = join(homedir(), 'MultiMC/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar');
const PREFIX = 'assets/minecraft/blockstates/';

describe.skipIf(!existsSync(JAR))('block catalog from client jar 26.3', () => {
  let catalog: Catalog;
  let names: string[];
  let buildMs: number;

  beforeAll(() => {
    const assets = openZip(readFileSync(JAR), 'client jar 26.3');
    names = assets.list(PREFIX).filter((p) => p.endsWith('.json')).map((p) => `minecraft:${p.slice(PREFIX.length, -5)}`);
    const t0 = performance.now();
    catalog = buildCatalog(assets, '26.3');
    buildMs = performance.now() - t0;
  });

  const members = (family: string) => catalog.families[family]!.members.map((m) => m.slice('minecraft:'.length));

  it('has a block record and a Family for every blockstate file, quickly', () => {
    expect(names.length).toBe(1288);
    expect(Object.keys(catalog.blocks).sort()).toEqual([...names].sort());
    const inFamilies = Object.values(catalog.families).flatMap((f) => f.members);
    expect(inFamilies.sort()).toEqual([...names].sort()); // each block in exactly one Family
    for (const block of Object.values(catalog.blocks)) expect(catalog.families[block.family]?.members).toContain(block.id);
    expect(buildMs).toBeLessThan(5000);
  });

  it('has the Families the first Palette uses', () => {
    for (const id of ['cobblestone', 'andesite', 'tuff', 'spruce', 'dark_oak', 'white_concrete', 'calcite', 'deepslate', 'diorite']) {
      expect(catalog.families[id], id).toBeDefined();
    }
  });

  it('Spruce is planks, logs, stripped logs, wood and all their shapes', () => {
    expect(members('spruce').sort()).toEqual(
      [
        'spruce_planks', 'spruce_log', 'stripped_spruce_log', 'spruce_wood', 'stripped_spruce_wood', 'spruce_stairs', 'spruce_slab',
        'spruce_fence', 'spruce_fence_gate', 'spruce_door', 'spruce_trapdoor', 'spruce_sign', 'spruce_wall_sign',
        'spruce_hanging_sign', 'spruce_wall_hanging_sign', 'spruce_button', 'spruce_pressure_plate', 'spruce_shelf',
      ].sort(),
    );
    expect(catalog.families['spruce']).toMatchObject({ name: 'Spruce', representative: 'minecraft:spruce_planks' });
    expect(catalog.families['dark_oak']!.name).toBe('Dark Oak');
    for (const wood of ['bamboo', 'crimson', 'warped', 'cherry', 'mangrove', 'pale_oak']) expect(members(wood)).toContain(`${wood}_planks`);
    expect(members('crimson')).toEqual(expect.arrayContaining(['crimson_stem', 'stripped_crimson_hyphae']));
    expect(members('bamboo')).toEqual(expect.arrayContaining(['bamboo_block', 'bamboo_mosaic_slab']));
  });

  it('Stone and Cobblestone are two Families', () => {
    expect(members('stone')).toEqual(
      expect.arrayContaining(['stone', 'stone_bricks', 'mossy_stone_bricks', 'cracked_stone_bricks', 'chiseled_stone_bricks', 'smooth_stone', 'stone_brick_wall']),
    );
    expect(members('stone')).not.toContain('cobblestone');
    expect(members('cobblestone')).toEqual(expect.arrayContaining(['cobblestone', 'mossy_cobblestone', 'cobblestone_wall', 'mossy_cobblestone_stairs']));
  });

  it('variants join their material', () => {
    expect(members('diorite')).toContain('polished_diorite');
    expect(members('deepslate')).toEqual(
      expect.arrayContaining(['deepslate', 'cobbled_deepslate', 'polished_deepslate', 'deepslate_bricks', 'deepslate_tiles', 'chiseled_deepslate']),
    );
    expect(members('tuff')).toEqual(expect.arrayContaining(['tuff', 'polished_tuff', 'tuff_bricks', 'chiseled_tuff', 'chiseled_tuff_bricks']));
    expect(members('white_concrete').sort()).toEqual(['white_concrete', 'white_concrete_powder', 'white_concrete_slab', 'white_concrete_stairs']);
    expect(members('brick')).toContain('bricks');
    expect(members('prismarine')).not.toContain('dark_prismarine');
  });

  it('relates full blocks to their shaped variants', () => {
    expect(catalog.blocks['minecraft:spruce_planks']!.variants).toMatchObject({
      stairs: 'minecraft:spruce_stairs', slab: 'minecraft:spruce_slab', fence: 'minecraft:spruce_fence', door: 'minecraft:spruce_door',
    });
    expect(catalog.blocks['minecraft:stone_bricks']!.variants).toEqual({
      stairs: 'minecraft:stone_brick_stairs', slab: 'minecraft:stone_brick_slab', wall: 'minecraft:stone_brick_wall',
    });
    expect(catalog.blocks['minecraft:cobblestone']!.variants).toEqual({
      stairs: 'minecraft:cobblestone_stairs', slab: 'minecraft:cobblestone_slab', wall: 'minecraft:cobblestone_wall',
    });
    expect(catalog.blocks['minecraft:spruce_stairs']!.base).toBe('minecraft:spruce_planks');
    expect(shapedVariant(catalog, 'spruce_slab', 'fence_gate')).toBe('minecraft:spruce_fence_gate');
  });

  it('records shapes, properties and looks', () => {
    const b = (n: string) => catalog.blocks[`minecraft:${n}`]!;
    expect(b('spruce_log').shape).toBe('pillar');
    expect(b('spruce_planks').shape).toBe('full');
    expect(b('white_stained_glass_pane').shape).toBe('pane');
    expect(b('oak_stairs').properties).toMatchObject({ facing: ['east', 'north', 'south', 'west'], half: ['bottom', 'top'] });
    expect(b('stone').properties).toEqual({});
    expect(b('white_concrete').busy).toBeLessThan(0.05);
    expect(b('cobblestone').busy).toBeGreaterThan(b('stone').busy);
    expect(b('white_concrete').value).toBeGreaterThan(80);
    expect(b('dark_oak_planks').value).toBeLessThan(b('spruce_planks').value);
    expect(b('spruce_log').texture).toBe('minecraft:block/spruce_log'); // bark, not the end grain
    // Tinted in the plains biome: leaves and grass are green, not grey.
    expect(b('oak_leaves').hue).toBeGreaterThan(90);
    expect(b('oak_leaves').hue).toBeLessThan(150);
    expect(b('water').sampled).toBe('texture');
    expect(b('water').hue).toBeGreaterThan(200);
    expect(b('air').sampled).toBe('none');
  });

  it('round-trips through JSON', () => {
    const text = serializeCatalog(catalog, { builtFrom: { test: true } });
    expect(parseCatalog(text)).toEqual(catalog);
    expect(text.split('\n').length).toBeGreaterThan(1288 + 477);
  });
});
