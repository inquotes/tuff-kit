import type { Atlas } from '../atlas/index.ts';
import { CUTOUT, SOLID, TRANSLUCENT, type Layer, type TextureLookup } from './bake.ts';

const LAYER_OF = { opaque: SOLID, cutout: CUTOUT, translucent: TRANSLUCENT } as const;

/**
 * Texture lookups backed by an atlas: UV rectangles from `atlas.rects`, and the layer of a face
 * from the atlas's level-0 pixels inside the face's UV area (floor/ceil to whole texels, as
 * `SpriteContents.computeTransparency`). A face covering the whole texture takes the texture's
 * own class. Animated textures are judged by their first frame, the only one in the atlas.
 */
export function atlasTextures(atlas: Atlas): TextureLookup {
  const cache = new Map<string, Layer>();
  return {
    rect(id) {
      const rect = atlas.rects.get(id);
      if (rect === undefined) throw new Error(`Texture ${id} is not in the atlas`);
      return rect;
    },
    layer(id, uMin, vMin, uMax, vMax) {
      const whole = LAYER_OF[atlas.alpha.get(id) ?? 'opaque'];
      if (whole === SOLID || (uMin <= 0 && vMin <= 0 && uMax >= 1 && vMax >= 1)) return whole;
      const key = `${id}|${uMin}|${vMin}|${uMax}|${vMax}`;
      let layer = cache.get(key);
      if (layer === undefined) {
        layer = areaLayer(atlas, id, uMin, vMin, uMax, vMax);
        cache.set(key, layer);
      }
      return layer;
    },
  };
}

function areaLayer(atlas: Atlas, id: string, uMin: number, vMin: number, uMax: number, vMax: number): Layer {
  const rect = atlas.rects.get(id);
  if (rect === undefined) return SOLID;
  // The tile in the atlas may be upscaled by a whole factor; work in its pixels.
  const w = Math.round((rect.u1 - rect.u0) * atlas.width);
  const h = Math.round((rect.v1 - rect.v0) * atlas.height);
  const x0 = Math.max(0, Math.floor(Math.fround(uMin) * w));
  const y0 = Math.max(0, Math.floor(Math.fround(vMin) * h));
  const x1 = Math.min(w, Math.ceil(Math.fround(uMax) * w));
  const y1 = Math.min(h, Math.ceil(Math.fround(vMax) * h));
  let transparent = false;
  const px = atlas.pixels;
  for (let y = y0; y < y1; y++) {
    let i = ((rect.y + y) * atlas.width + rect.x + x0) * 4 + 3;
    for (let x = x0; x < x1; x++, i += 4) {
      const a = px[i]!;
      if (a === 255) continue;
      if (a !== 0) return TRANSLUCENT;
      transparent = true;
    }
  }
  return transparent ? CUTOUT : SOLID;
}
