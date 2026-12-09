// Real-jar checks against the Target version's client jar. Skipped when the jar isn't installed.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { AssetSource, BlockState, ModelPlacement } from '../types.ts';
import { texturePath } from '../models/ids.ts';
import { jarSource } from '../models/testing/sources.ts';
import { BlockModelResolver, pickModels, type BlockModels } from './BlockModelResolver.ts';
import type { BlockStateDefinition } from './definition.ts';

const JAR = join(homedir(), 'MultiMC/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar');
const PREFIX = 'assets/minecraft/blockstates/';

describe.skipIf(!existsSync(JAR))('client jar 26.3', () => {
  let source: AssetSource;
  let resolver: BlockModelResolver;
  let names: string[];

  beforeAll(() => {
    source = jarSource(readFileSync(JAR));
    resolver = new BlockModelResolver(source);
    names = source
      .list(PREFIX)
      .filter((p) => p.endsWith('.json'))
      .map((p) => `minecraft:${p.slice(PREFIX.length, -'.json'.length)}`)
      .sort();
  });

  function definition(name: string): BlockStateDefinition {
    const def = resolver.states.definition(name);
    if (def === undefined || 'error' in def) throw new Error(`${name}: ${def?.error ?? 'missing'}`);
    return def;
  }

  function placementsOf(def: BlockStateDefinition): ModelPlacement[] {
    const parts = def.kind === 'variants' ? def.variants.map((v) => v.part) : def.cases.map((c) => c.part);
    return parts.flatMap((part) => part.map((a) => a.placement));
  }

  it('parses every blockstate file without problems', () => {
    expect(names.length).toBe(1288);
    const problems = names.flatMap((name) => definition(name).problems.map((p) => `${name}: ${p}`));
    expect(problems).toEqual([]);
  });

  it('resolves every model of every variant and multipart case, with every face texture present', () => {
    const problems: string[] = [];
    let placements = 0;
    for (const name of names) {
      for (const placement of placementsOf(definition(name))) {
        placements++;
        const model = resolver.models.resolve(placement.model);
        for (const p of resolver.models.problems(placement.model)) problems.push(`${name} → ${model.id}: ${p}`);
        for (const element of model.elements) {
          for (const face of Object.values(element.faces)) {
            if (!source.has(texturePath(face.texture))) problems.push(`${name} → ${model.id}: no PNG for ${face.texture}`);
          }
        }
      }
    }
    expect(placements).toBeGreaterThan(10_000);
    expect([...new Set(problems)]).toEqual([]);
  });

  it('finds the blockstates with no geometry: block entities, fluids and invisible blocks', () => {
    const empty = names.filter((name) =>
      placementsOf(definition(name)).every((p) => resolver.models.resolve(p.model).elements.length === 0),
    );
    const families = new Map<string, string[]>();
    const familyOf = (n: string) => {
      const id = n.replace('minecraft:', '');
      const rules: [RegExp, string][] = [
        [/shulker_box$/, 'shulker boxes'],
        [/(wall_)?banner$/, 'banners'],
        [/(skull|head)$/, 'heads and skulls'],
        [/copper_golem_statue$/, 'copper golem statues'],
        [/(^|_)chest$/, 'chests'],
        [/bed$/, 'beds'],
      ];
      return rules.find(([re]) => re.test(id))?.[1] ?? id;
    };
    for (const n of empty) {
      const family = familyOf(n);
      families.set(family, [...(families.get(family) ?? []), n]);
    }
    console.log(
      `${empty.length} blockstates without geometry:\n` +
        [...families].map(([f, list]) => `  ${f}: ${list.length}`).join('\n'),
    );
    expect(empty.length).toBe(96);
    expect([...families.keys()].sort()).toEqual(
      [
        'air', 'banners', 'barrier', 'bubble_column', 'cave_air', 'chests', 'conduit', 'copper golem statues',
        'decorated_pot', 'end_gateway', 'end_portal', 'heads and skulls', 'lava', 'light', 'moving_piston',
        'shulker boxes', 'structure_void', 'void_air', 'water',
      ].sort(),
    );
  });

  describe('spot checks', () => {
    const resolve = (name: string, properties: Record<string, string> = {}): Extract<BlockModels, { kind: 'block' }> => {
      const block = resolver.resolve({ name: `minecraft:${name}`, properties });
      if (block.kind !== 'block') throw new Error(`${name} is unknown`);
      expect(block.problems).toEqual([]);
      return block;
    };
    const summary = (block: Extract<BlockModels, { kind: 'block' }>) =>
      block.parts.map((part) => part.map(({ placement: p }) => `${p.model.replace('minecraft:block/', '')} x${p.x} y${p.y}${p.uvlock ? ' uvlock' : ''}`));

    it('oak stairs in several orientations', () => {
      const stairs = (facing: string, half: string, shape: string) =>
        summary(resolve('oak_stairs', { facing, half, shape, waterlogged: 'false' }));
      expect(stairs('east', 'bottom', 'straight')).toEqual([['oak_stairs x0 y0']]);
      expect(stairs('north', 'bottom', 'straight')).toEqual([['oak_stairs x0 y270 uvlock']]);
      expect(stairs('west', 'top', 'straight')).toEqual([['oak_stairs x180 y180 uvlock']]);
      expect(stairs('south', 'top', 'outer_left')).toEqual([['oak_stairs_outer x180 y90 uvlock']]);
      const model = resolve('oak_stairs', { facing: 'east', half: 'bottom', shape: 'straight', waterlogged: 'false' }).parts[0]![0].model;
      expect(model.elements).toHaveLength(2);
      expect(model.elements[1]).toMatchObject({ from: [8, 8, 0], to: [16, 16, 16] });
      expect(model.elements[1]!.faces.up).toMatchObject({ texture: 'minecraft:block/oak_planks', uv: [8, 0, 16, 16], cullface: 'up' });
    });

    it('oak fence and cobblestone wall (multipart)', () => {
      const fence = resolve('oak_fence', { north: 'true', east: 'false', south: 'true', west: 'false', waterlogged: 'false' });
      expect(summary(fence)).toEqual([['oak_fence_post x0 y0'], ['oak_fence_side x0 y0 uvlock'], ['oak_fence_side x0 y180 uvlock']]);
      const wall = resolve('cobblestone_wall', { up: 'true', north: 'tall', east: 'low', south: 'none', west: 'none', waterlogged: 'false' });
      expect(summary(wall)).toEqual([['cobblestone_wall_post x0 y0'], ['cobblestone_wall_side x0 y90 uvlock'], ['cobblestone_wall_side_tall x0 y0 uvlock']]);
    });

    it('redstone wire (multipart with OR, tinted, force_translucent)', () => {
      const dot = resolve('redstone_wire', { north: 'none', east: 'none', south: 'none', west: 'none', power: '0' });
      expect(summary(dot)).toEqual([['redstone_dust_dot x0 y0']]);
      const line = resolve('redstone_wire', { north: 'side', east: 'none', south: 'side', west: 'none', power: '15' });
      expect(summary(line)).toEqual([['redstone_dust_side0 x0 y0'], ['redstone_dust_side_alt0 x0 y0']]);
      const corner = resolve('redstone_wire', { north: 'side', east: 'up', south: 'none', west: 'none', power: '15' });
      expect(summary(corner)).toEqual([['redstone_dust_dot x0 y0'], ['redstone_dust_side0 x0 y0'], ['redstone_dust_side_alt1 x0 y270'], ['redstone_dust_up x0 y90']]);
      const face = dot.parts[0]![0].model.elements[0]!.faces.up!;
      expect(face).toMatchObject({ texture: 'minecraft:block/redstone_dust_dot', tintIndex: 0, forceTranslucent: true });
    });

    it('oak door', () => {
      const door = resolve('oak_door', { facing: 'east', half: 'lower', hinge: 'left', open: 'true', powered: 'false' });
      expect(summary(door)).toEqual([['oak_door_bottom_left_open x0 y90']]);
      const tex = new Set(door.parts[0]![0].model.elements.flatMap((e) => Object.values(e.faces).map((f) => f.texture)));
      expect(tex).toEqual(new Set(['minecraft:block/oak_door_bottom']));
    });

    it('oak sign: rot_0..3 models plus y rotation', () => {
      expect(summary(resolve('oak_sign', { rotation: '0', waterlogged: 'false' }))).toEqual([['oak_sign_rot_0 x0 y0']]);
      expect(summary(resolve('oak_sign', { rotation: '5', waterlogged: 'false' }))).toEqual([['oak_sign_rot_1 x0 y90']]);
      expect(summary(resolve('oak_sign', { rotation: '11', waterlogged: 'false' }))).toEqual([['oak_sign_rot_3 x0 y180']]);
      const model = resolve('oak_sign', { rotation: '1', waterlogged: 'false' }).parts[0]![0].model;
      expect(model.elements.length).toBeGreaterThan(0);
      expect(model.elements.every((e) => e.rotation?.axis !== undefined && e.rotation.angle === -22.5)).toBe(true);
      expect(model.textures['all']).toBe('minecraft:block/oak_sign');
    });

    it('red bed', () => {
      const head = resolve('red_bed', { facing: 'north', part: 'head', occupied: 'false' });
      expect(summary(head)).toEqual([['red_bed_head x0 y0']]);
      expect(head.parts[0]![0].model.elements.length).toBeGreaterThan(0);
    });

    it('grass block: four weighted y rotations and a tinted overlay', () => {
      const grass = resolve('grass_block', { snowy: 'false' });
      expect(summary(grass)).toEqual([['grass_block x0 y0', 'grass_block x0 y90', 'grass_block x0 y180', 'grass_block x0 y270']]);
      expect(grass.parts[0]!.map((a) => a.weight)).toEqual([1, 1, 1, 1]);
      const model = grass.parts[0]![0].model;
      expect(model.elements[0]!.faces.up).toMatchObject({ texture: 'minecraft:block/grass_block_top', tintIndex: 0 });
      expect(model.elements[1]!.faces.north).toMatchObject({ texture: 'minecraft:block/grass_block_side_overlay', tintIndex: 0 });
      expect(model.elements[0]!.faces.north).toMatchObject({ texture: 'minecraft:block/grass_block_side', tintIndex: -1 });
      expect(new Set([0, 1, 2, 3, 4, 5, 6, 7].map((x) => pickModels(grass, x, 64, 0)[0]!.placement.y)).size).toBeGreaterThan(1);
    });

    it('poppy: a cross plant with no AO and shade_direction_override', () => {
      const poppy = resolve('poppy');
      const model = poppy.parts[0]![0].model;
      expect(model.ambientOcclusion).toBe(false);
      expect(model.elements).toHaveLength(2);
      expect(model.elements[0]).toMatchObject({
        from: [0.8, 0, 8],
        to: [15.2, 16, 8],
        rotation: { origin: [8, 8, 8], axis: 'y', angle: 45, rescale: true },
        shadeDirectionOverride: 'up',
      });
      expect(model.elements[0]!.faces.north).toMatchObject({ texture: 'minecraft:block/poppy', uv: [0, 0, 16, 16], cullface: undefined });
    });

    it('resolves a few hundred distinct states effectively instantly', () => {
      const states: BlockState[] = names.slice(0, 400).map((name) => ({ name, properties: {} }));
      const fresh = new BlockModelResolver(source);
      const t0 = performance.now();
      fresh.textureIds(states);
      const elapsed = performance.now() - t0;
      expect(elapsed).toBeLessThan(500);
    });
  });
});
