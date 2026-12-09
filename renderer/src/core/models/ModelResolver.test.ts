import { describe, expect, it } from 'vitest';
import { defaultFaceUv } from './defaultUv.ts';
import { MISSING_TEXTURE } from './missing.ts';
import { ModelResolver } from './ModelResolver.ts';
import { jsonSource } from './testing/sources.ts';

const m = (name: string) => `assets/minecraft/models/block/${name}.json`;

const cubeElement = {
  from: [0, 0, 0],
  to: [16, 16, 16],
  faces: {
    down: { texture: '#down', cullface: 'down' },
    up: { texture: '#up', cullface: 'up' },
    north: { texture: '#north', cullface: 'north' },
    south: { texture: '#south', cullface: 'south' },
    west: { texture: '#west', cullface: 'west' },
    east: { texture: '#east', cullface: 'east' },
  },
};

function resolver(files: Record<string, unknown>) {
  return new ModelResolver(jsonSource(files));
}

describe('ModelResolver', () => {
  const base = {
    [m('block')]: { textures: { particle: '#all' } },
    [m('cube')]: { parent: 'block/block', elements: [cubeElement] },
    [m('cube_all')]: {
      parent: 'minecraft:block/cube',
      textures: { down: '#all', up: '#all', north: '#all', south: '#all', west: '#all', east: '#all' },
    },
    [m('stone')]: { parent: 'block/cube_all', textures: { all: 'block/stone' } },
  };

  it('follows the parent chain, merging textures and resolving #variable chains', () => {
    const model = resolver(base).resolve('minecraft:block/stone');
    expect(model.id).toBe('minecraft:block/stone');
    expect(model.elements).toHaveLength(1);
    expect(model.textures['particle']).toBe('minecraft:block/stone');
    expect(model.textures['north']).toBe('minecraft:block/stone');
    const north = model.elements[0]!.faces.north!;
    expect(north).toEqual({ texture: 'minecraft:block/stone', uv: [0, 0, 16, 16], rotation: 0, cullface: 'north', tintIndex: -1 });
  });

  it('accepts IDs without a namespace and caches results', () => {
    const r = resolver(base);
    expect(r.resolve('block/stone')).toBe(r.resolve('minecraft:block/stone'));
  });

  it('lets a child override a parent texture that the parent references', () => {
    const r = resolver({
      ...base,
      [m('parent')]: { parent: 'block/cube', textures: { side: 'block/a', down: '#side', up: '#side', north: '#side', south: '#side', west: '#side', east: '#side' } },
      [m('child')]: { parent: 'block/parent', textures: { side: 'block/b' } },
    });
    expect(r.resolve('block/child').elements[0]!.faces.up!.texture).toBe('minecraft:block/b');
    expect(r.resolve('block/parent').elements[0]!.faces.up!.texture).toBe('minecraft:block/a');
  });

  it('takes elements from the nearest model that defines them', () => {
    const r = resolver({
      ...base,
      [m('slab')]: { parent: 'block/cube_all', textures: { all: 'block/x' }, elements: [{ from: [0, 0, 0], to: [16, 8, 16], faces: { up: { texture: '#all' } } }] },
      [m('slab_child')]: { parent: 'block/slab', textures: { all: 'block/y' } },
    });
    const model = r.resolve('block/slab_child');
    expect(model.elements).toHaveLength(1);
    expect(model.elements[0]!.to).toEqual([16, 8, 16]);
    expect(model.elements[0]!.faces.up!.texture).toBe('minecraft:block/y');
  });

  it('inherits ambientocclusion, defaulting to true, and lets children override it', () => {
    const r = resolver({
      ...base,
      [m('no_ao')]: { parent: 'block/cube_all', ambientocclusion: false },
      [m('no_ao_child')]: { parent: 'block/no_ao', textures: { all: 'block/z' } },
      [m('ao_again')]: { parent: 'block/no_ao', ambientocclusion: true },
    });
    expect(r.resolve('block/stone').ambientOcclusion).toBe(true);
    expect(r.resolve('block/no_ao_child').ambientOcclusion).toBe(false);
    expect(r.resolve('block/ao_again').ambientOcclusion).toBe(true);
  });

  it('resolves a model without elements anywhere in its chain to no elements (block entities, fluids)', () => {
    const r = resolver({ [m('chest')]: { textures: { particle: 'block/oak_planks' } } });
    const model = r.resolve('block/chest');
    expect(model.elements).toEqual([]);
    expect(model.textures).toEqual({ particle: 'minecraft:block/oak_planks' });
    expect(r.problems('block/chest')).toEqual([]);
  });

  it('turns a missing model into a missing-texture cube and reports it', () => {
    const r = resolver({});
    const model = r.resolve('block/nope');
    expect(model.elements).toHaveLength(1);
    expect(Object.values(model.elements[0]!.faces).map((f) => f.texture)).toEqual(Array(6).fill(MISSING_TEXTURE));
    expect(r.problems('block/nope')).toEqual(['model minecraft:block/nope does not exist']);
  });

  it('substitutes the missing cube when a parent is missing and nothing nearer has elements', () => {
    const r = resolver({ [m('orphan')]: { parent: 'block/gone', textures: { all: 'block/a' } } });
    expect(r.resolve('block/orphan').elements[0]!.faces.up!.texture).toBe(MISSING_TEXTURE);
    expect(r.problems('block/orphan')).toContain('model minecraft:block/gone does not exist');
  });

  it('reports parent loops instead of hanging', () => {
    const r = resolver({ [m('a')]: { parent: 'block/b' }, [m('b')]: { parent: 'block/a' } });
    r.resolve('block/a');
    expect(r.problems('block/a')[0]).toMatch(/loops/);
  });

  it('draws unresolved and cyclic texture variables as the missing texture and reports them', () => {
    const r = resolver({
      [m('broken')]: {
        textures: { a: '#b', b: '#a', c: '#nothing' },
        elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { up: { texture: '#a' }, down: { texture: '#c' }, north: { texture: '#zzz' } } }],
      },
    });
    const faces = r.resolve('block/broken').elements[0]!.faces;
    expect(faces.up!.texture).toBe(MISSING_TEXTURE);
    expect(faces.down!.texture).toBe(MISSING_TEXTURE);
    expect(faces.north!.texture).toBe(MISSING_TEXTURE);
    const problems = r.problems('block/broken').join('\n');
    expect(problems).toMatch(/#a → #b → #a is a reference cycle/);
    expect(problems).toMatch(/#c → #nothing, which is not defined/);
    expect(problems).toMatch(/#zzz is not defined/);
  });

  it('reads a face texture without "#" as a variable name, as the game does', () => {
    const r = resolver({
      [m('heavy')]: { textures: { all: 'block/heavy_core' }, elements: [{ from: [4, 0, 4], to: [12, 8, 12], faces: { up: { texture: 'all' } } }] },
    });
    expect(r.resolve('block/heavy').elements[0]!.faces.up!.texture).toBe('minecraft:block/heavy_core');
  });

  it('reads 26.x sprite objects with force_translucent', () => {
    const r = resolver({
      [m('dust')]: {
        textures: { line: { sprite: 'block/redstone_dust_line0', force_translucent: true }, particle: 'block/redstone_dust_dot' },
        elements: [{ from: [0, 0.25, 0], to: [16, 0.25, 16], faces: { up: { texture: '#line', tintindex: 0 } } }],
      },
    });
    const model = r.resolve('block/dust');
    expect(model.textures['line']).toBe('minecraft:block/redstone_dust_line0');
    expect(model.elements[0]!.faces.up).toMatchObject({ texture: 'minecraft:block/redstone_dust_line0', tintIndex: 0, forceTranslucent: true });
  });

  it('normalises element and face defaults and keeps the 26.x element keys', () => {
    const r = resolver({
      [m('fancy')]: {
        textures: { t: 'block/t' },
        elements: [
          {
            from: [0.8, 0, 8],
            to: [15.2, 16, 8],
            rotation: { origin: [8, 8, 8], axis: 'y', angle: 45, rescale: true },
            shade_direction_override: 'up',
            light_emission: 15,
            faces: { north: { uv: [0, 0, 16, 16], texture: '#t', rotation: -90 } },
          },
          {
            from: [3, 11, 11.5],
            to: [6, 15, 11.5],
            rotation: { x: 180, y: -67.5, z: -180, origin: [8, 0, 8] },
            faces: { south: { texture: '#t' } },
          },
        ],
      },
    });
    const [a, b] = r.resolve('block/fancy').elements;
    expect(a).toMatchObject({
      rotation: { origin: [8, 8, 8], axis: 'y', angle: 45, rescale: true },
      shade: true,
      shadeDirectionOverride: 'up',
      lightEmission: 15,
    });
    expect(a!.faces.north!.rotation).toBe(270);
    expect(b).toMatchObject({ rotation: { origin: [8, 0, 8], x: 180, y: -67.5, z: -180, rescale: false }, lightEmission: 0 });
    expect(b!.shadeDirectionOverride).toBeUndefined();
    expect(b!.faces.south).toEqual({ texture: 'minecraft:block/t', uv: [3, 1, 6, 5], rotation: 0, cullface: undefined, tintIndex: -1 });
    expect(r.problems('block/fancy')).toEqual([]);
  });
});

describe('defaultFaceUv', () => {
  // An off-centre box makes every axis distinguishable: x 1–4, y 2–7, z 3–11.
  const from = [1, 2, 3] as const;
  const to = [4, 7, 11] as const;
  it.each([
    ['down', [1, 5, 4, 13]],
    ['up', [1, 3, 4, 11]],
    ['north', [12, 9, 15, 14]],
    ['south', [1, 9, 4, 14]],
    ['west', [3, 9, 11, 14]],
    ['east', [5, 9, 13, 14]],
  ] as const)('%s', (direction, uv) => {
    expect(defaultFaceUv(from, to, direction)).toEqual(uv);
  });
});
