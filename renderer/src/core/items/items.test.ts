import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { memorySource } from '../assets/index.ts';
import { BlockModelResolver } from '../blockstates/BlockModelResolver.ts';
import { Pose } from '../builtin/boxes.ts';
import type { CellQuad } from '../mesh/sources.ts';
import type { RgbaImage } from '../atlas/png.ts';
import { evaluateModel, type Leaf } from './definitions.ts';
import { generatedElements } from './geometry.ts';
import { createItemRenderer, FALLBACK_TEXTURE, type ItemStack } from './index.ts';
import { parseItemStack } from './stack.ts';
import { EFFECT_COLORS, evaluateTint, potionColor } from './tints.ts';
import { applyItemTransform, parseItemTransform } from './transform.ts';

const r = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
const at = (pose: Pose, x: number, y: number, z: number) => {
  const m = pose.m;
  return [m[0]! * x + m[1]! * y + m[2]! * z + m[3]!, m[4]! * x + m[5]! * y + m[6]! * z + m[7]!, m[8]! * x + m[9]! * y + m[10]! * z + m[11]!].map(r);
};
const stack = (id: string, components: ItemStack['components'] = {}, count = 1): ItemStack => ({ id: `minecraft:${id}`, count, components });
const models = (leaves: Leaf[]) => leaves.map((l) => (l.kind === 'model' ? l.model : l.kind === 'special' ? `special ${l.base}` : `missing: ${l.why}`));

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

describe('parseItemStack', () => {
  it('reads the 26.3 layout, adding missing namespaces', () => {
    expect(parseItemStack({ id: 'minecraft:diamond_sword', count: 1, components: { 'minecraft:damage': 3 } })).toEqual({
      id: 'minecraft:diamond_sword',
      count: 1,
      components: { 'minecraft:damage': 3 },
    });
    expect(parseItemStack({ id: 'stick', count: 5, components: { dyed_color: 7, '!minecraft:damage': {} } })).toEqual({
      id: 'minecraft:stick',
      count: 5,
      components: { 'minecraft:dyed_color': 7, '!minecraft:damage': {} },
    });
    expect(parseItemStack({ id: 'minecraft:apple' })).toEqual({ id: 'minecraft:apple', count: 1, components: {} });
  });

  it('reads the pre-1.20.5 layout (Count, tag) into components', () => {
    const parsed = parseItemStack({
      id: 'minecraft:leather_chestplate',
      Count: 2,
      tag: { Damage: 5, display: { color: 0x123456 }, CustomModelData: 3 },
    });
    expect(parsed).toEqual({
      id: 'minecraft:leather_chestplate',
      count: 2,
      components: { 'minecraft:damage': 5, 'minecraft:dyed_color': 0x123456, 'minecraft:custom_model_data': { floats: [3] } },
    });
    expect(parseItemStack({ id: 'minecraft:potion', Count: 1, tag: { Potion: 'swiftness' } })?.components).toEqual({
      'minecraft:potion_contents': { potion: 'minecraft:swiftness' },
    });
    expect(parseItemStack({ id: 'minecraft:player_head', Count: 1, tag: { SkullOwner: 'Steve' } })?.components).toEqual({ 'minecraft:profile': 'Steve' });
  });

  it('rejects air, empty and non-compound entries', () => {
    expect(parseItemStack({ id: 'minecraft:air', count: 1 })).toBeUndefined();
    expect(parseItemStack({ id: 'minecraft:stone', count: 0 })).toBeUndefined();
    expect(parseItemStack({ count: 1 })).toBeUndefined();
    expect(parseItemStack('minecraft:stone')).toBeUndefined();
    expect(parseItemStack(undefined)).toBeUndefined();
  });
});

describe('item model definitions', () => {
  const leaf = (model: string) => ({ type: 'minecraft:model', model });

  it('select: display_context picks the case, else the fallback; no case and no fallback is the missing model', () => {
    const def = { type: 'select', property: 'display_context', cases: [{ when: ['gui', 'fixed'], model: leaf('a') }], fallback: leaf('b') };
    expect(models(evaluateModel(def, stack('x'), 'gui'))).toEqual(['minecraft:a']);
    expect(models(evaluateModel(def, stack('x'), 'fixed'))).toEqual(['minecraft:a']);
    expect(models(evaluateModel(def, stack('x'), 'ground'))).toEqual(['minecraft:b']);
    const noFallback = { type: 'select', property: 'display_context', cases: [] };
    expect(evaluateModel(noFallback, stack('x'), 'gui')[0]?.kind).toBe('missing');
  });

  it('select: block_state, trim_material, charge_type and properties without a value', () => {
    const lit = { type: 'select', property: 'block_state', block_state_property: 'lit', cases: [{ when: 'true', model: leaf('on') }], fallback: leaf('off') };
    expect(models(evaluateModel(lit, stack('x', { 'minecraft:block_state': { lit: 'true' } }), 'gui'))).toEqual(['minecraft:on']);
    expect(models(evaluateModel(lit, stack('x'), 'gui'))).toEqual(['minecraft:off']);
    const trim = { type: 'select', property: 'trim_material', cases: [{ when: 'gold', model: leaf('gold') }], fallback: leaf('plain') };
    expect(models(evaluateModel(trim, stack('x', { 'minecraft:trim': { material: 'minecraft:gold', pattern: 'x' } }), 'gui'))).toEqual(['minecraft:gold']);
    const charge = { type: 'select', property: 'charge_type', cases: [{ when: 'rocket', model: leaf('rocket') }, { when: 'arrow', model: leaf('arrow') }], fallback: leaf('none') };
    expect(models(evaluateModel(charge, stack('crossbow', { 'minecraft:charged_projectiles': [{ id: 'minecraft:firework_rocket', count: 1 }] }), 'gui'))).toEqual(['minecraft:rocket']);
    expect(models(evaluateModel(charge, stack('crossbow', { 'minecraft:charged_projectiles': [{ id: 'minecraft:arrow', count: 1 }] }), 'gui'))).toEqual(['minecraft:arrow']);
    expect(models(evaluateModel(charge, stack('crossbow'), 'gui'))).toEqual(['minecraft:none']);
    const time = { type: 'select', property: 'local_time', pattern: 'MM-dd', cases: [{ when: '12-24', model: leaf('xmas') }], fallback: leaf('chest') };
    expect(models(evaluateModel(time, stack('chest'), 'gui'))).toEqual(['minecraft:chest']);
  });

  it('condition: has_component, broken, and holder-only properties are false', () => {
    const def = { type: 'condition', property: 'has_component', component: 'minecraft:dyed_color', on_true: leaf('dyed'), on_false: leaf('plain') };
    expect(models(evaluateModel(def, stack('x', { 'minecraft:dyed_color': 1 }), 'gui'))).toEqual(['minecraft:dyed']);
    expect(models(evaluateModel(def, stack('x'), 'gui'))).toEqual(['minecraft:plain']);
    const broken = { type: 'condition', property: 'broken', on_true: leaf('broken'), on_false: leaf('whole') };
    expect(models(evaluateModel(broken, stack('elytra', { 'minecraft:damage': 431 }), 'gui'))).toEqual(['minecraft:broken']);
    expect(models(evaluateModel(broken, stack('elytra', { 'minecraft:damage': 10 }), 'gui'))).toEqual(['minecraft:whole']);
    const using = { type: 'condition', property: 'using_item', on_true: leaf('pulling'), on_false: leaf('idle') };
    expect(models(evaluateModel(using, stack('bow'), 'gui'))).toEqual(['minecraft:idle']);
  });

  it('range_dispatch: the highest threshold at or below the value (count normalised, damage, scale)', () => {
    const def = {
      type: 'range_dispatch',
      property: 'count',
      entries: [{ threshold: 0.5, model: leaf('half') }, { threshold: 0.25, model: leaf('quarter') }],
      fallback: leaf('few'),
    };
    expect(models(evaluateModel(def, stack('x', {}, 1), 'gui'))).toEqual(['minecraft:few']);
    expect(models(evaluateModel(def, stack('x', {}, 20), 'gui'))).toEqual(['minecraft:quarter']);
    expect(models(evaluateModel(def, stack('x', {}, 64), 'gui'))).toEqual(['minecraft:half']);
    const damage = { type: 'range_dispatch', property: 'damage', normalize: false, scale: 2, entries: [{ threshold: 10, model: leaf('worn') }], fallback: leaf('new') };
    expect(models(evaluateModel(damage, stack('x', { 'minecraft:max_damage': 100, 'minecraft:damage': 5 }), 'gui'))).toEqual(['minecraft:worn']);
    expect(models(evaluateModel(damage, stack('x', { 'minecraft:max_damage': 100, 'minecraft:damage': 4 }), 'gui'))).toEqual(['minecraft:new']);
    const compass = { type: 'range_dispatch', property: 'compass', target: 'spawn', entries: [{ threshold: 0, model: leaf('c0') }, { threshold: 0.5, model: leaf('c16') }] };
    expect(models(evaluateModel(compass, stack('compass'), 'gui'))).toEqual(['minecraft:c0']);
  });

  it('composite keeps order, empty draws nothing, specials and transformations pass through', () => {
    const def = {
      type: 'composite',
      transformation: { translation: [1, 0, 0], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      models: [leaf('a'), { type: 'empty' }, { type: 'special', base: 'minecraft:item/chest', model: { type: 'chest', texture: 'normal' }, transformation: { translation: [0, 2, 0], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1], scale: [2, 2, 2] } }],
    };
    const leaves = evaluateModel(def, stack('x'), 'gui');
    expect(models(leaves)).toEqual(['minecraft:a', 'special minecraft:item/chest']);
    const special = leaves[1]!;
    expect(special.kind === 'special' && at(special.transform!, 1, 1, 1)).toEqual([3, 4, 2]);
    expect(models(evaluateModel({ type: 'minecraft:bogus' }, stack('x'), 'gui'))[0]).toMatch(/unknown item model type/);
  });
});

describe('generated item geometry', () => {
  it('adds one side face per opaque pixel edge that meets transparency or the border', () => {
    // 2×2: top row opaque, bottom-left opaque, bottom-right clear.
    const pixels = new Uint8Array(16);
    for (const i of [0, 1, 2]) pixels[i * 4 + 3] = 255;
    const image: RgbaImage = { width: 2, height: 2, pixels };
    const elements = generatedElements('minecraft:item/t', image, 0);
    expect(elements).toHaveLength(1 + 8);
    const faces = elements.slice(1).map((e) => Object.keys(e.faces)[0]).sort();
    expect(faces).toEqual(['down', 'down', 'east', 'east', 'up', 'up', 'west', 'west']);
    // The top-left pixel's top edge: y = 16, x 0–8, full depth 7.5–8.5, uv inset 0.1 px.
    const top = elements.slice(1).find((e) => 'up' in e.faces && e.from[0] === 0)!;
    expect([top.from, top.to]).toEqual([[0, 16, 7.5], [8, 16, 8.5]]);
    const uv = Object.values(top.faces)[0]!.uv!;
    expect([...uv].map(r)).toEqual([0.8, 0.8, 7.2, 7.2]);
    // The bottom-right pixel's neighbour edge: the top-right pixel's down face at y = 8.
    expect(elements.slice(1).some((e) => 'down' in e.faces && e.from[0] === 8 && e.from[1] === 8)).toBe(true);
    // The two big faces, tinted with the layer index.
    expect(elements[0]!.faces.south?.tintIndex).toBe(0);
    expect(elements[0]!.faces.north?.uv).toEqual([16, 0, 0, 16]);
  });
});

describe('display transforms', () => {
  it('fixed (item/generated): turned 180° about Y around the centre', () => {
    const fixed = parseItemTransform({ rotation: [0, 180, 0], translation: [0, 0, 0], scale: [1, 1, 1] });
    const pose = applyItemTransform(Pose.IDENTITY, fixed, false);
    expect(at(pose, 0, 0, 0)).toEqual([0.5, -0.5, 0.5]);
    expect(at(pose, 1, 1, 1)).toEqual([-0.5, 0.5, -0.5]);
  });

  it('ground (item/generated): half size, lifted 2 px, centred', () => {
    const ground = parseItemTransform({ rotation: [0, 0, 0], translation: [0, 2, 0], scale: [0.5, 0.5, 0.5] });
    const pose = applyItemTransform(Pose.IDENTITY, ground, false);
    expect(at(pose, 0, 0, 0)).toEqual([-0.25, -0.125, -0.25]);
    expect(at(pose, 1, 1, 1)).toEqual([0.25, 0.375, 0.25]);
  });

  it('no transform only centres; rotations apply X then Y then Z to the model; left hand mirrors; values clamp', () => {
    expect(at(applyItemTransform(Pose.IDENTITY, undefined, false), 1, 1, 1)).toEqual([0.5, 0.5, 0.5]);
    const turned = applyItemTransform(Pose.IDENTITY, parseItemTransform({ rotation: [90, 90, 0] }), false);
    // (1,0,0) from the centre: Ry(90) → (0,0,−1), then Rx(90) → (0,1,0).
    expect(at(turned, 1.5, 0.5, 0.5)).toEqual([0, 1, 0]);
    const t = parseItemTransform({ rotation: [0, 90, 30], translation: [1, 2, 3] });
    const right = applyItemTransform(Pose.IDENTITY, t, false);
    const left = applyItemTransform(Pose.IDENTITY, t, true);
    expect(at(right, 0.5, 0.5, 0.5)).toEqual([0.0625, 0.125, 0.1875]);
    expect(at(left, 0.5, 0.5, 0.5)).toEqual([-0.0625, 0.125, 0.1875]);
    // Mirroring in X: left = M·right·M on any point.
    const p = at(right, 1.2, 0.3, 0.7);
    expect(at(left, 1 - 1.2, 0.3, 0.7)).toEqual([-p[0]! + 0, p[1], p[2]]);
    const clamped = parseItemTransform({ translation: [200, -200, 0], scale: [9, 1, -9] })!;
    expect([clamped.translation, clamped.scale]).toEqual([[5, -5, 0], [4, 1, -4]]);
  });
});

describe('tint sources', () => {
  const ctx = { grassColorMap: undefined };
  it('constant, dye, firework, team, custom_model_data, grass', () => {
    expect(evaluateTint({ type: 'minecraft:constant', value: -12012264 }, stack('x'), ctx)).toBe(0x48b518);
    const dye = { type: 'minecraft:dye', default: -6265536 };
    expect(evaluateTint(dye, stack('leather_helmet', { 'minecraft:dyed_color': 0xff0000 }), ctx)).toBe(0xff0000);
    expect(evaluateTint(dye, stack('leather_helmet', { 'minecraft:dyed_color': { rgb: 0x00ff00 } }), ctx)).toBe(0x00ff00);
    expect(evaluateTint(dye, stack('leather_helmet'), ctx)).toBe(0xa06540);
    const firework = { type: 'firework', default: -7697782 };
    expect(evaluateTint(firework, stack('firework_star', { 'minecraft:firework_explosion': { colors: Int32Array.of(0xff0000, 0x0000ff) } }), ctx)).toBe(0x7f007f);
    expect(evaluateTint(firework, stack('firework_star', { 'minecraft:firework_explosion': { colors: Int32Array.of(0x123456) } }), ctx)).toBe(0x123456);
    expect(evaluateTint(firework, stack('firework_star'), ctx)).toBe(0x8a8a8a);
    expect(evaluateTint({ type: 'team', default: -13083194 }, stack('x'), ctx)).toBe(0x385dc6);
    const cmd = { type: 'custom_model_data', index: 1, default: 0 };
    expect(evaluateTint(cmd, stack('x', { 'minecraft:custom_model_data': { colors: [1, 0xabcdef] } }), ctx)).toBe(0xabcdef);
    expect(evaluateTint(cmd, stack('x'), ctx)).toBe(0);
    expect(evaluateTint({ type: 'grass', temperature: 0.5, downfall: 1 }, stack('x'), ctx)).toBe(0x91bd59);
  });

  it('potion: custom colour, else the effects weighted by amplifier + 1, else the default', () => {
    const potion = { type: 'potion', default: -13083194 };
    expect(evaluateTint(potion, stack('potion', { 'minecraft:potion_contents': { potion: 'minecraft:swiftness', custom_color: 0x010203 } }), ctx)).toBe(0x010203);
    expect(evaluateTint(potion, stack('potion', { 'minecraft:potion_contents': { potion: 'minecraft:swiftness' } }), ctx)).toBe(EFFECT_COLORS['speed']! & 0xffffff);
    expect(evaluateTint(potion, stack('potion', { 'minecraft:potion_contents': 'minecraft:swiftness' }), ctx)).toBe(EFFECT_COLORS['speed']! & 0xffffff);
    expect(evaluateTint(potion, stack('potion', { 'minecraft:potion_contents': { potion: 'minecraft:water' } }), ctx)).toBe(0x385dc6);
    expect(evaluateTint(potion, stack('potion'), ctx)).toBe(0x385dc6);
    const a = EFFECT_COLORS['speed']!;
    const b = EFFECT_COLORS['slowness']!;
    const ch = (c: number, s: number) => (c >> s) & 255;
    const mix = (s: number) => Math.trunc((2 * ch(a, s) + ch(b, s)) / 3);
    const mixed = potionColor({ custom_effects: [{ id: 'minecraft:speed', amplifier: 1 }, { id: 'minecraft:slowness', amplifier: 0 }] }, -1);
    expect(mixed).toBe((mix(16) << 16) | (mix(8) << 8) | mix(0));
  });
});

/** A minimal RGBA PNG encoder for test inputs. */
function encodePng(image: RgbaImage): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Uint8Array) => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 255]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, image.width);
  new DataView(header.buffer).setUint32(4, image.height);
  header.set([8, 6, 0, 0, 0], 8);
  const raw = new Uint8Array(image.height * (1 + image.width * 4));
  for (let y = 0; y < image.height; y++) raw.set(image.pixels.subarray(y * image.width * 4, (y + 1) * image.width * 4), y * (1 + image.width * 4) + 1);
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

describe('item renderer on a small asset stack', () => {
  const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const sprite = new Uint8Array(16);
  for (const i of [0, 1, 2]) sprite.set([200, 200, 200, 255], i * 4);
  const assets = memorySource(
    {
      'assets/minecraft/items/stick.json': json({ model: { type: 'model', model: 'minecraft:item/stick' } }),
      'assets/minecraft/items/leather_helmet.json': json({ model: { type: 'model', model: 'minecraft:item/stick', tints: [{ type: 'dye', default: -6265536 }] } }),
      'assets/minecraft/items/stone.json': json({ model: { type: 'model', model: 'minecraft:block/stone' } }),
      'assets/minecraft/models/item/generated.json': json({
        parent: 'builtin/generated',
        display: { ground: { translation: [0, 2, 0], scale: [0.5, 0.5, 0.5] }, fixed: { rotation: [0, 180, 0] } },
      }),
      'assets/minecraft/models/item/stick.json': json({ parent: 'minecraft:item/generated', textures: { layer0: 'minecraft:item/stick' } }),
      'assets/minecraft/models/block/stone.json': json({
        textures: { all: 'minecraft:block/stone' },
        elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(['up', 'down', 'north', 'south', 'east', 'west'].map((f) => [f, { texture: '#all' }])) }],
        display: { fixed: { scale: [0.5, 0.5, 0.5] } },
      }),
      'assets/minecraft/textures/item/stick.png': encodePng({ width: 2, height: 2, pixels: sprite }),
      'assets/minecraft/textures/block/stone.png': encodePng({ width: 1, height: 1, pixels: Uint8Array.of(128, 128, 128, 255) }),
    },
    'test',
  );
  const renderer = createItemRenderer({ assets, resolver: new BlockModelResolver(assets), tint: () => -1 });

  it('bakes a generated item with its display transform and side faces', () => {
    const quads = renderer.bake(stack('stick'), 'ground', Pose.IDENTITY);
    expect(quads).toHaveLength(2 + 8);
    expect(bounds(quads)).toEqual([[-0.25, -0.125, -0.0156], [0.25, 0.375, 0.0156]]);
    expect(renderer.bounds(stack('stick'), 'ground')).toEqual({ min: [-0.25, -0.125, -0.015625], max: [0.25, 0.375, 0.015625] });
    expect(new Set(quads.map((q) => q.texture))).toEqual(new Set(['minecraft:item/stick']));
    expect(quads.every((q) => q.color === -1)).toBe(true);
    expect(renderer.inspect(stack('stick'), 'ground').fallbacks).toEqual([]);
    // The caller's pose comes after the display transform.
    expect(bounds(renderer.bake(stack('stick'), 'ground', Pose.IDENTITY.translate(1, 2, 3)))).toEqual([[0.75, 1.875, 2.9844], [1.25, 2.375, 3.0156]]);
  });

  it('tints by layer and bakes block-parented items', () => {
    const tinted = renderer.bake(stack('leather_helmet', { 'minecraft:dyed_color': 0x112233 }), 'fixed', Pose.IDENTITY);
    expect(new Set(tinted.map((q) => q.color))).toEqual(new Set([0x112233]));
    const stone = renderer.bake(stack('stone'), 'fixed', Pose.IDENTITY);
    expect(stone).toHaveLength(6);
    expect(bounds(stone)).toEqual([[-0.25, -0.25, -0.25], [0.25, 0.25, 0.25]]);
    // No display entry for gui: only centred.
    expect(bounds(renderer.bake(stack('stone'), 'gui', Pose.IDENTITY))).toEqual([[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]]);
  });

  it('draws the grey "?" sprite, never nothing, for an item it can’t draw', async () => {
    const unknown = stack('no_such_item');
    const quads = renderer.bake(unknown, 'fixed', Pose.IDENTITY);
    expect(quads.length).toBeGreaterThan(0);
    expect(new Set(quads.map((q) => q.texture))).toEqual(new Set([FALLBACK_TEXTURE]));
    expect(renderer.inspect(unknown, 'fixed').fallbacks[0]).toMatch(/no item definition/);
    const prepared = await renderer.prepare([unknown, stack('stick')]);
    expect([...prepared.textures].sort()).toEqual(['minecraft:item/stick', FALLBACK_TEXTURE]);
    expect([...prepared.images.keys()]).toEqual([FALLBACK_TEXTURE]);
  });

  it('shades by the final normal and caches per stack appearance', () => {
    const a = renderer.bake(stack('stone'), 'fixed', Pose.IDENTITY);
    const b = renderer.bake(stack('stone'), 'fixed', Pose.IDENTITY.rotateX(Math.PI / 2));
    const shadeOfUp = (qs: CellQuad[]) => qs.map((q) => q.shade).sort((x, y) => x - y);
    // A cube keeps its set of shades when turned 90°, but individual faces change.
    expect(shadeOfUp(a)).toEqual(shadeOfUp(b));
    expect(a.map((q) => q.shade)).not.toEqual(b.map((q) => q.shade));
  });
});
