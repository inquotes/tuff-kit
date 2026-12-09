/**
 * The Layers and Regions sections: what is hidden, as layer bounds and hidden Regions, turned into
 * a mask and re-meshed (light included). Re-meshing takes 50–500 ms on the main thread, so changes
 * coalesce: at most one re-mesh is pending, and it always uses the latest settings (never a stale
 * queue). The state itself lives in `layerState.ts`.
 */

import { buildMask, hidesNothing, regionBlockCounts, type MaskSettings } from '../core/pick/index.ts';
import type { BlockVolume } from '../core/types.ts';
import { h } from './dom.ts';
import * as layers from './layerState.ts';

export interface VisibilityHost {
  /** Re-mesh with this mask (undefined: everything visible), then redraw. Synchronous. */
  apply(mask: Uint8Array | undefined, settings: MaskSettings): void;
}

export class Visibility {
  private volume: BlockVolume | undefined;
  private state: layers.LayerState | undefined;
  private applied: MaskSettings | undefined;
  private appliedMask: Uint8Array | undefined;
  private readonly remesh = new layers.Latest<void>(() => this.run(), afterPaint);
  private counts: number[] = [];
  private readonly topInput = h('input', { type: 'range', min: '0', max: '0', step: '1', 'aria-label': 'Highest visible layer' });
  private readonly bottomInput = h('input', { type: 'range', min: '0', max: '0', step: '1', 'aria-label': 'Lowest visible layer' });
  private readonly topValue = h('output', { class: 'layer-value' });
  private readonly bottomValue = h('output', { class: 'layer-value' });
  private readonly singleBox = h('input', { type: 'checkbox' });
  private readonly resetButton = h('button', { type: 'button', class: 'small', title: 'Show every layer and Region (Home)' }, 'Show all');
  private readonly regionList = h('div', { class: 'region-list' });
  /** Last re-mesh time, for the harness and the console. */
  lastRemeshMs = 0;

  constructor(
    private readonly layersSection: HTMLElement,
    private readonly regionsSection: HTMLElement,
    private readonly badge: HTMLElement,
    private readonly host: VisibilityHost,
  ) {
    this.topInput.title = 'Hide everything above this layer (PageUp / PageDown)';
    this.bottomInput.title = 'Hide everything below this layer (Shift+PageUp / Shift+PageDown)';
    this.topInput.addEventListener('input', () => this.change((s, y) => layers.setLayers(s, y, s.settings.minY, Number(this.topInput.value), 'max')));
    this.bottomInput.addEventListener('input', () => this.change((s, y) => layers.setLayers(s, y, Number(this.bottomInput.value), s.settings.maxY, 'min')));
    this.singleBox.addEventListener('change', () => this.change((s, y) => layers.setSingle(s, y, this.singleBox.checked)));
    this.resetButton.addEventListener('click', () => this.reset());
  }

  /** Nothing pending: the mesh on screen matches the settings. */
  get idle(): boolean {
    return this.remesh.idle;
  }

  get current(): MaskSettings | undefined {
    return this.state?.settings;
  }

  /** Whether single-layer mode is on. */
  get single(): boolean {
    return this.state?.single ?? false;
  }

  /** The mask the mesh on screen was built with (undefined when nothing is hidden). */
  mask(): Uint8Array | undefined {
    return this.appliedMask;
  }

  /** A new Schematic: everything visible, controls rebuilt. */
  show(volume: BlockVolume | undefined): void {
    this.volume = volume;
    this.remesh.cancel();
    this.appliedMask = undefined;
    this.singleBox.checked = false;
    if (volume === undefined) {
      this.state = this.applied = undefined;
      this.layersSection.replaceChildren();
      this.regionsSection.replaceChildren();
      this.updateBadge();
      return;
    }
    this.state = layers.initialLayerState(volume.size[1]);
    this.applied = this.state.settings;
    this.counts = regionBlockCounts(volume);
    const top = String(volume.size[1] - 1);
    for (const input of [this.topInput, this.bottomInput]) input.max = top;
    this.layersSection.replaceChildren(
      h('div', { class: 'layer-row' }, h('label', {}, 'Top'), this.topInput, this.topValue),
      h('div', { class: 'layer-row' }, h('label', {}, 'Bottom'), this.bottomInput, this.bottomValue),
      h('div', { class: 'layer-options' }, h('label', { class: 'check', title: 'Show one layer: the bottom follows the top' }, this.singleBox, 'Single layer'), this.resetButton),
    );
    this.buildRegions();
    this.syncControls();
  }

  /** Moves the top bound (or both, for a single layer) by `delta` layers. */
  stepTop(delta: number): void {
    this.change((s, y) => layers.stepTop(s, y, delta));
  }

  stepBottom(delta: number): void {
    this.change((s, y) => layers.stepBottom(s, y, delta));
  }

  /** Shows layers from the bottom bound up to this volume y (only that layer in single-layer mode). */
  cutAt(y: number): void {
    this.change((s, sizeY) => layers.cutAt(s, sizeY, y));
  }

  reset(): void {
    this.change((_s, sizeY) => layers.initialLayerState(sizeY));
  }

  setRegionHidden(region: number, hidden: boolean): void {
    this.change((s) => layers.setRegionHidden(s, region, hidden));
  }

  /** Every change: the new state, the controls showing it, a re-mesh on its way. */
  private change(next: (state: layers.LayerState, sizeY: number) => layers.LayerState): void {
    if (this.volume === undefined || this.state === undefined) return;
    this.state = next(this.state, this.volume.size[1]);
    this.syncControls();
    this.remesh.request();
  }

  private run(): void {
    const volume = this.volume;
    const settings = this.state?.settings;
    if (volume === undefined || settings === undefined || layers.sameSettings(settings, this.applied)) return;
    const start = performance.now();
    const mask = buildMask(volume, settings);
    this.host.apply(mask, settings);
    this.applied = settings;
    this.appliedMask = mask;
    this.lastRemeshMs = performance.now() - start;
    console.info(`tuff-kit: re-meshed for the mask in ${this.lastRemeshMs.toFixed(0)} ms`);
  }

  private syncControls(): void {
    const volume = this.volume;
    const s = this.state?.settings;
    if (volume === undefined || s === undefined) return;
    this.singleBox.checked = this.state!.single;
    const y0 = volume.origin[1];
    this.topInput.value = String(s.maxY);
    this.bottomInput.value = String(s.minY);
    this.topValue.textContent = `Y ${y0 + s.maxY}`;
    this.bottomValue.textContent = `Y ${y0 + s.minY}`;
    this.resetButton.disabled = hidesNothing(volume, s);
    for (const box of this.regionList.querySelectorAll<HTMLInputElement>('input[data-region]')) {
      box.checked = !s.hiddenRegions.has(Number(box.dataset['region']));
    }
    this.updateBadge();
  }

  /** A small note over the viewport while layers are cut, so a cut view is never mistaken for the whole build. */
  private updateBadge(): void {
    const volume = this.volume;
    const s = this.state?.settings;
    if (volume === undefined || s === undefined || hidesNothing(volume, s)) {
      this.badge.hidden = true;
      return;
    }
    const y0 = volume.origin[1];
    const parts: string[] = [];
    if (s.minY === s.maxY) parts.push(`Layer Y ${y0 + s.minY}`);
    else if (s.minY > 0 || s.maxY < volume.size[1] - 1) parts.push(`Layers Y ${y0 + s.minY} – ${y0 + s.maxY}`);
    if (s.hiddenRegions.size > 0) parts.push(`${s.hiddenRegions.size} Region${s.hiddenRegions.size === 1 ? '' : 's'} hidden`);
    this.badge.textContent = parts.join(' · ');
    this.badge.hidden = false;
  }

  private buildRegions(): void {
    const volume = this.volume!;
    this.regionList.replaceChildren(
      ...volume.regionNames.map((name, i) => {
        const box = h('input', { type: 'checkbox', 'data-region': String(i) });
        box.checked = true;
        box.addEventListener('change', () => this.setRegionHidden(i, !box.checked));
        const count = this.counts[i] ?? 0;
        return h(
          'label',
          { class: 'region-row', title: `Show or hide the Region "${name}"` },
          box,
          h('span', { class: 'region-name' }, name),
          h('span', { class: 'count' }, `${count.toLocaleString('en')} block${count === 1 ? '' : 's'}`),
        );
      }),
    );
    this.regionsSection.replaceChildren(this.regionList);
  }
}

/** Lets the slider and labels paint first: after the next frame, or 50 ms if frames are throttled (hidden window). */
function afterPaint(run: () => void): void {
  let ran = false;
  const once = (): void => {
    if (ran) return;
    ran = true;
    setTimeout(run, 0);
  };
  requestAnimationFrame(once);
  setTimeout(once, 50);
}
