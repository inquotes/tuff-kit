/**
 * Before meshing: run the geometry-source chain for every distinct state of a volume, count what
 * will and won't be drawn, and list the textures the atlas needs.
 */

import type { BlockModelResolver } from '../blockstates/BlockModelResolver.ts';
import { MISSING_TEXTURE } from '../models/index.ts';
import type { BlockVolume } from '../types.ts';
import { isAir, resolveParts, type GeometrySource, type StatePart } from './sources.ts';

export interface CountedName {
  readonly name: string;
  readonly count: number;
}

export interface StatePlan {
  /** Parts per state index of the volume. */
  readonly parts: readonly (readonly StatePart[])[];
  /** Every texture ID the parts can draw. */
  readonly textures: ReadonlySet<string>;
  /** Cells per state index. */
  readonly cellCounts: Uint32Array;
  /** Non-air blocks (air, cave_air and void_air don't count). */
  readonly blockCount: number;
  /** Unknown blocks by name, most first. */
  readonly unknownBlocks: readonly CountedName[];
  /** Families not drawn yet by family name, most first. */
  readonly notDrawnYet: readonly CountedName[];
  /** Known blocks that no source draws and that aren't invisible on purpose. */
  readonly noGeometry: readonly CountedName[];
  /** Blockstate and model problems by block name. */
  readonly problems: readonly { readonly block: string; readonly problems: readonly string[] }[];
}

export function planStates(volume: BlockVolume, sources: readonly GeometrySource[], resolver: BlockModelResolver): StatePlan {
  const n = volume.states.length;
  const cellCounts = new Uint32Array(n);
  const { cells } = volume;
  for (let i = 0; i < cells.length; i++) cellCounts[cells[i]!]!++;

  const parts: StatePart[][] = [];
  const textures = new Set<string>();
  const unknown = new Map<string, number>();
  const notDrawn = new Map<string, number>();
  const noGeometry = new Map<string, number>();
  const problems = new Map<string, Set<string>>();
  let blockCount = 0;
  const add = (map: Map<string, number>, key: string, count: number) => map.set(key, (map.get(key) ?? 0) + count);

  for (let s = 0; s < n; s++) {
    const state = volume.states[s]!;
    const count = cellCounts[s]!;
    if (count === 0 && s !== 0) {
      parts.push([]);
      continue;
    }
    if (!isAir(state.name)) blockCount += count;
    const stateParts = resolveParts(sources, state);
    parts.push(stateParts);
    if (stateParts.length === 0 && !isAir(state.name)) add(noGeometry, state.name, count);
    for (const part of stateParts) {
      switch (part.kind) {
        case 'model':
          for (const alternatives of part.models.parts) {
            for (const { model } of alternatives) {
              for (const element of model.elements) for (const face of Object.values(element.faces)) textures.add(face.texture);
            }
          }
          break;
        case 'cell':
          for (const id of part.textures) textures.add(id);
          break;
        case 'unknown':
          textures.add(MISSING_TEXTURE);
          add(unknown, state.name, count);
          break;
        case 'not-drawn-yet':
          add(notDrawn, part.family, count);
          break;
        case 'invisible':
          break;
      }
    }
    const resolved = resolver.resolve(state);
    if (resolved.kind === 'block' && resolved.problems.length > 0) {
      let set = problems.get(state.name);
      if (set === undefined) problems.set(state.name, (set = new Set()));
      for (const p of resolved.problems) set.add(p);
    }
  }

  return {
    parts,
    textures,
    cellCounts,
    blockCount,
    unknownBlocks: sorted(unknown),
    notDrawnYet: sorted(notDrawn),
    noGeometry: sorted(noGeometry),
    problems: [...problems].map(([block, set]) => ({ block, problems: [...set] })),
  };
}

function sorted(map: Map<string, number>): CountedName[] {
  return [...map].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
