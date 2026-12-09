import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CATALOG_FORMAT, serializeCatalog, type Catalog, type CatalogBlock, type CatalogFamily } from '../core/catalog/index.ts';
import type { ClientJar } from '../core/types.ts';
import { FamilyCache, familyListing, readCachedForJar } from './families.ts';

const look = (color: string, value: number, hue: number, chroma: number) => ({ color, value, hue, chroma });
const block = (id: string, name: string, family: string, shape: CatalogBlock['shape'], value: number): CatalogBlock => ({
  ...look('#806040', value, 60, 20),
  id,
  name,
  family,
  shape,
  properties: {},
  busy: 0.2,
  coverage: 1,
  texture: null,
  sampled: 'model',
});
const family = (id: string, name: string, members: string[], value: number, chroma: number, shapes: CatalogFamily['shapes']): CatalogFamily => ({
  ...look('#806040', value, 60, chroma),
  id,
  name,
  representative: members[0]!,
  valueRange: [value, value],
  shapes,
  members,
});

const catalog: Catalog = {
  format: CATALOG_FORMAT,
  version: '26.3',
  families: {
    spruce: family('spruce', 'Spruce', ['minecraft:spruce_planks', 'minecraft:spruce_stairs'], 40, 20, { stairs: ['minecraft:spruce_stairs'], full: ['minecraft:spruce_planks'] }),
    calcite: family('calcite', 'Calcite', ['minecraft:calcite'], 90, 1, { full: ['minecraft:calcite'] }),
  },
  blocks: {
    'minecraft:calcite': block('minecraft:calcite', 'Calcite', 'calcite', 'full', 90),
    'minecraft:spruce_planks': block('minecraft:spruce_planks', 'Spruce Planks', 'spruce', 'full', 40),
    'minecraft:spruce_stairs': block('minecraft:spruce_stairs', 'Spruce Stairs', 'spruce', 'stairs', 38),
  },
};

describe('familyListing', () => {
  it('gives each Family with its shapes in order and its members darkest first, plus the sort orders', () => {
    const listing = familyListing(catalog);
    expect(listing.families.map((f) => f.id)).toEqual(['calcite', 'spruce']);
    expect(listing.families[1]).toEqual({
      id: 'spruce',
      name: 'Spruce',
      color: '#806040',
      value: 40,
      hue: 60,
      chroma: 20,
      valueRange: [40, 40],
      shapes: ['full', 'stairs'],
      members: [
        { id: 'minecraft:spruce_stairs', name: 'Spruce Stairs', color: '#806040', shape: 'stairs', value: 38 },
        { id: 'minecraft:spruce_planks', name: 'Spruce Planks', color: '#806040', shape: 'full', value: 40 },
      ],
    });
    expect(listing.byHue).toEqual(['spruce', 'calcite']);
    expect(listing.byValue).toEqual(['spruce', 'calcite']);
  });

  it('loads once, and tries again after a failure', async () => {
    let calls = 0;
    const cache = new FamilyCache(async () => {
      calls++;
      if (calls === 1) throw new Error('no jar');
      return catalog;
    });
    expect(await cache.get()).toEqual({ ok: false, message: 'no jar' });
    expect(await cache.get()).toMatchObject({ ok: true });
    await cache.get();
    expect(calls).toBe(2);
  });
});

describe('readCachedForJar', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'tuff-kit-cat-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('takes blocks.json built from the same jar, whatever rules built it', async () => {
    const jarPath = path.join(dir, 'client.jar');
    await writeFile(jarPath, 'jar');
    const info = await stat(jarPath);
    const jar: ClientJar = { version: '26.3', path: jarPath, origin: 'flag' };
    const file = path.join(dir, 'blocks.json');
    await writeFile(file, serializeCatalog(catalog, { builtFrom: { jar: jarPath, jarSize: info.size, jarModified: Math.round(info.mtimeMs), rules: 'older' } }));
    expect((await readCachedForJar(file, jar))?.version).toBe('26.3');
    await writeFile(file, serializeCatalog(catalog, { builtFrom: { jar: '/other.jar', jarSize: info.size, jarModified: Math.round(info.mtimeMs), rules: 'x' } }));
    expect(await readCachedForJar(file, jar)).toBeUndefined();
    expect(await readCachedForJar(path.join(dir, 'none.json'), jar)).toBeUndefined();
  });
});
