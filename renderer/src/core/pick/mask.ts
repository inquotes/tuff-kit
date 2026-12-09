/**
 * Visibility masks: which cells to hide, from layer bounds and hidden Regions. One byte per volume
 * cell, non-zero = hidden, in `BlockVolume.cells` order; the mesher draws nothing there and
 * treats the cell as air for its neighbours, and picking skips it.
 */

import { isAir, isInvisible } from '../mesh/sources.ts';
import { NO_REGION, type BlockVolume } from '../types.ts';

export interface MaskSettings {
  /** Lowest visible layer, as a volume cell y (0 = the bottom layer). */
  readonly minY: number;
  /** Highest visible layer, as a volume cell y, inclusive. */
  readonly maxY: number;
  /** Indices into `BlockVolume.regionNames` of the hidden Regions. */
  readonly hiddenRegions: ReadonlySet<number>;
}

/** Everything visible. */
export function fullMaskSettings(volume: Pick<BlockVolume, 'size'>): MaskSettings {
  return { minY: 0, maxY: volume.size[1] - 1, hiddenRegions: new Set() };
}

/** Whether the settings hide nothing at all. */
export function hidesNothing(volume: Pick<BlockVolume, 'size'>, settings: MaskSettings): boolean {
  return settings.minY <= 0 && settings.maxY >= volume.size[1] - 1 && settings.hiddenRegions.size === 0;
}

/** The mask for these settings, or undefined when nothing is hidden (mesh without a mask). */
export function buildMask(volume: Pick<BlockVolume, 'size' | 'regionOf'>, settings: MaskSettings): Uint8Array | undefined {
  if (hidesNothing(volume, settings)) return undefined;
  const [sx, sy, sz] = volume.size;
  const layer = sx * sz;
  const mask = new Uint8Array(layer * sy);
  const minY = Math.max(0, Math.min(sy, Math.floor(settings.minY)));
  const maxY = Math.max(-1, Math.min(sy - 1, Math.floor(settings.maxY)));
  // Layers outside the bounds.
  mask.fill(1, 0, minY * layer);
  mask.fill(1, (maxY + 1) * layer);
  if (settings.hiddenRegions.size > 0) {
    const hidden = new Uint8Array(NO_REGION + 1);
    for (const r of settings.hiddenRegions) hidden[r] = 1;
    const { regionOf } = volume;
    for (let i = minY * layer, end = (maxY + 1) * layer; i < end; i++) if (hidden[regionOf[i]!] === 1) mask[i] = 1;
  }
  return mask;
}

/** Clamps layer bounds into the volume and keeps min ≤ max, moving the other bound if needed. */
export function clampLayers(sizeY: number, minY: number, maxY: number, moved: 'min' | 'max'): { minY: number; maxY: number } {
  const top = Math.max(0, sizeY - 1);
  let lo = Math.max(0, Math.min(top, Math.round(minY)));
  let hi = Math.max(0, Math.min(top, Math.round(maxY)));
  if (lo > hi) {
    if (moved === 'min') hi = lo;
    else lo = hi;
  }
  return { minY: lo, maxY: hi };
}

/** Non-air blocks per Region (by index into `regionNames`), as the merged volume holds them. */
export function regionBlockCounts(volume: Pick<BlockVolume, 'cells' | 'states' | 'regionOf' | 'regionNames'>): number[] {
  const counts = new Array<number>(volume.regionNames.length).fill(0);
  const air = volume.states.map((s) => isAir(s.name));
  const { cells, regionOf } = volume;
  for (let i = 0; i < cells.length; i++) {
    const r = regionOf[i]!;
    if (r !== NO_REGION && !air[cells[i]!]) counts[r]! += 1;
  }
  return counts;
}

/** A cell holding a block the game never draws (air excluded). */
export interface InvisibleCell {
  readonly index: number;
  readonly cell: readonly [number, number, number];
  /** Block ID, e.g. `minecraft:barrier`. */
  readonly name: string;
}

/** Every invisible block (barrier, light, structure void…) that the mask leaves visible. Air never counts. */
export function invisibleCells(volume: Pick<BlockVolume, 'size' | 'cells' | 'states'>, hidden?: Uint8Array): InvisibleCell[] {
  const invisible = volume.states.map((s) => !isAir(s.name) && isInvisible(s.name));
  if (!invisible.includes(true)) return [];
  const [sx, , sz] = volume.size;
  const out: InvisibleCell[] = [];
  const { cells } = volume;
  for (let i = 0; i < cells.length; i++) {
    const s = cells[i]!;
    if (!invisible[s] || (hidden !== undefined && hidden[i] !== 0)) continue;
    const y = Math.floor(i / (sx * sz));
    const rest = i - y * sx * sz;
    const z = Math.floor(rest / sx);
    out.push({ index: i, cell: [rest - z * sx, y, z], name: volume.states[s]!.name });
  }
  return out;
}
