/**
 * The Family picker: its tools (search, sort, "has" shape chips, one-block and technical filters,
 * swatches or named tiles, a count), the grouped swatch grid where a click adds or removes a
 * Family, and the detail column for the Family hovered or last clicked.
 *
 * Every Family's swatch is made once, when the listing arrives, and kept: filtering, sorting and
 * switching to named tiles only re-append them into new group boxes, and adding or removing a
 * Family only flips its `on` class. Hovering redraws the detail column alone, and only when the
 * Family under the pointer is another one.
 */

import type { FamilyEntry, FamilyListing } from '../../preload/api.ts';
import type { Shape } from '../../core/catalog/types.ts';
import { h } from '../dom.ts';
import { familyBand, styleSwatch, type FamilyLookup } from '../shared/family.ts';
import { closeInColour } from './closeColour.ts';
import {
  DEFAULT_FILTERS, indexFamilies, isOneBlock, memberMatches, pickFamilies, queryWords, SHAPE_CHIPS, suggestionsFor, type IndexedFamily,
  type OneBlockMode, type PickerFilters, type SortKey, type SwatchSize,
} from './pickerModel.ts';

export interface PickerHost {
  /** The Family is in the Palette being edited. */
  isPicked(id: string): boolean;
  /** Adds the Family to the Palette, or removes it. */
  toggle(id: string): void;
  /** Loads the Family listing again after a failure. */
  retry(): void;
}

type ListingState = { readonly kind: 'loading' } | { readonly kind: 'failed'; readonly message: string } | { readonly kind: 'ready'; readonly version: string };

const SORTS: readonly (readonly [SortKey, string])[] = [['hue', 'Hue'], ['value', 'Value'], ['name', 'Name']];
const SIZES: readonly (readonly [SwatchSize, string, string])[] = [
  ['swatch', 'Swatches', 'Colour only; hover one for its name and blocks'],
  ['tile', 'Named', 'Bigger swatches with the Family name on them'],
];
const ONE_BLOCK: readonly (readonly [OneBlockMode, string])[] = [['all', 'All Families'], ['hide', 'Hide one-block Families'], ['only', 'Only one-block Families']];

export class FamilyPicker {
  readonly element: HTMLElement;
  private filters: PickerFilters = DEFAULT_FILTERS;
  private size: SwatchSize = 'swatch';
  private listing: ListingState = { kind: 'loading' };
  private index: IndexedFamily[] = [];
  private byId = new Map<string, FamilyEntry>();
  private readonly swatches = new Map<string, HTMLButtonElement>();

  // Tools.
  private readonly search = h('input', { type: 'search', placeholder: 'Search Families and blocks (brick, log, moss…)', spellcheck: 'false', 'aria-label': 'Search Families and blocks' });
  private readonly sortButtons = new Map<SortKey, HTMLButtonElement>();
  private readonly shapeButtons = new Map<Shape, HTMLButtonElement>();
  private readonly oneBlockSelect = h('select', { title: 'Families of a single block (no stairs, slabs or other shapes)', 'aria-label': 'One-block Families' });
  private readonly technicalBox = h('input', { type: 'checkbox' });
  private readonly sizeButtons = new Map<SwatchSize, HTMLButtonElement>();
  private readonly count = h('span', { class: 'count pk-count' });

  private readonly grid = h('div', { class: 'pk-grid', tabindex: '-1' });
  private readonly detail = h('aside', { class: 'pk-detail', 'aria-label': 'Family detail', 'aria-live': 'polite' });

  /** The Family under the pointer, and the one last clicked (shown when nothing is hovered). */
  private hovered: string | undefined;
  private focused: string | undefined;
  /** What the detail column shows now, so a hover over the same Family does nothing. */
  private detailKey = '';
  private gridFrame = 0;

  constructor(private readonly host: PickerHost) {
    this.element = h('section', { class: 'picker', 'aria-label': 'Family picker' }, this.tools(), h('div', { class: 'pk-body' }, this.grid, this.detail));

    this.grid.addEventListener('click', (event) => {
      const swatch = (event.target as Element).closest<HTMLElement>('.sw[data-family]');
      if (swatch === null) return;
      const id = swatch.dataset['family']!;
      this.focused = id;
      this.host.toggle(id);
    });
    this.detail.addEventListener('click', (event) => {
      const button = (event.target as Element).closest<HTMLElement>('[data-toggle]');
      if (button !== null) this.host.toggle(button.dataset['toggle']!);
    });
    this.renderGrid();
    this.renderDetail();
  }

  /** The Family listing arrived, failed, or is still loading (undefined). */
  setListing(listing: FamilyListing | undefined): void {
    if (listing === undefined) this.listing = { kind: 'loading' };
    else if (!listing.ok) this.listing = { kind: 'failed', message: listing.message };
    else {
      this.listing = { kind: 'ready', version: listing.version };
      this.index = indexFamilies(listing.families);
      this.byId = new Map(listing.families.map((f) => [f.id, f]));
      this.swatches.clear();
      for (const f of listing.families) this.swatches.set(f.id, this.makeSwatch(f));
    }
    this.renderGrid();
    this.renderDetail(true);
  }

  get lookup(): FamilyLookup {
    return (id) => this.byId.get(id);
  }

  /** The Palette being edited changed: these Families (or all, when not given) may have been added or removed. */
  picksChanged(ids?: readonly string[]): void {
    for (const id of ids ?? this.swatches.keys()) this.swatches.get(id)?.classList.toggle('on', this.host.isPicked(id));
    this.renderDetail(true);
  }

  /** The pointer is over this Family (anywhere in the area); undefined: over nothing that shows one. */
  hover(id: string | undefined): void {
    if (id === this.hovered) return;
    this.hovered = id;
    this.renderDetail();
  }

  /** Shows this Family in the detail column until another is clicked (a click on the Palette strip). */
  focus(id: string): void {
    this.focused = id;
    this.renderDetail();
  }

  focusSearch(): void {
    this.search.focus();
  }

  // --- Tools -----------------------------------------------------------------------------------

  private tools(): HTMLElement {
    this.search.addEventListener('input', () => this.setFilters({ query: this.search.value }));
    this.search.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.search.value !== '') {
        event.stopPropagation();
        this.search.value = '';
        this.setFilters({ query: '' });
      }
    });

    const sort = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Sort', title: 'Sort' });
    for (const [key, label] of SORTS) {
      const button = h('button', { type: 'button', 'aria-pressed': String(key === this.filters.sort) }, label);
      button.addEventListener('click', () => this.setFilters({ sort: key }));
      this.sortButtons.set(key, button);
      sort.append(button);
    }

    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Has shape', title: 'Only Families that have every shape chosen' }, h('span', { class: 'dim' }, 'has'));
    for (const shape of SHAPE_CHIPS) {
      const button = h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false' }, shape);
      button.addEventListener('click', () => {
        const shapes = this.filters.shapes.includes(shape) ? this.filters.shapes.filter((s) => s !== shape) : [...this.filters.shapes, shape];
        this.setFilters({ shapes });
      });
      this.shapeButtons.set(shape, button);
      chips.append(button);
    }

    for (const [value, label] of ONE_BLOCK) this.oneBlockSelect.append(h('option', { value, selected: value === this.filters.oneBlock }, label));
    this.oneBlockSelect.addEventListener('change', () => this.setFilters({ oneBlock: this.oneBlockSelect.value as OneBlockMode }));

    this.technicalBox.checked = this.filters.technical;
    this.technicalBox.addEventListener('change', () => this.setFilters({ technical: this.technicalBox.checked }));
    const technical = h('label', { class: 'check', title: 'Air, barrier, light, structure blocks, fluids, fire, portals, command blocks, spawners' }, this.technicalBox, 'technical');

    const size = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Swatch size' });
    for (const [key, label, title] of SIZES) {
      const button = h('button', { type: 'button', title, 'aria-pressed': String(key === this.size) }, label);
      button.addEventListener('click', () => this.setSize(key));
      this.sizeButtons.set(key, button);
      size.append(button);
    }

    return h('div', { class: 'pk-tools' }, this.search, sort, chips, this.oneBlockSelect, technical, size, this.count);
  }

  private setFilters(change: Partial<PickerFilters>): void {
    this.filters = { ...this.filters, ...change };
    for (const [key, button] of this.sortButtons) button.setAttribute('aria-pressed', String(key === this.filters.sort));
    for (const [shape, button] of this.shapeButtons) button.setAttribute('aria-pressed', String(this.filters.shapes.includes(shape)));
    // Typing redraws at most once a frame.
    if (change.query !== undefined && Object.keys(change).length === 1) {
      if (this.gridFrame === 0) {
        this.gridFrame = requestAnimationFrame(() => {
          this.gridFrame = 0;
          this.renderGrid();
          this.renderDetail(true);
        });
      }
      return;
    }
    this.renderGrid();
    this.renderDetail(true);
  }

  private setSize(size: SwatchSize): void {
    this.size = size;
    for (const [key, button] of this.sizeButtons) button.setAttribute('aria-pressed', String(key === size));
    this.grid.classList.toggle('tiles', size === 'tile');
  }

  // --- Grid ------------------------------------------------------------------------------------

  private makeSwatch(family: FamilyEntry): HTMLButtonElement {
    const one = isOneBlock(family);
    const swatch = h('button', {
      type: 'button',
      class: one ? 'sw one' : 'sw',
      'data-family': family.id,
      title: one ? family.name : `${family.name} · ${family.members.length} blocks`,
      'aria-label': family.name,
    });
    styleSwatch(swatch, family);
    swatch.append(h('b', {}, family.name));
    const band = familyBand(family);
    if (band !== '') {
      const bar = h('i', {});
      bar.style.background = band;
      swatch.append(bar);
    }
    if (this.host.isPicked(family.id)) swatch.classList.add('on');
    return swatch;
  }

  private renderGrid(): void {
    const scroll = this.grid.scrollTop;
    if (this.listing.kind === 'loading') {
      this.count.textContent = '';
      this.grid.replaceChildren(h('p', { class: 'pk-empty' }, 'Loading the Families…'));
      return;
    }
    if (this.listing.kind === 'failed') {
      this.count.textContent = '';
      const retry = h('button', { type: 'button', class: 'small' }, 'Try again');
      retry.addEventListener('click', () => this.host.retry());
      this.grid.replaceChildren(
        h('div', { class: 'pk-empty' }, h('p', {}, 'The Families can’t be listed: ', h('span', { class: 'pk-error' }, this.listing.message)), h('p', {}, 'The picker needs the client jar of the Target version (see Settings or the status bar). Saved Palettes still open and save.'), retry),
      );
      return;
    }
    const { groups, shown } = pickFamilies(this.index, this.filters);
    this.count.textContent = `${shown} of ${this.index.length}`;
    if (groups.length === 0) {
      const clear = h('button', { type: 'button', class: 'small' }, 'Clear search and filters');
      clear.addEventListener('click', () => this.clearFilters());
      this.grid.replaceChildren(h('div', { class: 'pk-empty' }, h('p', {}, 'No Family matches.'), clear));
      return;
    }
    const boxes = groups.map((group) => {
      const wrap = h('div', { class: 'sw-wrap' });
      for (const f of group.families) wrap.append(this.swatches.get(f.id)!);
      return h(
        'div',
        { class: 'grp', 'data-group': group.key },
        group.label === '' ? undefined : h('div', { class: 'grp-h' }, h('span', { class: 'cap' }, group.label), h('span', { class: 'count' }, String(group.families.length))),
        wrap,
      );
    });
    this.grid.replaceChildren(...boxes);
    // A search or filter keeps the place only when it still makes sense: typing goes back to the top.
    this.grid.scrollTop = this.filters.query === '' ? scroll : 0;
  }

  private clearFilters(): void {
    this.search.value = '';
    this.oneBlockSelect.value = DEFAULT_FILTERS.oneBlock;
    this.setFilters({ query: '', shapes: [], oneBlock: DEFAULT_FILTERS.oneBlock });
  }

  // --- Detail ----------------------------------------------------------------------------------

  /** Redraws the detail column when what it shows changed (or always, with `force`). */
  private renderDetail(force = false): void {
    const id = this.hovered ?? this.focused;
    const key = `${this.listing.kind}|${id ?? ''}|${id !== undefined && this.host.isPicked(id)}|${this.filters.query}|${this.filters.technical}`;
    if (!force && key === this.detailKey) return;
    this.detailKey = key;
    this.detail.replaceChildren(...this.detailBody(id));
  }

  private detailBody(id: string | undefined): (Node | string)[] {
    if (this.listing.kind === 'loading') return [h('p', { class: 'dim' }, 'Loading the Families…')];
    if (id === undefined) return [h('p', { class: 'dim' }, 'Hover a swatch to see the blocks in its Family. Click to add it to the Palette or take it out.')];
    const family = this.byId.get(id);
    if (family === undefined) return this.unknownBody(id);
    const picked = this.host.isPicked(id);
    const words = queryWords(this.filters.query);
    const values = family.members.map((m) => m.value);
    const low = Math.min(...values);
    const high = Math.max(...values);

    const hero = h('div', { class: 'fd-hero' });
    hero.style.background = family.color;
    const band = familyBand(family);
    if (band !== '') {
      const bar = h('i', {});
      bar.style.background = band;
      hero.append(bar);
    }

    const members = family.members.map((m) => {
      const chip = h('span', { class: 'c' });
      chip.style.background = m.color;
      return h('div', { class: memberMatches(m.name, words) ? 'mem hit' : 'mem', title: `${m.id} · value ${m.value.toFixed(1)}` }, chip, h('span', { class: 'n' }, m.name), h('span', { class: 's' }, m.shape.replaceAll('_', ' ')));
    });

    const candidates = this.index.filter((e) => this.filters.technical || !e.technical).map((e) => e.family);
    const near = closeInColour(family, candidates).map((f) => this.miniSwatch(f));

    return [
      hero,
      h('div', { class: 'fd-name' }, family.name),
      h('div', { class: 'fd-id' }, family.id),
      h('div', { class: 'fd-act' }, h('button', { type: 'button', class: picked ? 'small' : 'small primary', 'data-toggle': id }, picked ? 'Remove from Palette' : 'Add to Palette')),
      h(
        'dl',
        { class: 'fd-props' },
        h('dt', {}, 'Value'),
        h('dd', {}, family.value.toFixed(1), family.members.length > 1 ? h('span', { class: 'dim' }, ` (blocks ${low.toFixed(0)}–${high.toFixed(0)})`) : undefined),
        h('dt', {}, 'Hue'),
        h('dd', {}, `${family.hue.toFixed(0)}°`, family.chroma < 9 ? h('span', { class: 'dim' }, ' (grey: hue hardly shows)') : undefined),
        h('dt', {}, 'Chroma'),
        h('dd', {}, family.chroma.toFixed(1)),
        h('dt', {}, 'Shapes'),
        h('dd', {}, family.shapes.map((s) => s.replaceAll('_', ' ')).join(', ')),
      ),
      h('div', { class: 'cap fd-sec' }, family.members.length === 1 ? '1 block' : `${family.members.length} blocks, darkest first`),
      h('div', { class: 'fd-members' }, ...members),
      h('div', { class: 'cap fd-sec' }, 'Close in colour'),
      h('div', { class: 'similar' }, ...near),
    ];
  }

  private unknownBody(id: string): (Node | string)[] {
    const version = this.listing.kind === 'ready' ? this.listing.version : '';
    const body: (Node | string)[] = [
      h('div', { class: 'fd-hero unknown' }),
      h('div', { class: 'fd-name' }, id),
      h('p', {}, `This Palette names ${id}, which is not a Family of Target version ${version}: a typo, or a Family from another version. It stays in the Palette, and is saved with it, until you remove it.`),
    ];
    if (this.host.isPicked(id)) body.push(h('div', { class: 'fd-act' }, h('button', { type: 'button', class: 'small', 'data-toggle': id }, 'Remove from Palette')));
    const maybe = suggestionsFor(id, this.index);
    if (maybe.length > 0) body.push(h('div', { class: 'cap fd-sec' }, 'Did you mean'), h('div', { class: 'similar named' }, ...maybe.map((f) => this.miniSwatch(f, true))));
    return body;
  }

  /** A small swatch in the detail column; a click adds or removes it (hovering it leaves the detail as it is). */
  private miniSwatch(family: FamilyEntry, named = false): HTMLElement {
    const one = isOneBlock(family);
    const swatch = h('button', {
      type: 'button',
      class: `sw${one ? ' one' : ''}${this.host.isPicked(family.id) ? ' on' : ''}`,
      'data-toggle': family.id,
      title: `${family.name}${this.host.isPicked(family.id) ? ' (in the Palette: click to remove)' : ': click to add'}`,
      'aria-label': family.name,
    });
    styleSwatch(swatch, family);
    if (named) swatch.append(h('b', {}, family.name));
    const band = familyBand(family);
    if (band !== '') {
      const bar = h('i', {});
      bar.style.background = band;
      swatch.append(bar);
    }
    return swatch;
  }
}
