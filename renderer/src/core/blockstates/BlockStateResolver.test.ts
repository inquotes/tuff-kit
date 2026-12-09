import { describe, expect, it } from 'vitest';
import type { BlockState } from '../types.ts';
import { MISSING_MODEL, MISSING_TEXTURE } from '../models/missing.ts';
import { jsonSource } from '../models/testing/sources.ts';
import { BlockModelResolver, pickModels } from './BlockModelResolver.ts';
import { BlockStateResolver, type BlockStateResolution } from './BlockStateResolver.ts';

const bs = (name: string) => `assets/minecraft/blockstates/${name}.json`;
const state = (name: string, properties: Record<string, string> = {}): BlockState => ({ name: `minecraft:${name}`, properties });

function models(resolution: BlockStateResolution): string[][] {
  if (resolution.kind !== 'block') throw new Error(`expected a block, got ${resolution.kind}`);
  return resolution.parts.map((part) => part.map((a) => a.placement.model.replace('minecraft:block/', '')));
}

const files = {
  [bs('stone')]: { variants: { '': [{ model: 'block/stone' }, { model: 'block/stone_mirrored' }, { model: 'block/stone', y: 180 }] } },
  [bs('stairs')]: {
    variants: {
      'facing=east,half=bottom,shape=straight': { model: 'block/stairs' },
      'facing=west,half=top,shape=straight': { model: 'block/stairs', x: 180, y: 180, uvlock: true },
    },
  },
  [bs('log')]: { variants: { 'axis=x': { model: 'block/log_h', x: 90, y: 90 }, 'axis=y': { model: 'block/log' } } },
  [bs('wire')]: {
    multipart: [
      { apply: { model: 'block/post' } },
      { when: { north: 'side|up' }, apply: { model: 'block/n' } },
      {
        when: { OR: [{ east: 'none', north: 'none', south: 'none', west: 'none' }, { east: 'side|up', north: 'none' }] },
        apply: { model: 'block/dot' },
      },
      { when: { AND: [{ facing: 'north' }, { powered: 'false' }] }, apply: { model: 'block/and' } },
      { when: { facing: '!north' }, apply: { model: 'block/not_north' } },
      { when: { OR: [{ AND: [{ a: '1' }, { b: '1' }] }, { c: '1' }] }, apply: [{ model: 'block/w1', weight: 2 }, { model: 'block/w2' }] },
    ],
  },
  [bs('broken')]: { neither: true },
  [bs('bad_json_ok')]: { variants: { 'facing=north': { nomodel: 1 }, 'facing=south': { model: 'block/ok' } } },
};

describe('BlockStateResolver', () => {
  const r = new BlockStateResolver(jsonSource(files));

  it('reads a "" variant with a weighted list, keeping every alternative and weight', () => {
    const res = r.resolve(state('stone'));
    expect(res).toMatchObject({ kind: 'block', multipart: false, problems: [] });
    if (res.kind !== 'block') return;
    expect(res.parts).toHaveLength(1);
    expect(res.parts[0]).toEqual([
      { placement: { model: 'minecraft:block/stone', x: 0, y: 0, z: 0, uvlock: false }, weight: 1 },
      { placement: { model: 'minecraft:block/stone_mirrored', x: 0, y: 0, z: 0, uvlock: false }, weight: 1 },
      { placement: { model: 'minecraft:block/stone', x: 0, y: 180, z: 0, uvlock: false }, weight: 1 },
    ]);
  });

  it('matches variant keys that name a subset of the state properties', () => {
    const res = r.resolve(state('stairs', { facing: 'west', half: 'top', shape: 'straight', waterlogged: 'true' }));
    if (res.kind !== 'block') throw new Error();
    expect(res.parts[0]![0].placement).toEqual({ model: 'minecraft:block/stairs', x: 180, y: 180, z: 0, uvlock: true });
    expect(models(r.resolve(state('log', { axis: 'x' })))).toEqual([['log_h']]);
  });

  it('falls back to the closest variant when none matches, and says so', () => {
    const res = r.resolve(state('stairs', { facing: 'west', half: 'top', shape: 'outer_left' }));
    expect(models(res)).toEqual([['stairs']]);
    if (res.kind !== 'block') return;
    expect(res.parts[0]![0].placement.x).toBe(180);
    expect(res.problems[0]).toMatch(/matches no variant; drawing the closest, "facing=west,half=top,shape=straight"/);
  });

  it('applies every matching multipart case: plain, |, OR, AND, nested and negated', () => {
    const none = { north: 'none', east: 'none', south: 'none', west: 'none', facing: 'south', powered: 'true' };
    expect(models(r.resolve(state('wire', none)))).toEqual([['post'], ['dot'], ['not_north']]);
    expect(models(r.resolve(state('wire', { ...none, north: 'up' })))).toEqual([['post'], ['n'], ['not_north']]);
    expect(models(r.resolve(state('wire', { ...none, east: 'up' })))).toEqual([['post'], ['dot'], ['not_north']]);
    expect(models(r.resolve(state('wire', { ...none, facing: 'north', powered: 'false' })))).toEqual([['post'], ['dot'], ['and']]);
    expect(models(r.resolve(state('wire', { ...none, a: '1', b: '1' })))).toEqual([['post'], ['dot'], ['not_north'], ['w1', 'w2']]);
    expect(models(r.resolve(state('wire', { ...none, a: '1', c: '1' })))).toEqual([['post'], ['dot'], ['not_north'], ['w1', 'w2']]);
    expect(models(r.resolve(state('wire', { ...none, a: '1' })))).toEqual([['post'], ['dot'], ['not_north']]);
    const res = r.resolve(state('wire', { ...none, c: '1' }));
    expect(res.kind === 'block' && res.multipart && res.parts[3]!.map((a) => a.weight)).toEqual([2, 1]);
  });

  it('reports an Unknown block as a distinct result', () => {
    expect(r.resolve({ name: 'minecraft:future_block', properties: {} })).toEqual({ kind: 'unknown', name: 'minecraft:future_block' });
    expect(r.resolve({ name: 'somemod:thing', properties: {} })).toEqual({ kind: 'unknown', name: 'somemod:thing' });
  });

  it('draws an unusable blockstate file as the missing model', () => {
    const res = r.resolve(state('broken'));
    expect(models(res)).toEqual([[MISSING_MODEL.replace('minecraft:block/', '')]]);
    expect(res.kind === 'block' && res.problems[0]).toMatch(/neither "variants" nor "multipart"/);
  });

  it('drops bad entries but keeps the rest', () => {
    const res = r.resolve(state('bad_json_ok', { facing: 'south' }));
    expect(models(res)).toEqual([['ok']]);
    expect(res.kind === 'block' && res.problems.join()).toMatch(/without a "model"/);
  });

  it('caches per distinct state regardless of property order', () => {
    const a = r.resolve(state('stairs', { facing: 'east', half: 'bottom', shape: 'straight' }));
    const b = r.resolve({ name: 'stairs', properties: { shape: 'straight', half: 'bottom', facing: 'east' } });
    expect(a).toBe(b);
  });
});

describe('BlockModelResolver', () => {
  const m = (name: string) => `assets/minecraft/models/block/${name}.json`;
  const plane = (tex: string) => ({ textures: { t: tex }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { up: { texture: '#t' } } }] });
  const source = jsonSource({
    ...files,
    [m('stone')]: plane('block/stone'),
    [m('stone_mirrored')]: plane('block/stone_mirrored'),
    [m('chest')]: { textures: { particle: 'block/oak_planks' } },
    [bs('chest')]: { variants: { '': { model: 'block/chest' } } },
    [bs('ghost')]: { variants: { '': { model: 'block/ghost' } } },
  });
  const r = new BlockModelResolver(source);

  it('resolves every alternative to its model and collects texture IDs', () => {
    const block = r.resolve(state('stone'));
    if (block.kind !== 'block') throw new Error();
    expect(block.parts[0]!.map((a) => a.model.id)).toEqual(['minecraft:block/stone', 'minecraft:block/stone_mirrored', 'minecraft:block/stone']);
    expect(r.textureIds([state('stone'), state('chest'), state('nothing_here')])).toEqual(
      new Set(['minecraft:block/stone', 'minecraft:block/stone_mirrored']),
    );
  });

  it('picks per position, deterministically', () => {
    const block = r.resolve(state('stone'));
    if (block.kind !== 'block') throw new Error();
    const seen = new Set<string>();
    for (let x = 0; x < 16; x++) {
      const [a] = pickModels(block, x, 0, 0);
      expect(pickModels(block, x, 0, 0)[0]).toBe(a);
      seen.add(`${a!.model.id}@${a!.placement.y}`);
    }
    expect(seen.size).toBe(3);
  });

  it('gives block entities an empty model and missing models the missing texture, with problems', () => {
    const chest = r.resolve(state('chest'));
    expect(chest.kind === 'block' && chest.parts[0]![0].model.elements).toEqual([]);
    expect(chest.kind === 'block' && chest.problems).toEqual([]);
    const ghost = r.resolve(state('ghost'));
    expect(ghost.kind === 'block' && ghost.problems).toEqual(['minecraft:block/ghost: model minecraft:block/ghost does not exist']);
    expect(r.textureIds([state('ghost')])).toEqual(new Set([MISSING_TEXTURE]));
  });
});
