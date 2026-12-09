/**
 * The mesher's output: plain typed arrays per render layer, ready to upload.
 *
 * Per vertex:
 * - `positions`: 3 × float32, in volume cells (cell (0, 0, 0)'s minimum corner is the origin;
 *   add `volume.origin` for Schematic coordinates).
 * - `uvs`: 2 × float32, atlas UVs for an upload with flipY = false.
 * - `colors`: 4 × uint8, the colour the texel is multiplied by before light, in sRGB-encoded
 *   values exactly as the game computes its vertex colour: flat `gray(shade) × tint / 255` per
 *   channel, or with smooth lighting `scaleRGB(gray(ao), shade) × tint / 255` per vertex
 *   (alpha 255).
 * - `light`: 2 × uint8, sky light then block light in 1/16 levels (0–240): the game's packed
 *   light coordinates, fractional after smooth-lighting averages. The shader looks the light map
 *   up at `value / 256 + 0.5 / 16`.
 *
 * Quads are two triangles (0, 1, 2) and (0, 2, 3) of four consecutive vertices, the game's
 * split (corners 0–2); baked quads are in the game's corner order for their facing, so smooth
 * shading interpolates across the same diagonal as in the game. Indices are uint32.
 */

import type { PortalBuffers } from '../fluids/portal.ts';

export interface LayerBuffers {
  readonly quadCount: number;
  readonly positions: Float32Array;
  readonly uvs: Float32Array;
  readonly colors: Uint8Array;
  readonly light: Uint8Array;
  readonly indices: Uint32Array;
}

export interface MeshBuffers {
  /** Indexed by layer: solid, cutout, translucent. */
  readonly layers: readonly [LayerBuffers, LayerBuffers, LayerBuffers];
  /** End portal and end gateway faces, for the starfield material (`CellQuad.portal`). */
  readonly portals?: PortalBuffers;
}

/** Growable buffers for one layer; one quad at a time. */
export class LayerWriter {
  quadCount = 0;
  positions: Float32Array;
  uvs: Float32Array;
  colors: Uint32Array;
  light: Uint8Array;
  private capacity: number;

  constructor(initialQuads = 1024) {
    this.capacity = initialQuads;
    this.positions = new Float32Array(initialQuads * 12);
    this.uvs = new Float32Array(initialQuads * 8);
    this.colors = new Uint32Array(initialQuads * 4);
    this.light = new Uint8Array(initialQuads * 8);
  }

  /** Makes room for one more quad and returns its index. */
  next(): number {
    if (this.quadCount === this.capacity) this.grow();
    return this.quadCount++;
  }

  private grow(): void {
    const capacity = this.capacity * 2;
    this.positions = copyInto(new Float32Array(capacity * 12), this.positions);
    this.uvs = copyInto(new Float32Array(capacity * 8), this.uvs);
    this.colors = copyInto(new Uint32Array(capacity * 4), this.colors);
    this.light = copyInto(new Uint8Array(capacity * 8), this.light);
    this.capacity = capacity;
  }

  finish(): LayerBuffers {
    const n = this.quadCount;
    const indices = new Uint32Array(n * 6);
    for (let q = 0, v = 0, i = 0; q < n; q++, v += 4, i += 6) {
      indices[i] = v;
      indices[i + 1] = v + 1;
      indices[i + 2] = v + 2;
      indices[i + 3] = v;
      indices[i + 4] = v + 2;
      indices[i + 5] = v + 3;
    }
    return {
      quadCount: n,
      positions: this.positions.slice(0, n * 12),
      uvs: this.uvs.slice(0, n * 8),
      colors: new Uint8Array(this.colors.buffer.slice(0, n * 16)),
      light: this.light.slice(0, n * 8),
      indices,
    };
  }
}

function copyInto<T extends Float32Array | Uint32Array | Uint8Array>(target: T, source: T): T {
  target.set(source as never);
  return target;
}

/** Packs r, g, b, a bytes into one uint32 whose bytes in memory are r, g, b, a (little-endian). */
export function packRgba(r: number, g: number, b: number, a = 255): number {
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

export const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
