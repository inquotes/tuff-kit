// Checks against the real 26.3 client jar; skipped when it isn't installed.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openZip } from '../assets/zip.ts';
import { buildAtlas, decodeTexture } from './index.ts';

const JAR = join(homedir(), 'MultiMC/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar');
const PREFIX = 'assets/minecraft/textures/block/';

describe.skipIf(!existsSync(JAR))('client jar 26.3', () => {
  // Vitest still runs a skipped suite's body to collect it; don't open a jar that isn't there.
  if (!existsSync(JAR)) return;
  const bytes = existsSync(JAR) ? readFileSync(JAR) : new Uint8Array();
  const time = <T>(label: string, run: () => T): T => {
    const start = performance.now();
    const result = run();
    console.log(`${label}: ${(performance.now() - start).toFixed(1)} ms`);
    return result;
  };
  const jar = time('open zip', () => openZip(bytes, 'client jar 26.3'));
  const blockTextures = jar
    .list(PREFIX)
    .filter((path) => path.endsWith('.png'))
    .map((path) => `minecraft:block/${path.slice(PREFIX.length, -4)}`);

  it('lists the blockstates', () => {
    const fresh = openZip(bytes, 'client jar 26.3');
    const states = time('list blockstates (first list, sorts all names)', () => fresh.list('assets/minecraft/blockstates/'));
    time('list blockstates again', () => fresh.list('assets/minecraft/blockstates/'));
    expect(states.length).toBe(1288);
    expect(states).toContain('assets/minecraft/blockstates/stone.json');
  });

  it('decodes every block texture', () => {
    expect(blockTextures.length).toBeGreaterThan(1000);
    for (const id of blockTextures) {
      const image = decodeTexture(jar, id)!;
      expect(image.pixels.length, id).toBe(image.width * image.height * 4);
    }
  });

  it('packs every block texture into one atlas', () => {
    const fresh = openZip(bytes, 'client jar 26.3');
    const atlas = time(`atlas of all ${blockTextures.length} block textures (cold zip)`, () => buildAtlas(fresh, blockTextures));
    console.log(`  ${atlas.width}×${atlas.height}, ${atlas.levels.length} levels`);
    expect(atlas.missing).toEqual([]);
    expect(atlas.rects.size).toBe(blockTextures.length);
    expect(atlas.alpha.get('minecraft:block/stone')).toBe('opaque');
    expect(atlas.alpha.get('minecraft:block/oak_leaves')).toBe('cutout');
    expect(atlas.alpha.get('minecraft:block/water_still')).toBe('translucent');
    expect(atlas.rects.get('minecraft:block/water_still')).toMatchObject({ width: 16, height: 16 });
    expect(atlas.alpha.get('minecraft:block/white_stained_glass')).toBe('translucent');
  });

  it('packs a typical set of ~200 textures quickly', () => {
    const fresh = openZip(bytes, 'client jar 26.3');
    const some = blockTextures.filter((_, i) => i % 6 === 0).slice(0, 200);
    const atlas = time(`atlas of ${some.length} block textures (cold zip)`, () => buildAtlas(fresh, some));
    console.log(`  ${atlas.width}×${atlas.height}`);
    expect(atlas.rects.size).toBe(some.length);
  });
});
