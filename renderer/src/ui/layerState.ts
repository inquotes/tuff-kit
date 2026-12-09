/**
 * What the Layers and Regions sections hide, as a pure state: layer bounds, single-layer mode and
 * hidden Regions. Every change goes through here, so the two bounds and the mode can't disagree:
 * in single-layer mode the bounds are always equal.
 */

import { clampLayers, fullMaskSettings, type MaskSettings } from '../core/pick/index.ts';

export interface LayerState {
  readonly settings: MaskSettings;
  readonly single: boolean;
  /** The bounds before single-layer mode was turned on; its bottom comes back when it is turned off. */
  readonly beforeSingle?: { readonly minY: number; readonly maxY: number };
}

/** Everything visible. */
export function initialLayerState(sizeY: number): LayerState {
  return { settings: fullMaskSettings({ size: [1, sizeY, 1] }), single: false };
}

/** New bounds; `moved` says which one the user moved (it wins when they cross, and is the one layer in single-layer mode). */
export function setLayers(state: LayerState, sizeY: number, minY: number, maxY: number, moved: 'min' | 'max'): LayerState {
  let bounds = clampLayers(sizeY, minY, maxY, moved);
  if (state.single) bounds = moved === 'max' ? { minY: bounds.maxY, maxY: bounds.maxY } : { minY: bounds.minY, maxY: bounds.minY };
  return { ...state, settings: { ...state.settings, ...bounds } };
}

export function stepTop(state: LayerState, sizeY: number, delta: number): LayerState {
  return setLayers(state, sizeY, state.settings.minY, state.settings.maxY + delta, 'max');
}

export function stepBottom(state: LayerState, sizeY: number, delta: number): LayerState {
  return setLayers(state, sizeY, state.settings.minY + delta, state.settings.maxY, 'min');
}

/** Shows layers up to volume y `y` (from the bottom bound up), or only that layer in single-layer mode. */
export function cutAt(state: LayerState, sizeY: number, y: number): LayerState {
  return setLayers(state, sizeY, state.single ? y : Math.min(state.settings.minY, y), y, 'max');
}

/**
 * Single-layer mode on: the top layer shown becomes the one layer. Off: the bottom bound goes back
 * to where it was before (never above the layer shown), so the bounds match the unticked box.
 */
export function setSingle(state: LayerState, sizeY: number, single: boolean): LayerState {
  if (single === state.single) return state;
  const { minY, maxY } = state.settings;
  if (single) {
    return setLayers({ ...state, single: true, beforeSingle: { minY, maxY } }, sizeY, maxY, maxY, 'max');
  }
  const bottom = Math.min(state.beforeSingle?.minY ?? 0, maxY);
  const { beforeSingle: _dropped, ...rest } = state;
  return setLayers({ ...rest, single: false }, sizeY, bottom, maxY, 'max');
}

export function setRegionHidden(state: LayerState, region: number, hidden: boolean): LayerState {
  const regions = new Set(state.settings.hiddenRegions);
  if (hidden) regions.add(region);
  else regions.delete(region);
  return { ...state, settings: { ...state.settings, hiddenRegions: regions } };
}

export function sameSettings(a: MaskSettings, b: MaskSettings | undefined): boolean {
  if (b === undefined || a.minY !== b.minY || a.maxY !== b.maxY || a.hiddenRegions.size !== b.hiddenRegions.size) return false;
  for (const r of a.hiddenRegions) if (!b.hiddenRegions.has(r)) return false;
  return true;
}

/**
 * Runs `work` with the latest value, at most once per `schedule` callback: requests made while
 * one is pending only replace the value, so a burst of slider moves costs one re-mesh, and the
 * re-mesh always uses the newest settings (never an older one after a newer one).
 */
export class Latest<T> {
  private value: T | undefined;
  private pending = false;
  /** Bumped by `cancel`, so a callback scheduled before it does nothing. */
  private generation = 0;

  constructor(
    private readonly work: (value: T) => void,
    /** Calls its argument once, later (e.g. after the next paint). */
    private readonly schedule: (run: () => void) => void,
  ) {}

  get idle(): boolean {
    return !this.pending;
  }

  request(value: T): void {
    this.value = value;
    if (this.pending) return;
    this.pending = true;
    const generation = this.generation;
    this.schedule(() => {
      if (generation !== this.generation || !this.pending) return;
      this.pending = false;
      const latest = this.value as T;
      this.value = undefined;
      this.work(latest);
    });
  }

  /** Drops a pending request (a new Schematic replaced the old one). */
  cancel(): void {
    this.generation++;
    this.pending = false;
    this.value = undefined;
  }
}
