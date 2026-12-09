import { decodeTexture, type RgbaImage } from '../atlas/png.ts';
import type { AssetSource } from '../types.ts';

/** The three biome colour maps in `textures/colormap/`, each 256×256. */
export type ColorMapName = 'grass' | 'foliage' | 'dry_foliage';

/**
 * Looks a colour up in a biome colour map the way the game does: the biome's temperature and
 * downfall (each clamped to 0–1 and kept as 32-bit floats) pick the pixel at
 * x = ⌊(1 − t)·255⌋, y = ⌊(1 − d·t)·255⌋. Returns 0xRRGGBB, or `fallback` when that pixel is
 * outside the image (the game's guard for a short image).
 */
export function colorMapLookup(image: RgbaImage, temperature: number, downfall: number, fallback: number): number {
  const t = Math.fround(clamp01(Math.fround(temperature)));
  const d = Math.fround(clamp01(Math.fround(downfall))) * t;
  const x = Math.trunc((1 - t) * 255);
  const y = Math.trunc((1 - d) * 255);
  const index = (y << 8) | x;
  // The game indexes the flat pixel array this way whatever the image's width.
  if (index >= image.width * image.height) return fallback;
  const p = index * 4;
  return (image.pixels[p]! << 16) | (image.pixels[p + 1]! << 8) | image.pixels[p + 2]!;
}

export function readColorMap(source: AssetSource, name: ColorMapName): RgbaImage | undefined {
  return decodeTexture(source, `minecraft:colormap/${name}`);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
