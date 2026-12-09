/**
 * Before meshing: draw every entity of a volume once (quads in volume coordinates), count them
 * for the load report and list the textures the atlas needs. The mesher re-emits the result on
 * every mesh (`VolumeMesherOptions.entities`).
 */

import type { RgbaImage } from '../atlas/png.ts';
import type { FreeQuads } from '../mesh/mesher.ts';
import type { BlockState, BlockVolume, Entity } from '../types.ts';
import type { EntityDrawing, EntityScene, EntitySource, RuntimeImages } from './types.ts';

export interface CountedName {
  readonly name: string;
  readonly count: number;
}

export interface EntityReport {
  /** Entities in the Schematic. */
  readonly total: number;
  /** Entities per type (namespaced ID), most first. */
  readonly byType: readonly CountedName[];
  /** Types drawn as labelled placeholder boxes, most first. */
  readonly placeholders: readonly CountedName[];
  /** Types drawn without some of what the game shows, with what is missing. */
  readonly partial: readonly { readonly name: string; readonly missing: readonly string[] }[];
  /** Entities that could not be drawn (drawn as placeholders instead), one line per type. */
  readonly problems: readonly string[];
}

export interface EntityPlan {
  readonly meshes: readonly FreeQuads[];
  /** Every texture the quads use (run-time ones included). */
  readonly textures: ReadonlySet<string>;
  /** Run-time images (glyphs, placeholder textures) by texture ID. */
  readonly images: ReadonlyMap<string, RgbaImage>;
  readonly report: EntityReport;
}

const AIR: BlockState = { name: 'minecraft:air', properties: {} };

/**
 * Runs each entity through `sources` (first that draws it wins); `fallback` draws what none does
 * (and what failed) as a placeholder.
 */
export function planEntities(
  volume: BlockVolume,
  sources: readonly EntitySource[],
  fallback: EntitySource,
  itemImages?: ReadonlyMap<string, RgbaImage>,
): EntityPlan {
  const images = new Map<string, RgbaImage>();
  const runtime: RuntimeImages = {
    add(id, image) {
      if (!images.has(id)) images.set(id, image());
    },
  };
  const [sx, sy, sz] = volume.size;
  const scene: EntityScene = {
    volume,
    images: runtime,
    stateAt(x, y, z) {
      if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) return AIR;
      return volume.states[volume.cells[x + z * sx + y * sx * sz]!]!;
    },
  };

  const meshes: FreeQuads[] = [];
  const textures = new Set<string>();
  const byType = new Map<string, number>();
  const placeholders = new Map<string, number>();
  const partial = new Map<string, Set<string>>();
  const problems = new Map<string, string>();
  const add = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);

  for (const entity of volume.entities) {
    add(byType, entity.id);
    let drawing: EntityDrawing | undefined;
    try {
      for (const source of sources) {
        drawing = source.draw(entity, scene);
        if (drawing !== undefined) break;
      }
    } catch (error) {
      if (!problems.has(entity.id)) problems.set(entity.id, `${entity.id}: ${error instanceof Error ? error.message : String(error)}`);
      drawing = undefined;
    }
    drawing ??= fallback.draw(entity, scene);
    if (drawing === undefined || drawing.kind === 'invisible') continue;
    if (drawing.kind === 'placeholder') add(placeholders, entity.id);
    if (drawing.kind === 'drawn' && drawing.missing !== undefined && drawing.missing.length > 0) {
      let set = partial.get(entity.id);
      if (set === undefined) partial.set(entity.id, (set = new Set()));
      for (const m of drawing.missing) set.add(m);
    }
    const hiddenBy = cellIndex(volume, entity);
    for (const piece of drawing.pieces) {
      if (piece.quads.length === 0) continue;
      for (const q of piece.quads) textures.add(q.texture);
      meshes.push({
        hiddenBy,
        lightCell: [Math.floor(piece.lightAt[0]), Math.floor(piece.lightAt[1]), Math.floor(piece.lightAt[2])],
        ...(piece.light !== undefined && { light: piece.light }),
        ...(piece.minBlockLight !== undefined && { minBlockLight: piece.minBlockLight }),
        quads: piece.quads,
      });
    }
  }
  // Item textures made at run time (skins, patterns): only those the quads use.
  if (itemImages !== undefined) for (const [id, image] of itemImages) if (textures.has(id) && !images.has(id)) images.set(id, image);
  for (const id of images.keys()) textures.add(id);

  return {
    meshes,
    textures,
    images,
    report: {
      total: volume.entities.length,
      byType: sorted(byType),
      placeholders: sorted(placeholders),
      partial: [...partial].map(([name, set]) => ({ name, missing: [...set] })),
      problems: [...problems.values()],
    },
  };
}

/** The volume cell holding the entity's position (clamped into the volume): hiding it hides the entity. */
export function cellIndex(volume: BlockVolume, entity: Pick<Entity, 'pos'>): number {
  const [sx, sy, sz] = volume.size;
  if (sx === 0 || sy === 0 || sz === 0) return -1;
  const clamp = (v: number, size: number) => Math.min(size - 1, Math.max(0, Math.floor(v)));
  return clamp(entity.pos[0], sx) + clamp(entity.pos[2], sz) * sx + clamp(entity.pos[1], sy) * sx * sz;
}

function sorted(map: Map<string, number>): CountedName[] {
  return [...map].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
