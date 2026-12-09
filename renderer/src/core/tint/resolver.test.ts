import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openZip } from '../assets/zip.ts';
import { jsonSource } from '../models/testing/sources.ts';
import type { AssetSource, BlockState } from '../types.ts';
import { colorMapLookup } from './colormap.ts';
import { createTintResolver, redstoneColor, stemColor } from './index.ts';

const block = (name: string, properties: Record<string, string> = {}): BlockState => ({
  name: `minecraft:${name}`,
  properties,
});

describe('createTintResolver (plains, no colour maps in the source)', () => {
  const tint = createTintResolver(jsonSource({}));
  const GRASS = 0x91bd59;
  const FOLIAGE = 0x77ab2f;

  it('tints grass-coloured blocks with the plains grass colour', () => {
    for (const name of ['grass_block', 'short_grass', 'fern', 'potted_fern', 'bush', 'sugar_cane', 'tall_grass', 'large_fern']) {
      expect(tint(block(name), 0), name).toBe(GRASS);
    }
    expect(tint(block('tall_grass', { half: 'upper' }), 0)).toBe(GRASS);
  });

  it('tints only the indices the game registers', () => {
    expect(tint(block('grass_block'), 1)).toBe(-1);
    expect(tint(block('pink_petals'), 0)).toBe(-1);
    expect(tint(block('pink_petals'), 1)).toBe(GRASS);
    expect(tint(block('wildflowers'), 1)).toBe(GRASS);
    expect(tint(block('stone'), 0)).toBe(-1);
  });

  it('uses the foliage map for most leaves and fixed colours for spruce and birch', () => {
    for (const name of ['oak_leaves', 'jungle_leaves', 'acacia_leaves', 'dark_oak_leaves', 'mangrove_leaves', 'vine']) {
      expect(tint(block(name), 0), name).toBe(FOLIAGE);
    }
    expect(tint(block('spruce_leaves'), 0)).toBe(0x619961);
    expect(tint(block('birch_leaves'), 0)).toBe(0x80a755);
    // Registered for nothing in 26.3, so drawn untinted.
    for (const name of ['cherry_leaves', 'azalea_leaves', 'pale_oak_leaves', 'orange_poplar_leaves']) {
      expect(tint(block(name), 0), name).toBe(-1);
    }
  });

  it('gives leaf litter the dry foliage colour', () => {
    expect(tint(block('leaf_litter'), 0)).toBe(0xa37546);
  });

  it('gives water, bubble columns and water cauldrons the biome water colour', () => {
    expect(tint(block('water', { level: '0' }), 0)).toBe(0x3f76e4);
    expect(tint(block('bubble_column'), 0)).toBe(0x3f76e4);
    expect(tint(block('water_cauldron', { level: '3' }), 0)).toBe(0x3f76e4);
    expect(tint(block('lava'), 0)).toBe(-1);
  });

  it('colours redstone dust by power', () => {
    expect(tint(block('redstone_wire', { power: '0' }), 0)).toBe(0x4c0000);
    expect(tint(block('redstone_wire', { power: '15' }), 0)).toBe(0xff3200);
  });

  it('colours stems by age and attached stems with a fixed colour', () => {
    expect(tint(block('melon_stem', { age: '0' }), 0)).toBe(0x00ff00);
    expect(tint(block('pumpkin_stem', { age: '7' }), 0)).toBe(0xe0c71c);
    expect(tint(block('attached_melon_stem', { facing: 'north' }), 0)).toBe(0xe0c71c);
  });

  it('uses the in-world lily pad colour', () => {
    expect(tint(block('lily_pad'), 0)).toBe(0x208030);
  });
});

describe('redstoneColor', () => {
  it('matches the 26.3 table for every power level', () => {
    // RedstoneWireBlock.getColorForPower(0..15), read from the running 26.3 game.
    const game = [
      0x4c0000, 0x700000, 0x7a0000, 0x840000, 0x8e0000, 0x990000, 0xa30000, 0xad0000, 0xb70000, 0xc10000, 0xcc0000,
      0xd60000, 0xe00000, 0xea0600, 0xf41b00, 0xff3200,
    ];
    expect(game.map((_, p) => redstoneColor(p))).toEqual(game);
  });
});

describe('stemColor', () => {
  it('fades from green to yellow', () => {
    expect([0, 1, 7].map(stemColor)).toEqual([0x00ff00, 0x20f704, 0xe0c71c]);
  });
});

describe('colorMapLookup', () => {
  // 256×256 image whose pixel (x, y) is (x, y, 7).
  const pixels = new Uint8Array(256 * 256 * 4);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) pixels.set([x, y, 7, 255], (y * 256 + x) * 4);
  }
  const image = { width: 256, height: 256, pixels };

  it('picks x from temperature and y from downfall × temperature', () => {
    expect(colorMapLookup(image, 0.8, 0.4, 0)).toBe((50 << 16) | (173 << 8) | 7);
    expect(colorMapLookup(image, 1, 1, 0)).toBe(7);
    expect(colorMapLookup(image, 0, 0, 0)).toBe((255 << 16) | (255 << 8) | 7);
    expect(colorMapLookup(image, 2, -1, 0)).toBe((0 << 16) | (255 << 8) | 7);
  });

  it('falls back when the image is too small', () => {
    expect(colorMapLookup({ width: 16, height: 16, pixels: new Uint8Array(16 * 16 * 4) }, 0.8, 0.4, 0x123456)).toBe(0x123456);
  });
});

const JAR = join(homedir(), 'MultiMC/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar');

describe.skipIf(!existsSync(JAR))('client jar 26.3', () => {
  // Vitest still runs a skipped suite's body to collect it; don't open a jar that isn't there.
  if (!existsSync(JAR)) return;
  const jar: AssetSource = openZip(existsSync(JAR) ? readFileSync(JAR) : new Uint8Array(), 'client jar 26.3');

  it('computes the plains colours from the jar colour maps and biome data', () => {
    const tint = createTintResolver(jar);
    expect(tint(block('grass_block'), 0)).toBe(0x91bd59);
    expect(tint(block('oak_leaves'), 0)).toBe(0x77ab2f);
    expect(tint(block('leaf_litter'), 0)).toBe(0xa37546);
    expect(tint(block('water'), 0)).toBe(0x3f76e4);
  });

  it('reads other biomes from the jar too', () => {
    const tint = createTintResolver(jar, 'minecraft:the_void');
    expect(tint(block('grass_block'), 0)).toBe(0x8eb971);
    expect(tint(block('oak_leaves'), 0)).toBe(0x71a74d);
  });

  it('knows every block whose models use a tint index', () => {
    const tinted = blocksWithTintedModels(jar);
    const tint = createTintResolver(jar);
    const untinted = [...tinted].filter((name) => tint(block(name.slice(10)), 0) === -1 && tint(block(name.slice(10)), 1) === -1);
    expect(tinted.size).toBe(33);
    // These have a `tintindex` in their models but no colour registered in 26.3's BlockColors,
    // so the game draws them untinted.
    expect(untinted.sort()).toEqual(
      ['bamboo', 'bamboo_sapling', 'cherry_leaves', 'lava_cauldron', 'pale_oak_leaves', 'powder_snow_cauldron', 'stonecutter'].map(
        (id) => `minecraft:${id}`,
      ),
    );
  });
});

/** Names of blocks whose blockstate file points at a model (or its parents) with a tintindex. */
function blocksWithTintedModels(jar: AssetSource): Set<string> {
  const decoder = new TextDecoder();
  const json = (path: string): any => {
    const bytes = jar.read(path);
    return bytes ? JSON.parse(decoder.decode(bytes)) : undefined;
  };
  const memo = new Map<string, boolean>();
  const tintedModel = (id: string): boolean => {
    const key = id.replace(/^minecraft:/, '');
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    memo.set(key, false);
    const model = json(`assets/minecraft/models/${key}.json`);
    let tinted = false;
    if (model) {
      tinted = JSON.stringify(model.elements ?? []).includes('"tintindex"');
      if (!model.elements && model.parent) tinted = tintedModel(model.parent);
    }
    memo.set(key, tinted);
    return tinted;
  };
  const out = new Set<string>();
  for (const path of jar.list('assets/minecraft/blockstates/')) {
    const models = JSON.stringify(json(path)).match(/"model":"([^"]+)"/g) ?? [];
    if (models.some((m) => tintedModel(m.slice(9, -1)))) out.add(`minecraft:${path.slice(29, -5)}`);
  }
  return out;
}
