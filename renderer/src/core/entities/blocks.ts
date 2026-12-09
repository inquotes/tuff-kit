/**
 * Block states drawn inside entities (minecart contents, falling blocks, primed TNT, block
 * displays, item frames' frame models): the block's geometry from the same source chain the
 * volume uses (JSON models, built-in block entities such as chests), in block space (0–1), placed
 * by a `Pose`.
 *
 * Shading: blocks an entity renderer submits (`BlockModelRenderState.submit` in an entity's pose)
 * are lit by the entity shader's two directional lights from each face's transformed normal
 * (`entityShade`), not by the world's per-face cardinal shade; `'block'` keeps the cardinal shade
 * instead, for `FallingBlockRenderer`'s moving block, which is tesselated like a block in the world.
 * Faces are never culled (no neighbours). Of a part with several weighted alternatives the first
 * is drawn.
 */

import { decodeTexture, type RgbaImage } from '../atlas/png.ts';
import { entityShade, type Pose } from '../builtin/boxes.ts';
import { bakeModel, CUTOUT, QUAD_FLOATS, SHADE_BYTES, SOLID, TRANSLUCENT, type Layer, type TextureLookup } from '../mesh/bake.ts';
import { DIR_VECTORS } from '../mesh/directions.ts';
import { resolveParts, type CellContext, type CellQuad, type GeometrySource } from '../mesh/sources.ts';
import { MISSING_TEXTURE } from '../models/index.ts';
import { MISSING_CUBE } from '../models/missing.ts';
import type { TintResolver } from '../tint/index.ts';
import type { AssetSource, BlockEntity, BlockState, BlockVolume, ResolvedModel } from '../types.ts';

export type BlockShading = 'entity' | 'block';

/** A quad in block space before placing: what a pose needs to place and shade it. */
interface BlockQuad {
  readonly positions: Float32Array;
  readonly uvs: Float32Array;
  readonly texture: string;
  readonly layer: Layer;
  /** Unit normal in block space. */
  readonly normal: readonly [number, number, number];
  /** Cardinal shade byte (for `'block'` shading). */
  readonly blockShade: number;
  readonly color: number;
  readonly emission: number;
}

const AIR: BlockState = { name: 'minecraft:air', properties: {} };
const UNKNOWN_MODEL: ResolvedModel = { id: 'tuff-kit:unknown_block', elements: MISSING_CUBE, ambientOcclusion: true, textures: { particle: MISSING_TEXTURE } };
const UNIT_RECT = { u0: 0, v0: 0, u1: 1, v1: 1 } as const;
const EMPTY_VOLUME: BlockVolume = {
  origin: [0, 0, 0],
  size: [1, 1, 1],
  states: [AIR],
  cells: new Uint32Array(1),
  regionOf: new Uint16Array(1),
  regionNames: [],
  blockEntities: new Map(),
  entities: [],
  warnings: [],
};

export class EntityBlocks {
  private readonly cache = new Map<string, readonly BlockQuad[]>();
  private readonly lookup: TextureLookup;
  private readonly sources: readonly GeometrySource[];
  private readonly tint: TintResolver;

  constructor(sources: readonly GeometrySource[], tint: TintResolver, assets: AssetSource) {
    this.sources = sources;
    this.tint = tint;
    this.lookup = spriteLookup(assets);
  }

  /** The block's quads placed by `pose` (block units: the block occupies 0–1 on each axis before it). */
  quads(state: BlockState, pose: Pose, shading: BlockShading = 'entity', blockEntity?: BlockEntity): CellQuad[] {
    const out: CellQuad[] = [];
    for (const q of this.blockQuads(state, blockEntity)) {
      const positions = new Float32Array(12);
      for (let v = 0; v < 4; v++) {
        const p = pose.apply(q.positions[v * 3]!, q.positions[v * 3 + 1]!, q.positions[v * 3 + 2]!);
        positions[v * 3] = p[0];
        positions[v * 3 + 1] = p[1];
        positions[v * 3 + 2] = p[2];
      }
      const n = pose.normal(q.normal[0], q.normal[1], q.normal[2]);
      const shade = shading === 'entity' ? entityShade(n[0], n[1], n[2]) : q.blockShade;
      out.push({ positions, uvs: q.uvs, texture: q.texture, layer: q.layer, shade, color: q.color, emission: q.emission });
    }
    return out;
  }

  /** Whether the state has anything to draw. */
  has(state: BlockState): boolean {
    return this.blockQuads(state).length > 0;
  }

  private blockQuads(state: BlockState, blockEntity?: BlockEntity): readonly BlockQuad[] {
    const key = blockEntity === undefined ? stateKey(state) : '';
    if (key !== '') {
      const cached = this.cache.get(key);
      if (cached !== undefined) return cached;
    }
    const quads: BlockQuad[] = [];
    for (const part of resolveParts(this.sources, state)) {
      switch (part.kind) {
        case 'model':
          for (const alternatives of part.models.parts) this.addModel(state, alternatives[0].model, alternatives[0].placement, quads);
          break;
        case 'unknown':
          this.addModel(state, UNKNOWN_MODEL, { x: 0, y: 0, z: 0, uvlock: false }, quads);
          break;
        case 'cell': {
          const sink: CellQuad[] = [];
          part.emit(cellContext(state, blockEntity), { quad: (q) => void sink.push(q) });
          for (const q of sink) if (q.portal === undefined) quads.push(fromCellQuad(q));
          break;
        }
        default:
          break;
      }
    }
    if (key !== '') this.cache.set(key, quads);
    return quads;
  }

  private addModel(state: BlockState, model: ResolvedModel, placement: { x: number; y: number; z: number; uvlock: boolean }, out: BlockQuad[]): void {
    // `bakeModel` keeps no per-quad texture ID; it asks for each face's rectangle in quad order.
    const used: string[] = [];
    const lookup: TextureLookup = {
      rect: (id) => (used.push(id), UNIT_RECT),
      layer: (id, u0, v0, u1, v1) => this.lookup.layer(id, u0, v0, u1, v1),
    };
    const baked = bakeModel(model, placement, lookup);
    const g = baked.geometry;
    for (let q = 0; q < baked.quadCount; q++) {
      const src = q * QUAD_FLOATS;
      const tintIndex = baked.tintIndex[q]!;
      const d = DIR_VECTORS[baked.face[q]!]!;
      out.push({
        positions: g.slice(src, src + 12),
        uvs: g.slice(src + 12, src + 20),
        texture: used[q] ?? MISSING_TEXTURE,
        layer: baked.layer[q]! as Layer,
        normal: geometricNormal(g, src) ?? [d[0], d[1], d[2]],
        blockShade: SHADE_BYTES[baked.shadeDir[q]!]!,
        color: tintIndex < 0 ? -1 : this.tint(state, tintIndex),
        emission: baked.emission[q]!,
      });
    }
  }
}

function fromCellQuad(q: CellQuad): BlockQuad {
  const positions = Float32Array.from(q.positions);
  const n = geometricNormal(positions, 0) ?? [0, 1, 0];
  return {
    positions,
    uvs: Float32Array.from(q.uvs),
    texture: q.texture,
    layer: q.layer,
    normal: n,
    blockShade: q.shade,
    color: q.color,
    emission: q.emission,
  };
}

/** Newell's normal of the quad at `g[src…src+12]`, normalised; undefined when degenerate. */
export function geometricNormal(g: ArrayLike<number>, src: number): [number, number, number] | undefined {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < 4; i++) {
    const a = src + i * 3;
    const b = src + ((i + 1) % 4) * 3;
    x += (g[a + 1]! - g[b + 1]!) * (g[a + 2]! + g[b + 2]!);
    y += (g[a + 2]! - g[b + 2]!) * (g[a]! + g[b]!);
    z += (g[a]! - g[b]!) * (g[a + 1]! + g[b + 1]!);
  }
  const length = Math.hypot(x, y, z);
  return length < 1e-9 ? undefined : [x / length, y / length, z / length];
}

function cellContext(state: BlockState, blockEntity: BlockEntity | undefined): CellContext {
  return {
    volume: EMPTY_VOLUME,
    x: 0,
    y: 0,
    z: 0,
    index: -1,
    position: [0, 0, 0],
    state,
    stateAt: () => AIR,
    stateIndexAt: () => 0,
    blockEntity,
  };
}

function stateKey(state: BlockState): string {
  const props = Object.keys(state.properties)
    .sort()
    .map((k) => `${k}=${state.properties[k]}`)
    .join(',');
  return `${state.name}[${props}]`;
}

/**
 * Texture lookups in sprite units (UVs stay 0–1 over each texture; the mesher maps them into the
 * atlas when it emits) with the layer judged from the decoded texture, as `atlasTextures` does.
 */
export function spriteLookup(assets: AssetSource): TextureLookup {
  const images = new Map<string, RgbaImage | undefined>();
  const image = (id: string): RgbaImage | undefined => {
    if (!images.has(id)) {
      let decoded: RgbaImage | undefined;
      try {
        decoded = decodeTexture(assets, id);
      } catch {
        decoded = undefined;
      }
      images.set(id, decoded);
    }
    return images.get(id);
  };
  return {
    rect: () => UNIT_RECT,
    layer(id, uMin, vMin, uMax, vMax) {
      const img = image(id);
      return img === undefined ? SOLID : imageAreaLayer(img, uMin, vMin, uMax, vMax);
    },
  };
}

/** Solid, cutout or translucent for the pixels under an area (0–1 sprite units) of the first frame. */
export function imageAreaLayer(img: RgbaImage, uMin: number, vMin: number, uMax: number, vMax: number): Layer {
  // Animated textures stack frames vertically; judge the first (square) frame.
  const w = img.width;
  const h = Math.min(img.height, img.width);
  const x0 = Math.max(0, Math.floor(Math.fround(uMin) * w));
  const y0 = Math.max(0, Math.floor(Math.fround(vMin) * h));
  const x1 = Math.min(w, Math.ceil(Math.fround(uMax) * w));
  const y1 = Math.min(h, Math.ceil(Math.fround(vMax) * h));
  let transparent = false;
  for (let y = y0; y < y1; y++) {
    for (let x = x0, i = (y * w + x0) * 4 + 3; x < x1; x++, i += 4) {
      const a = img.pixels[i]!;
      if (a === 255) continue;
      if (a !== 0) return TRANSLUCENT;
      transparent = true;
    }
  }
  return transparent ? CUTOUT : SOLID;
}
