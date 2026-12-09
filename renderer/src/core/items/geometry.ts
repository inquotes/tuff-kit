/**
 * Item geometry in item space (the model's own 0–1 box, before any display transform), as quads
 * with sprite-unit UVs, a texture and a tint index each.
 *
 * - Cuboid models bake through the block baker (`bakeModel`), unrotated.
 * - Generated sprites (`ItemModelGenerator`, 26.3) are built as the game builds them and then
 *   baked the same way: per layer `i` (tint index `i`) a south face at z 8.5/16 showing the whole
 *   sprite and a north face at z 7.5/16 showing it mirrored, plus one 1-pixel side face along
 *   every edge between an opaque pixel (alpha > 0) and a transparent one or the sprite's border.
 *   Side faces sample the pixel itself, inset by 0.1 px. A left or right edge is written as an
 *   east/west element whose y runs top-down, so (like the game's) its winding turns it outwards.
 */

import type { RgbaImage } from '../atlas/png.ts';
import { bakeModel, CUTOUT, SOLID, TRANSLUCENT, type Layer, type TextureLookup } from '../mesh/bake.ts';
import type { ModelElement, ModelFace, ResolvedModel } from '../types.ts';

/** One item quad before placement. */
export interface ItemQuad {
  /** 4 × (x, y, z), item space. */
  readonly positions: Float32Array;
  /** 4 × (u, v) in sprite units. */
  readonly uvs: Float32Array;
  readonly texture: string;
  readonly layer: Layer;
  /** -1: untinted. */
  readonly tintIndex: number;
  readonly emission: number;
}

/** A sprite's first frame, for layers and side faces. */
export type SpritePixels = (texture: string) => RgbaImage | undefined;

/** The layer a sprite area needs: any partly transparent pixel → translucent, else any transparent → cutout, else solid. */
export function spriteAreaLayer(image: RgbaImage | undefined, uMin: number, vMin: number, uMax: number, vMax: number): Layer {
  if (image === undefined) return CUTOUT;
  const { width, height, pixels } = image;
  const x0 = Math.max(0, Math.floor(uMin * width + 1e-6));
  const y0 = Math.max(0, Math.floor(vMin * height + 1e-6));
  const x1 = Math.min(width, Math.ceil(uMax * width - 1e-6));
  const y1 = Math.min(height, Math.ceil(vMax * height - 1e-6));
  let transparent = false;
  for (let y = y0; y < y1; y++) {
    for (let x = x0, i = (y * width + x0) * 4 + 3; x < x1; x++, i += 4) {
      const a = pixels[i]!;
      if (a === 255) continue;
      if (a !== 0) return TRANSLUCENT;
      transparent = true;
    }
  }
  return transparent ? CUTOUT : SOLID;
}

/**
 * Bakes resolved elements into item quads. Each texture gets its own stretch of u (k·2 … k·2+1)
 * in the lookup, so the baker's atlas UVs tell the texture back.
 */
export function bakeElements(model: ResolvedModel, pixels: SpritePixels): ItemQuad[] {
  const ids: string[] = [];
  const index = new Map<string, number>();
  const lookup: TextureLookup = {
    rect(id) {
      let k = index.get(id);
      if (k === undefined) {
        k = ids.length;
        ids.push(id);
        index.set(id, k);
      }
      return { u0: k * 2, v0: 0, u1: k * 2 + 1, v1: 1 };
    },
    layer: (id, uMin, vMin, uMax, vMax) => spriteAreaLayer(pixels(id), uMin, vMin, uMax, vMax),
  };
  const baked = bakeModel(model, { x: 0, y: 0, z: 0, uvlock: false }, lookup);
  const out: ItemQuad[] = [];
  for (let q = 0; q < baked.quadCount; q++) {
    const base = q * 20;
    const positions = baked.geometry.slice(base, base + 12);
    const uvs = baked.geometry.slice(base + 12, base + 20);
    const k = Math.floor((uvs[0]! + uvs[2]! + uvs[4]! + uvs[6]!) / 8);
    for (let i = 0; i < 8; i += 2) uvs[i] = uvs[i]! - k * 2;
    out.push({
      positions,
      uvs,
      texture: ids[k]!,
      layer: baked.layer[q] as Layer,
      tintIndex: baked.tintIndex[q]!,
      emission: baked.emission[q]!,
    });
  }
  return out;
}

function face(texture: string, uv: readonly [number, number, number, number], tintIndex: number): ModelFace {
  return { texture, uv, rotation: 0, cullface: undefined, tintIndex };
}

function element(from: readonly [number, number, number], to: readonly [number, number, number], faces: ModelElement['faces']): ModelElement {
  return { from, to, rotation: undefined, shade: true, lightEmission: 0, faces };
}

function transparentAt(image: RgbaImage, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return true;
  return image.pixels[(y * image.width + x) * 4 + 3] === 0;
}

/** The elements `ItemModelGenerator` makes for one layer (sprite `image`, or just the two big faces when unknown). */
export function generatedElements(texture: string, image: RgbaImage | undefined, tintIndex: number): ModelElement[] {
  const out: ModelElement[] = [
    element([0, 0, 7.5], [16, 16, 8.5], {
      south: face(texture, [0, 0, 16, 16], tintIndex),
      north: face(texture, [16, 0, 0, 16], tintIndex),
    }),
  ];
  if (image === undefined) return out;
  const { width, height } = image;
  const sx = 16 / width;
  const sy = 16 / height;
  const inset = 0.1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (transparentAt(image, x, y)) continue;
      // UP: pixel above transparent; DOWN: below; LEFT (east face): left; RIGHT (west face): right.
      const sides: [string, boolean][] = [
        ['up', transparentAt(image, x, y - 1)],
        ['down', transparentAt(image, x, y + 1)],
        ['east', transparentAt(image, x - 1, y)],
        ['west', transparentAt(image, x + 1, y)],
      ];
      for (const [side, open] of sides) {
        if (!open) continue;
        const horizontal = side === 'up' || side === 'down';
        const u0 = (x + inset) * sx;
        const u1 = (x + 1 - inset) * sx;
        const v0 = (horizontal ? y + inset : y + 1 - inset) * sy;
        const v1 = (horizontal ? y + 1 - inset : y + inset) * sy;
        let x0 = x;
        let x1 = x;
        let y0 = y;
        let y1 = y;
        switch (side) {
          case 'up':
            x1 += 1;
            break;
          case 'down':
            x1 += 1;
            y0 += 1;
            y1 += 1;
            break;
          case 'east':
            y1 += 1;
            break;
          case 'west':
            x0 += 1;
            x1 += 1;
            y1 += 1;
            break;
        }
        const fx = x0 * sx;
        const tx = x1 * sx;
        const fy = 16 - y0 * sy;
        const ty = 16 - y1 * sy;
        let from: [number, number, number];
        let to: [number, number, number];
        switch (side) {
          case 'up':
            from = [fx, fy, 7.5];
            to = [tx, fy, 8.5];
            break;
          case 'down':
            from = [fx, ty, 7.5];
            to = [tx, ty, 8.5];
            break;
          case 'east':
            from = [fx, fy, 7.5];
            to = [fx, ty, 8.5];
            break;
          default:
            from = [tx, fy, 7.5];
            to = [tx, ty, 8.5];
            break;
        }
        out.push(element(from, to, { [side]: face(texture, [u0, v0, u1, v1], tintIndex) }));
      }
    }
  }
  return out;
}

/** The whole generated model: every layer, tint index = layer number. */
export function bakeGenerated(layers: readonly string[], pixels: SpritePixels): ItemQuad[] {
  const elements: ModelElement[] = [];
  layers.forEach((texture, i) => elements.push(...generatedElements(texture, pixels(texture), i)));
  return bakeElements({ id: 'minecraft:builtin/generated', elements, ambientOcclusion: false, textures: {} }, pixels);
}
