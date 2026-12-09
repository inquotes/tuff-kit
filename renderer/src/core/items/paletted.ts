/**
 * Sprites the game makes while stitching an atlas from `paletted_permutations` sources (armour
 * trim overlays: `trims/items/chestplate_trim_gold` is `trims/items/chestplate_trim` with the
 * colours of the palette key swapped for the permutation's). No file holds them, so they are
 * made here as run-time images under the sprite's own ID.
 */

import { namespaced } from '../models/ids.ts';
import type { AssetSource } from '../types.ts';
import type { RgbaImage } from '../atlas/png.ts';
import { readJsonObject } from '../models/json.ts';

interface Permutation {
  readonly base: string;
  readonly key: string;
  readonly palette: string;
}

const ATLASES = ['items', 'blocks', 'armor_trims'];


/** Every permuted sprite the atlas definitions of the asset stack name, by sprite ID. */
export function palettedPermutations(assets: AssetSource): Map<string, Permutation> {
  const out = new Map<string, Permutation>();
  for (const atlas of ATLASES) {
    const read = readJsonObject(assets, `assets/minecraft/atlases/${atlas}.json`);
    if (!read.ok) continue;
    const sources = read.value['sources'];
    if (!Array.isArray(sources)) continue;
    for (const source of sources) {
      if (typeof source !== 'object' || source === null) continue;
      const s = source as Record<string, unknown>;
      if (s['type'] !== 'minecraft:paletted_permutations' && s['type'] !== 'paletted_permutations') continue;
      const textures = s['textures'];
      const key = s['palette_key'];
      const permutations = s['permutations'];
      if (!Array.isArray(textures) || typeof key !== 'string' || typeof permutations !== 'object' || permutations === null) continue;
      const separator = typeof s['separator'] === 'string' ? s['separator'] : '_';
      for (const texture of textures) {
        if (typeof texture !== 'string') continue;
        for (const [suffix, palette] of Object.entries(permutations as Record<string, unknown>)) {
          if (typeof palette !== 'string') continue;
          out.set(`${namespaced(texture)}${separator}${suffix}`, { base: namespaced(texture), key: namespaced(key), palette: namespaced(palette) });
        }
      }
    }
  }
  return out;
}

/** A palette's texture ID: 26.x keeps palettes under `textures/palettes/`, older versions name the full path. */
export function paletteCandidates(id: string): string[] {
  const colon = id.indexOf(':');
  return [`${id.slice(0, colon)}:palettes/${id.slice(colon + 1)}`, id];
}

/**
 * `PalettedPermutations`: each pixel whose opaque colour is the key palette's i-th colour takes
 * the permutation's i-th colour, keeping its alpha; other pixels stay as they are.
 */
export function permute(base: RgbaImage, key: RgbaImage, palette: RgbaImage): RgbaImage {
  const map = new Map<number, number>();
  const n = Math.min(key.width * key.height, palette.width * palette.height);
  for (let i = 0; i < n; i++) {
    const k = (key.pixels[i * 4]! << 16) | (key.pixels[i * 4 + 1]! << 8) | key.pixels[i * 4 + 2]!;
    const p = (palette.pixels[i * 4]! << 16) | (palette.pixels[i * 4 + 1]! << 8) | palette.pixels[i * 4 + 2]!;
    if (!map.has(k)) map.set(k, p);
  }
  const pixels = new Uint8Array(base.pixels);
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue;
    const to = map.get((pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!);
    if (to === undefined) continue;
    pixels[i] = (to >> 16) & 255;
    pixels[i + 1] = (to >> 8) & 255;
    pixels[i + 2] = to & 255;
  }
  return { width: base.width, height: base.height, pixels };
}
