import { DataTexture, NearestFilter, NearestMipmapLinearFilter, RGBAFormat, SRGBColorSpace, UnsignedByteType } from 'three';
import type { Atlas } from '../core/atlas/index.ts';

/**
 * The block atlas as a texture, set up as the atlas module expects: its own mip levels uploaded
 * as they are (no GPU generation), nearest magnification, no flip (v grows downwards), sRGB data,
 * anisotropy 1. Sampling decodes sRGB to linear; the block shader encodes it back before
 * multiplying, so the multiply happens on sRGB values as in the game.
 */
export function createAtlasTexture(atlas: Atlas): DataTexture {
  const texture = new DataTexture(atlas.pixels, atlas.width, atlas.height, RGBAFormat, UnsignedByteType);
  texture.mipmaps = atlas.levels.map((level) => ({ data: level.pixels, width: level.width, height: level.height }));
  texture.generateMipmaps = false;
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestMipmapLinearFilter;
  texture.flipY = false;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 1;
  texture.name = 'block atlas';
  texture.needsUpdate = true;
  return texture;
}
