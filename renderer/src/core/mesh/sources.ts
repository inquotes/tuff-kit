/**
 * Where a block's geometry comes from: an ordered chain of geometry sources, consulted once per
 * distinct block state.
 *
 *   1. a resource pack's JSON model  ┐ one source: the asset stack, pack over jar
 *   2. the jar's JSON model          ┘ (`jsonModelSource`)
 *   3. built-in geometry shipped with tuff-kit, one source per family (`chestSource`, `bannerSource`, …)
 *   4. generated geometry (`fluidSource`, `portalSource`)
 *   5. a magenta cube, for Unknown blocks only (`unknownBlockSource`)
 *
 * The first source that returns a claiming result decides what the block is; a source may
 * instead *add* to whatever earlier sources gave (a bell's body on its JSON frame, sign text, the
 * water in a waterlogged block). A source may also report a family as `not-drawn-yet`, so the
 * load report counts it; every vanilla family now has a real source, so none does today.
 */

import type { BlockModels } from '../blockstates/BlockModelResolver.ts';
import type { BlockModelResolver } from '../blockstates/BlockModelResolver.ts';
import type { TintResolver } from '../tint/index.ts';
import type { AssetSource, BlockEntity, BlockState, BlockVolume, Vec3 } from '../types.ts';
import type { Layer } from './bake.ts';
import type { RgbaImage } from '../atlas/png.ts';
import type { SkinFetcher } from '../builtin/headSkin.ts';
import { bellSource } from '../builtin/bell.ts';
import { chestSource } from '../builtin/chest.ts';
import { conduitSource } from '../builtin/conduit.ts';
import { decoratedPotSource } from '../builtin/pot.ts';
import { shulkerBoxSource } from '../builtin/shulker.ts';
import { copperGolemStatueSource } from '../builtin/statue.ts';
import { signTextSource } from '../builtin/signText.ts';
import { bannerSource } from '../builtin/banner.ts';
import { headSource } from '../builtin/head.ts';
import { shelfSource } from '../builtin/shelf.ts';
import { campfireSource } from '../builtin/campfire.ts';
import { vaultSource } from '../builtin/vault.ts';
import { enchantingTableBookSource, lecternBookSource } from '../builtin/book.ts';
import { fluidSource, portalSource } from '../fluids/source.ts';

/** Everything a per-cell source may look at for one cell. */
export interface CellContext {
  readonly volume: BlockVolume;
  /** Cell coordinates in the volume. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** `x + z * sizeX + y * sizeX * sizeZ`. */
  readonly index: number;
  /** Schematic coordinates (`volume.origin + cell`), what position-based randomness uses. */
  readonly position: Vec3;
  readonly state: BlockState;
  /** The state `dx, dy, dz` cells away; air outside the volume and in hidden cells. */
  stateAt(dx: number, dy: number, dz: number): BlockState;
  readonly blockEntity: BlockEntity | undefined;
  /** As `stateAt`, as the index into `volume.states` (0, air, outside the volume and in hidden cells). */
  stateIndexAt?(dx: number, dy: number, dz: number): number;
  /**
   * Per state index × 6 sides × `SIDE_WORDS`: the part of each side that hides neighbours' faces
   * (see `coverage.ts`), as the mesher culls with it.
   */
  readonly coverage?: Uint32Array;
}

/** One quad from a per-cell source. */
export interface CellQuad {
  /** 4 corners × (x, y, z) in block units relative to the cell's minimum corner, counter-clockwise seen from the front. */
  readonly positions: ArrayLike<number>;
  /** 4 corners × (u, v) in sprite units (0–1 over the texture, v down). */
  readonly uvs: ArrayLike<number>;
  readonly texture: string;
  readonly layer: Layer;
  /** Directional shade 0–255 (see `SHADE_BYTES`). */
  readonly shade: number;
  /** 0xRRGGBB to multiply by, or -1 for none. */
  readonly color: number;
  /** 0–15. */
  readonly emission: number;
  /**
   * How the mesher lights the quad (it always computes light itself, from the quad's position):
   * - `'cell'` (default): one light value from the quad's own cell, as the game lights block
   *   entities (sky and block light there, raised to `emission`).
   * - `'smooth'`: per-vertex sky and block light as smooth lighting averages it for a model
   *   face lying where this quad lies (the face it points towards, sampled around the cell),
   *   interpolated at each vertex's position; no ambient-occlusion darkening.
   * - `'ao'`: as `'smooth'`, plus ambient-occlusion darkening as for a JSON-model face.
   */
  readonly lighting?: 'cell' | 'smooth' | 'ao';
  /**
   * Set on end portal and end gateway faces: the quad goes to the mesh's portal list
   * (`MeshBuffers.portals`) with this many starfield layers, and its texture, UVs and colour are ignored.
   */
  readonly portal?: number;
}

export interface QuadSink {
  quad(quad: CellQuad): void;
}

/** What one source contributes for a block state. */
export type StatePart =
  /** JSON-style models: baked once per placement, culled against neighbours by the mesher. */
  | { readonly kind: 'model'; readonly models: Extract<BlockModels, { kind: 'block' }> }
  /** Geometry built per cell from its neighbours and block entity (built-in and generated sources). */
  | {
      readonly kind: 'cell';
      /** Every texture `emit` may use, so the atlas has them. */
      readonly textures: readonly string[];
      emit(cell: CellContext, out: QuadSink): void;
    }
  /** A family whose source isn't written yet: draws nothing and is counted in the load report. */
  | { readonly kind: 'not-drawn-yet'; readonly family: string }
  /** Draws nothing on purpose (air, barrier, light, …); not reported. */
  | { readonly kind: 'invisible' }
  /** An Unknown block: drawn as a magenta cube and reported. */
  | { readonly kind: 'unknown' };

export interface SourceResult {
  readonly part: StatePart;
  /** Drawn on top of what earlier sources gave instead of claiming the block. */
  readonly adds?: boolean;
}

export interface GeometrySource {
  readonly name: string;
  /** Called once per distinct block state per load. Undefined: nothing from this source. */
  resolve(state: BlockState): SourceResult | undefined;
  /**
   * Optional, once per load before the atlas is built: the textures this source's cells will draw
   * that exist only at run time (banner pattern stacks, player skins, glyphs), made from the
   * volume's block entities, by synthetic texture ID. An ID must always stand for the same image
   * (atlases are reused across loads by ID and image identity), and every runtime ID `emit` uses
   * for this volume must be in the result.
   */
  prepare?(volume: BlockVolume): RuntimeTextures | Promise<RuntimeTextures | undefined> | undefined;
  /**
   * Optional, used in place of `prepare` when present: the same run-time images, plus asset
   * texture IDs its cells will draw that depend on block-entity data (the items on a shelf),
   * which per-state `textures` can't list.
   */
  prepareTextures?(volume: BlockVolume): Promise<PreparedTextures | undefined>;
}

/** Images made at run time, by texture ID. */
export type RuntimeTextures = ReadonlyMap<string, RgbaImage>;

/** Run-time images plus asset texture IDs (from the asset stack) the atlas must also hold. */
export interface PreparedTextures {
  readonly images?: RuntimeTextures;
  readonly textures?: Iterable<string>;
}

/**
 * Runs every source's `prepare` for a volume and merges what they made. Asset texture IDs named
 * by `prepareTextures` go into `assetTextures` when given.
 */
export async function prepareSources(sources: readonly GeometrySource[], volume: BlockVolume, assetTextures?: Set<string>): Promise<Map<string, RgbaImage>> {
  const results = await Promise.all(
    sources.map(async (source): Promise<PreparedTextures | undefined> => {
      if (source.prepareTextures !== undefined) return source.prepareTextures(volume);
      const images = await source.prepare?.(volume);
      return images === undefined ? undefined : { images };
    }),
  );
  const merged = new Map<string, RgbaImage>();
  for (const result of results) {
    if (result?.images !== undefined) for (const [id, image] of result.images) merged.set(id, image);
    if (assetTextures !== undefined) for (const id of result?.textures ?? []) assetTextures.add(id);
  }
  for (const id of merged.keys()) assetTextures?.delete(id);
  return merged;
}

/** Runs the chain for one state. Empty: nothing claimed it (a block with no geometry of any kind). */
export function resolveParts(sources: readonly GeometrySource[], state: BlockState): StatePart[] {
  const parts: StatePart[] = [];
  let claimed = false;
  for (const source of sources) {
    const result = source.resolve(state);
    if (result === undefined) continue;
    if (result.adds) parts.push(result.part);
    else if (!claimed) {
      parts.push(result.part);
      claimed = true;
    }
  }
  return parts;
}

// ---------------------------------------------------------------------------
// The sources
// ---------------------------------------------------------------------------

/** 1 + 2: JSON models from the asset stack (resource packs over the jar), when they have geometry. */
export function jsonModelSource(resolver: BlockModelResolver): GeometrySource {
  return {
    name: 'json-model',
    resolve(state) {
      const models = resolver.resolve(state);
      if (models.kind !== 'block') return undefined;
      const hasGeometry = models.parts.some((part) => part.some((alt) => alt.model.elements.length > 0));
      return hasGeometry ? { part: { kind: 'model', models } } : undefined;
    },
  };
}

const INVISIBLE = new Set(['air', 'cave_air', 'void_air', 'barrier', 'light', 'structure_void', 'moving_piston']);

/** Blocks the game never draws in the world. */
export function isInvisible(name: string): boolean {
  const path = pathOf(name);
  return path !== undefined && INVISIBLE.has(path);
}

/** Air in all its forms: not a block for counting. */
export function isAir(name: string): boolean {
  return name === 'minecraft:air' || name === 'minecraft:cave_air' || name === 'minecraft:void_air';
}

export function invisibleSource(): GeometrySource {
  return {
    name: 'invisible',
    resolve: (state) => (isInvisible(state.name) ? { part: { kind: 'invisible' } } : undefined),
  };
}

/** 5: the magenta cube, reached only by Unknown blocks. */
export function unknownBlockSource(resolver: BlockModelResolver): GeometrySource {
  return {
    name: 'unknown-block',
    resolve: (state) => (resolver.resolve(state).kind === 'unknown' ? { part: { kind: 'unknown' } } : undefined),
  };
}

/** What a geometry source may be built from. */
export interface SourceContext {
  readonly resolver: BlockModelResolver;
  /** The asset stack (resource packs over the jar): fonts, entity textures, anything a source reads itself. */
  readonly assets: AssetSource;
  readonly tint: TintResolver;
  /** Looks up player skins (network and disk cache, in the main process); absent: default skins only. */
  readonly skins?: SkinFetcher;
}

/** The chain, in its decided order. */
export function defaultSources(context: SourceContext): GeometrySource[] {
  const { resolver } = context;
  return [
    jsonModelSource(resolver),
    // Built-in geometry, one source per family:
    chestSource(context),
    shulkerBoxSource(context),
    bellSource(),
    conduitSource(),
    decoratedPotSource(context),
    copperGolemStatueSource(context),
    signTextSource(context),
    bannerSource(context),
    headSource(context),
    shelfSource(context),
    campfireSource(context),
    vaultSource(context),
    lecternBookSource(),
    enchantingTableBookSource(),
    // Generated geometry:
    fluidSource(context),
    portalSource(),
    invisibleSource(),
    unknownBlockSource(resolver),
  ];
}

function pathOf(name: string): string | undefined {
  return name.startsWith('minecraft:') ? name.slice('minecraft:'.length) : undefined;
}
