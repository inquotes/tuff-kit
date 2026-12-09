/**
 * The parts of loading that outlive one Schematic: the opened jar (as the bottom of the asset
 * stack), the resolvers with their caches, and the most recent atlas with its GPU texture and
 * baked models, reused when the next Schematic needs no texture it lacks.
 */

import type { Texture } from 'three';
import { stackSources, openZip, readJson } from '../../core/assets/index.ts';
import { buildAtlas, type Atlas } from '../../core/atlas/index.ts';
import { BlockModelResolver } from '../../core/blockstates/index.ts';
import { atlasTextures, defaultSources, type BakeCache, type GeometrySource, type RuntimeTextures, type TextureLookup, type TintResolver } from '../../core/mesh/index.ts';
import type { AssetSource } from '../../core/types.ts';
import { createAtlasTexture } from '../../scene/index.ts';
import { createTintResolver } from '../../core/tint/index.ts';
import { createEntityPass, type EntityPass } from '../../core/entities/index.ts';
import { createItemRenderer } from '../../core/items/index.ts';
import type { GameFiles } from './buildContent.ts';

export interface GameAssets {
  readonly jarBytes: Uint8Array;
  /** Resource packs (later) over the jar. */
  readonly source: AssetSource;
  readonly resolver: BlockModelResolver;
  readonly sources: readonly GeometrySource[];
  readonly tint: TintResolver;
  /** `world_version` from the jar's version.json, if readable. */
  readonly dataVersion: number | undefined;
  /** Draws the Schematic's entities (`src/core/entities`). */
  readonly entities: EntityPass;
}

let assets: GameAssets | undefined;

export function gameAssets(files: GameFiles): GameAssets {
  if (assets?.jarBytes === files.jarBytes) return assets;
  const jar = openZip(files.jarBytes, `client jar ${files.targetVersion}`);
  // Resource packs will go in front of the jar here.
  const source = stackSources([jar]);
  const resolver = new BlockModelResolver(source);
  let dataVersion: number | undefined;
  try {
    const version = readJson(source, 'version.json') as { world_version?: unknown } | undefined;
    if (typeof version?.world_version === 'number') dataVersion = version.world_version;
  } catch {
    dataVersion = undefined;
  }
  const tint = createTintResolver(source);
  // Player-head skins come from main (network and disk cache) when the preload script offers them.
  const api = typeof window === 'undefined' ? undefined : (window as Partial<Window>).tuffkit;
  const skins = api?.fetchSkin === undefined ? {} : { skins: api.fetchSkin.bind(api) };
  const context = { resolver, assets: source, tint, ...skins };
  const sources = defaultSources(context);
  // Entities share the block sources' item renderer (one cache, one skin lookup per head).
  const entities = createEntityPass({ ...context, sources, items: createItemRenderer(context) });
  assets = { jarBytes: files.jarBytes, source, resolver, sources, tint, dataVersion, entities };
  return assets;
}

/** An atlas on the GPU, with what baking against it produced. Shared by every content using it. */
export class AtlasEntry {
  readonly lookup: TextureLookup;
  readonly bakeCache: BakeCache = new Map();
  private users = 0;
  private disposed = false;

  constructor(
    readonly source: AssetSource,
    readonly atlas: Atlas,
    readonly texture: Texture,
    /** The run-time images it was built with (banner patterns, skins, glyphs), by texture ID. */
    readonly images: RuntimeTextures = new Map(),
  ) {
    this.lookup = atlasTextures(atlas);
  }

  covers(textures: ReadonlySet<string>, images: RuntimeTextures = new Map()): boolean {
    for (const id of textures) if (!this.atlas.rects.has(id)) return false;
    // A run-time texture must be the very image this atlas holds (a skin may have arrived since).
    for (const [id, image] of images) if (this.images.get(id) !== image) return false;
    return true;
  }

  acquire(): () => void {
    this.users++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.users--;
      if (this.users === 0 && current !== this) this.dispose();
    };
  }

  get idle(): boolean {
    return this.users === 0;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.texture.dispose();
  }
}

let current: AtlasEntry | undefined;

/** The current atlas if it has every texture needed, else a new one for exactly these textures. */
export function atlasFor(source: AssetSource, textures: ReadonlySet<string>, images: RuntimeTextures = new Map()): { entry: AtlasEntry; reused: boolean } {
  if (current !== undefined && current.source === source && current.covers(textures, images)) return { entry: current, reused: true };
  const atlas = buildAtlas(source, textures, { images });
  const entry = new AtlasEntry(source, atlas, createAtlasTexture(atlas), images);
  const previous = current;
  current = entry;
  if (previous?.idle) previous.dispose();
  return { entry, reused: false };
}
