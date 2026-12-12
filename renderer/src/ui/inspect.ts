/**
 * Click to identify: a click on the viewport (not the end of a drag) picks the block under the
 * pointer against the volume and the blocks' real shapes, outlines it, and fills the Block
 * section. Also shows invisible blocks as labelled outlines when asked.
 */

import { isAir, isInvisible } from '../core/mesh/index.ts';
import { invisibleCells, pickBlock, summarizeBlockEntity, type ShapeLookup } from '../core/pick/index.ts';
import { NO_REGION, type Vec3 } from '../core/types.ts';
import { createMarkers, createSelectionOutline, disposeOverlay, type MarkerStyle, type Viewer, type WorldBox } from '../scene/index.ts';
import type { BuiltContent } from './content/buildContent.ts';
import { h } from './dom.ts';

/** A press that moves less than this (CSS px) and lasts less than CLICK_MS is a click, not a drag. */
const CLICK_SLOP = 4;
const CLICK_MS = 600;

const INVISIBLE_STYLES: Record<string, MarkerStyle> = {
  'minecraft:barrier': { color: 0xff5a4f, label: 'barrier' },
  'minecraft:light': { color: 0xffd54a, label: 'light' },
  'minecraft:structure_void': { color: 0x55d6ff, label: 'structure void' },
  'minecraft:moving_piston': { color: 0xc38bff, label: 'moving piston' },
};

export function invisibleStyle(name: string): MarkerStyle {
  return INVISIBLE_STYLES[name] ?? { color: 0xffffff, label: name.replace(/^minecraft:/, '') };
}

export interface Selection {
  readonly index: number;
  readonly cell: Vec3;
}

export class Inspector {
  private content: BuiltContent | undefined;
  private shapes: ShapeLookup | undefined;
  private shapesWithInvisible: ShapeLookup | undefined;
  private selection: Selection | undefined;
  private outline: ReturnType<typeof createSelectionOutline> | undefined;
  private markers: ReturnType<typeof createMarkers> | undefined;
  private showInvisible = false;
  private invisibleCount = 0;

  constructor(
    private readonly viewer: Viewer,
    private readonly section: HTMLElement,
    private readonly mask: () => Uint8Array | undefined,
    private readonly actions: { cutAt(y: number): void; onSelect(selection: Selection | undefined): void },
  ) {
    this.listen(viewer.canvas);
    this.render();
  }

  get selected(): Selection | undefined {
    return this.selection;
  }

  get invisibleShown(): boolean {
    return this.showInvisible;
  }

  /** Invisible blocks in the whole Schematic (whatever the mask). */
  get invisibleTotal(): number {
    return this.invisibleCount;
  }

  /** A new Schematic (or none): selection cleared. */
  show(content: BuiltContent | undefined): void {
    this.content = content;
    this.shapes = content?.shapes;
    this.shapesWithInvisible = content?.shapes.withOptions({ invisible: true });
    this.invisibleCount = content === undefined ? 0 : invisibleCells(content.volume).length;
    this.select(undefined);
    this.refreshMarkers();
  }

  /** The mask changed: drop a selection that is now hidden, re-place the markers. */
  maskChanged(): void {
    const mask = this.mask();
    if (this.selection !== undefined && mask !== undefined && mask[this.selection.index] !== 0) this.select(undefined);
    this.refreshMarkers();
  }

  setShowInvisible(show: boolean): void {
    this.showInvisible = show;
    if (!show && this.selection !== undefined && this.isInvisibleCell(this.selection.index)) this.select(undefined);
    this.refreshMarkers();
  }

  /** Picks at a client point; selects what was hit or clears the selection. */
  pickAt(clientX: number, clientY: number): Selection | undefined {
    const content = this.content;
    const shapes = this.showInvisible ? this.shapesWithInvisible : this.shapes;
    if (content === undefined || shapes === undefined) return undefined;
    const ray = this.viewer.rayAt(clientX, clientY);
    const hit = pickBlock({ size: content.volume.size, shapeAt: (i, x, y, z) => shapes.shapeAt(i, x, y, z), hidden: this.mask() }, ray);
    this.select(hit === undefined ? undefined : { index: hit.index, cell: hit.cell });
    return this.selection;
  }

  select(selection: Selection | undefined): void {
    this.selection = selection;
    disposeOverlay(this.outline);
    this.outline = undefined;
    if (selection !== undefined) {
      const shapes = this.showInvisible ? this.shapesWithInvisible : this.shapes;
      const [x, y, z] = selection.cell;
      const shape = shapes?.shapeAt(selection.index, x, y, z);
      const boxes: WorldBox[] = (shape?.boxes ?? [[0, 0, 0, 1, 1, 1]]).map((b) => [x + b[0], y + b[1], z + b[2], x + b[3], y + b[4], z + b[5]]);
      this.outline = createSelectionOutline(boxes);
    }
    this.viewer.setOverlay('selection', this.outline);
    this.render();
    this.actions.onSelect(selection);
  }

  private isInvisibleCell(index: number): boolean {
    const content = this.content;
    if (content === undefined) return false;
    const name = content.volume.states[content.volume.cells[index]!]!.name;
    return isInvisible(name) && !isAir(name);
  }

  private refreshMarkers(): void {
    disposeOverlay(this.markers);
    this.markers = undefined;
    const content = this.content;
    if (content !== undefined && this.showInvisible) {
      const cells = invisibleCells(content.volume, this.mask());
      this.markers = createMarkers(
        cells.map((c) => ({ kind: c.name, box: [c.cell[0], c.cell[1], c.cell[2], c.cell[0] + 1, c.cell[1] + 1, c.cell[2] + 1] })),
        invisibleStyle,
      );
    }
    this.viewer.setOverlay('invisible', this.markers);
  }

  private listen(canvas: HTMLCanvasElement): void {
    let down: { x: number; y: number; time: number; id: number } | undefined;
    canvas.addEventListener('pointerdown', (event) => {
      if (this.viewer.flying) {
        down = undefined;
        if (event.button === 0) {
          const rect = canvas.getBoundingClientRect();
          this.pickAt(rect.left + rect.width / 2, rect.top + rect.height / 2);
        }
        return;
      }
      down = event.button === 0 && !event.ctrlKey && !event.shiftKey && !event.metaKey ? { x: event.clientX, y: event.clientY, time: performance.now(), id: event.pointerId } : undefined;
    });
    canvas.addEventListener('pointermove', (event) => {
      if (down !== undefined && event.pointerId === down.id && Math.hypot(event.clientX - down.x, event.clientY - down.y) > CLICK_SLOP) down = undefined;
    });
    canvas.addEventListener('pointerup', (event) => {
      const press = down;
      down = undefined;
      if (press === undefined || event.pointerId !== press.id || event.button !== 0) return;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_SLOP || performance.now() - press.time > CLICK_MS) return;
      this.pickAt(event.clientX, event.clientY);
    });
    canvas.addEventListener('pointercancel', () => {
      down = undefined;
    });
  }

  /** The Block section. */
  private render(): void {
    const content = this.content;
    const selection = this.selection;
    if (content === undefined) {
      this.section.replaceChildren(h('p', { class: 'hint' }, 'Open a Schematic, then click a block to identify it.'));
      return;
    }
    if (selection === undefined) {
      this.section.replaceChildren(h('p', { class: 'hint' }, 'Click a block to identify it. Esc clears the selection.'));
      return;
    }
    const { volume } = content;
    const state = volume.states[volume.cells[selection.index]!]!;
    const [x, y, z] = selection.cell;
    const position = [volume.origin[0] + x, volume.origin[1] + y, volume.origin[2] + z];
    const regionIndex = volume.regionOf[selection.index]!;
    const region = regionIndex === NO_REGION ? '(none)' : (volume.regionNames[regionIndex] ?? '?');
    const short = state.name.replace(/^minecraft:/, '');
    const rows: [string, string][] = [];
    for (const [key, value] of Object.entries(state.properties)) rows.push([key, value]);

    const entity = volume.blockEntities.get(selection.index);
    const summary = entity === undefined ? [] : summarizeBlockEntity(state.name, entity.nbt);
    const cut = h('button', { type: 'button', class: 'small', title: 'Hide every layer above this block' }, 'Cut layers here');
    cut.addEventListener('click', () => this.actions.cutAt(y));

    this.section.replaceChildren(
      h('div', { class: 'block-title' }, short),
      h('div', { class: 'block-id', title: 'Block ID' }, state.name),
      rows.length === 0
        ? h('p', { class: 'hint' }, 'No block-state properties.')
        : h('dl', { class: 'props' }, ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      h(
        'dl',
        { class: 'props where' },
        h('dt', {}, 'Region'),
        h('dd', {}, region),
        h('dt', {}, 'Position'),
        h('dd', { title: 'Schematic coordinates (x, y, z)' }, position.join(', ')),
      ),
      summary.length === 0
        ? ''
        : h(
            'dl',
            { class: 'props entity' },
            ...summary.flatMap((line) => [h('dt', {}, line.label), h('dd', { class: line.text.includes('\n') ? 'multiline' : undefined }, line.text)]),
          ),
      h('div', { class: 'block-actions' }, cut),
    );
  }
}
