/**
 * The Palette strip: a Palette's Families as swatches, darkest to lightest. The full strip names
 * each Family and shows its band; `mini` is a row of small colour chips for lists and summaries.
 *
 *   paletteStrip(palette.families, (id) => store.family(id))
 *   paletteStrip(ids, lookup, { mini: true })
 *   paletteStrip(ids, lookup, { onRemove: (id) => … })   // a ✕ on each swatch, shown on hover
 *
 * Each swatch carries `data-family="<id>"`, so an area can listen for clicks or hovers on the
 * strip itself. Ids the lookup doesn't know are drawn hatched and last. Until the Family listing
 * has loaded (`store.loadFamilies()`), every id is unknown: draw again on the store's `families`
 * update.
 */

import { h } from '../dom.ts';
import { familyBand, sortByValue, styleSwatch, type FamilyLookup } from './family.ts';
import './paletteStrip.css';

export interface PaletteStripOptions {
  /** Small chips without names or bands. */
  readonly mini?: boolean;
  /** Shows a remove button on each swatch. */
  readonly onRemove?: (id: string) => void;
  /** Text for a Palette with no Families (full strip only). */
  readonly emptyText?: string;
}

export function paletteStrip(ids: readonly string[], lookup: FamilyLookup, options: PaletteStripOptions = {}): HTMLElement {
  const mini = options.mini === true;
  const strip = h('div', { class: mini ? 'palette-strip mini' : 'palette-strip' });
  if (ids.length === 0) {
    strip.classList.add('empty');
    if (!mini) strip.textContent = options.emptyText ?? 'No Families yet';
    return strip;
  }
  for (const id of sortByValue(ids, lookup)) {
    const family = lookup(id);
    const swatch = h('div', { class: 'swatch', 'data-family': id });
    if (family === undefined) {
      swatch.classList.add('unknown');
      swatch.title = `${id}: not a Family of this Target version`;
      if (!mini) swatch.append(h('b', {}, id), h('i', { class: 'band' }));
    } else {
      styleSwatch(swatch, family);
      swatch.title = `${family.name} · value ${Math.round(family.value)}`;
      if (!mini) {
        swatch.append(h('b', {}, family.name));
        // Every full swatch has the band's row, so names line up; it is coloured when the Family varies.
        const bar = h('i', { class: 'band' });
        const band = familyBand(family);
        if (band !== '') bar.style.background = band;
        swatch.append(bar);
      }
    }
    if (options.onRemove !== undefined && !mini) {
      const remove = h('button', { type: 'button', class: 'remove', title: `Remove ${family?.name ?? id}`, 'aria-label': `Remove ${family?.name ?? id}` }, '✕');
      const onRemove = options.onRemove;
      remove.addEventListener('click', (event) => {
        event.stopPropagation();
        onRemove(id);
      });
      swatch.append(remove);
    }
    strip.append(swatch);
  }
  return strip;
}
