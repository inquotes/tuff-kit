// The entity pass against the real 26.3 client jar and the mossfarm sample (skipped when either
// isn't there): painting variants from the registry, minecarts as Litematica saved them, and every
// family drawing without problems.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openZip } from '../assets/zip.ts';
import { BlockModelResolver } from '../blockstates/BlockModelResolver.ts';
import { defaultSources } from '../mesh/sources.ts';
import { nbt, type Tagged } from '../nbt/test-writer.ts';
import { buildVolume, parseLitematic } from '../schematic/index.ts';
import { litematic } from '../schematic/test-litematic.ts';
import { createTintResolver } from '../tint/index.ts';
import { itemFrameCenter, paintingCenter } from './hanging.ts';
import { createEntityPass } from './index.ts';
import { cartPlacement } from './minecart.ts';
import { readPaintingVariant } from './painting.ts';

const JAR = join(homedir(), 'MultiMC/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar');
const MOSSFARM = join(import.meta.dirname, '../../../samples/mossfarm/mossfarm.litematic');

describe.skipIf(!existsSync(JAR))('entities with the 26.3 jar', () => {
  const assets = existsSync(JAR) ? openZip(new Uint8Array(readFileSync(JAR)), 'jar') : undefined!;
  const context = () => {
    const resolver = new BlockModelResolver(assets);
    const base = { resolver, assets, tint: createTintResolver(assets) };
    return { ...base, sources: defaultSources(base) };
  };

  it('reads every painting variant in the registry, with its texture present', () => {
    const ids = assets
      .list('data/minecraft/painting_variant/')
      .map((p) => /painting_variant\/(.+)\.json$/.exec(p)?.[1])
      .filter((id): id is string => id !== undefined);
    expect(ids.length).toBeGreaterThanOrEqual(50);
    for (const id of ids) {
      const v = readPaintingVariant(assets, `minecraft:${id}`);
      expect(v, id).toBeDefined();
      expect(v!.width).toBeGreaterThanOrEqual(1);
      expect(v!.height).toBeLessThanOrEqual(4);
      expect(assets.has(`assets/minecraft/textures/${v!.texture.slice('minecraft:'.length)}.png`), id).toBe(true);
    }
    expect(readPaintingVariant(assets, 'minecraft:skeleton')).toEqual({ texture: 'minecraft:painting/skeleton', width: 4, height: 3 });
    expect(readPaintingVariant(assets, 'minecraft:no_such_painting')).toBeUndefined();
  });

  it.skipIf(!existsSync(MOSSFARM))('places the mossfarm hopper minecarts on their powered rail', async () => {
    const volume = buildVolume(parseLitematic(new Uint8Array(readFileSync(MOSSFARM))));
    const carts = volume.entities.filter((e) => e.id === 'minecraft:hopper_minecart');
    expect(carts.length).toBe(2);
    const [sx, , sz] = volume.size;
    const stateAt = (x: number, y: number, z: number) => volume.states[volume.cells[x + z * sx + y * sx * sz]!]!;
    for (const cart of carts) {
      // Litematica's Pos is relative to the Region's corner; the reader moved it into the volume.
      expect(cart.pos[1]).toBeCloseTo(9.0625);
      expect(cart.pos[2]).toBeCloseTo(28.5);
      const rail = stateAt(Math.floor(cart.pos[0]), 9, 28);
      expect(rail.name).toBe('minecraft:powered_rail');
      expect(stateAt(24, 8, 28).name).toBe('minecraft:hopper');
      const p = cartPlacement(stateAt, cart.pos, 0, 0);
      expect(p.onRail).toBe(true);
      expect(p.origin[1]).toBeCloseTo(9.0625);
    }
    // The first sits squarely on the east–west rail; the second is past the rail's end, turned by the curve beyond.
    const first = cartPlacement(stateAt, carts[0]!.pos, 0, 0);
    expect(Math.abs(Math.cos((first.yaw * Math.PI) / 180))).toBeCloseTo(1, 2);
    const pass = createEntityPass(context());
    const plan = await pass.plan(volume);
    expect(plan.report.byType).toEqual([{ name: 'minecraft:hopper_minecart', count: 2 }]);
    expect(plan.report.placeholders).toEqual([]);
    expect(plan.meshes.length).toBe(2);
    expect(plan.textures.has('minecraft:entity/minecart/minecart')).toBe(true);
    expect(plan.textures.has('minecraft:block/hopper_outside')).toBe(true);
  });

  it('draws every family without problems, and placeholders only for mobs', async () => {
    const S = (name: string, props: Record<string, string> = {}) =>
      nbt.compound({ Name: nbt.string(name), Properties: nbt.compound(Object.entries(props).map(([k, v]) => [k, nbt.string(v)])) });
    const item = (id: string) => nbt.compound({ id: nbt.string(id), count: nbt.int(1) });
    const frame = itemFrameCenter([1, 1, 1], 'south');
    const painting = paintingCenter([3, 1, 1], 'south', 2, 2);
    const entities: { id: string; pos: readonly [number, number, number]; nbt: Record<string, Tagged> }[] = [
      { id: 'minecraft:minecart', pos: [0.5, 0, 0.5] as const, nbt: {} },
      { id: 'minecraft:chest_minecart', pos: [0.5, 0, 2.5] as const, nbt: { DisplayState: S('minecraft:diamond_block'), DisplayOffset: nbt.int(4) } },
      { id: 'minecraft:item_frame', pos: frame, nbt: { Facing: nbt.byte(3), block_pos: nbt.intArray([1, 1, 1]), Item: item('minecraft:diamond_sword'), ItemRotation: nbt.byte(3) } },
      { id: 'minecraft:glow_item_frame', pos: frame, nbt: { Facing: nbt.byte(3), block_pos: nbt.intArray([1, 1, 1]), Item: item('minecraft:filled_map') } },
      { id: 'minecraft:painting', pos: painting, nbt: { facing: nbt.byte(0), block_pos: nbt.intArray([3, 1, 1]), variant: nbt.string('minecraft:bust') } },
      { id: 'minecraft:armor_stand', pos: [5.5, 0, 0.5] as const, nbt: { ShowArms: nbt.byte(1), equipment: nbt.compound({ head: item('minecraft:iron_helmet'), mainhand: item('minecraft:bow') }) } },
      { id: 'minecraft:leash_knot', pos: [6.5, 0.375, 0.5] as const, nbt: {} },
      { id: 'minecraft:block_display', pos: [7, 0, 0] as const, nbt: { block_state: S('minecraft:stone') } },
      { id: 'minecraft:item_display', pos: [7.5, 1, 0.5] as const, nbt: { item: item('minecraft:apple') } },
      { id: 'minecraft:text_display', pos: [7.5, 2, 0.5] as const, nbt: { text: nbt.string('"Hi"') } },
      { id: 'minecraft:item', pos: [8.5, 0, 0.5] as const, nbt: { Item: item('minecraft:stone') } },
      { id: 'minecraft:falling_block', pos: [9.5, 0, 0.5] as const, nbt: { BlockState: S('minecraft:sand') } },
      { id: 'minecraft:end_crystal', pos: [10.5, 0, 0.5] as const, nbt: {} },
      { id: 'minecraft:oak_chest_boat', pos: [11.5, 0, 0.5] as const, nbt: {} },
      { id: 'minecraft:bamboo_raft', pos: [11.5, 0, 2.5] as const, nbt: {} },
      { id: 'minecraft:tnt', pos: [12.5, 0, 0.5] as const, nbt: {} },
      { id: 'minecraft:cushion', pos: [13.5, 0, 0.5] as const, nbt: { color: nbt.string('red') } },
      { id: 'minecraft:zombie', pos: [14.5, 0, 0.5] as const, nbt: {} },
      { id: 'minecraft:marker', pos: [14.5, 0, 2.5] as const, nbt: {} },
    ];
    const size = [16, 4, 4] as const;
    const bytes = litematic([
      {
        name: 'r',
        position: [0, 0, 0],
        size: [...size],
        table: [{ name: 'minecraft:air' }],
        cells: new Array(size[0] * size[1] * size[2]).fill(0),
        entities: entities.map((e) => ({ id: e.id, pos: [e.pos[0], e.pos[1], e.pos[2]], nbt: e.nbt })),
      },
    ]);
    const volume = buildVolume(parseLitematic(bytes));
    const plan = await createEntityPass(context()).plan(volume);
    expect(plan.report.problems).toEqual([]);
    expect(plan.report.total).toBe(entities.length);
    expect(plan.report.placeholders).toEqual([{ name: 'minecraft:zombie', count: 1 }]);
    expect(plan.report.partial.map((p) => p.name)).toEqual(['minecraft:glow_item_frame']);
    // Every visible entity drew something (the marker is invisible).
    const hidden = new Set(plan.meshes.map((m) => m.hiddenBy));
    expect(hidden.size).toBeGreaterThanOrEqual(entities.length - 4);
    for (const m of plan.meshes) for (const q of m.quads) expect(Array.from(q.positions).every(Number.isFinite)).toBe(true);
    // The item renderer drew the held items (sword, bow, apple, stone).
    expect([...plan.textures].some((t) => t.includes('diamond_sword'))).toBe(true);
    expect([...plan.textures].some((t) => t.includes('item/bow'))).toBe(true);
  });
});
