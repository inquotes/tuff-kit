import { environmentLimits, grounds, surfaces, type Environment } from '../../core/environment.ts';
import { h } from '../dom.ts';

/** Studio edits either a whole collection or one shot. Gallery edits the
 * same settings before launching the four-view shoot. */
export function environmentControls(read: () => Environment & { terrain?: string },
  edit: (patch: Partial<Environment>) => void) {
  const sync: (() => void)[] = [];
  function choice(key: 'ground' | 'surface', label: string, options: Record<string,string>) {
    const input = h('select', { 'aria-label': label }, ...Object.entries(options).map(([value, text]) => h('option', { value }, text)));
    input.onchange = () => edit({ [key]: input.value });
    sync.push(() => { input.value = read()[key]; });
    return h('label', { class: 'st-choice' }, label, input);
  }
  function slider(key: keyof typeof environmentLimits, title: string) {
    const [min, max] = environmentLimits[key];
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: '1', 'aria-label': title });
    const value = h('output');
    function display() {
      value.value = input.valueAsNumber < 0 ? 'Auto' : input.value + '%';
      input.setAttribute('aria-valuetext', value.value);
    }
    // Avoid rebuilding a collection on every pixel of a drag.
    input.oninput = display;
    input.onchange = () => edit({ [key]: input.valueAsNumber });
    sync.push(() => { input.valueAsNumber = read()[key]; display(); });
    return h('label', { class: 'st-slider' }, h('span', {}, title), value, input);
  }
  const generated = h('div', { class: 'terrain-options' }, choice('ground', 'Ground join', grounds),
    choice('surface', 'Surface', surfaces), slider('relief', 'Terrain height'), slider('vegetation', 'Vegetation'));
  const element = h('details', { class: 'environment-controls' }, h('summary', {}, 'Terrain & water'), generated,
    slider('waterline', 'Waterline'), h('p', {}, 'Waterline is a percentage of Build height. Auto submerges 80% in Open ocean and leaves other locations dry. Use 0% to turn it off.'));
  function refresh() {
    generated.hidden = !!read().terrain;
    for (const update of sync) update();
  }
  return { element, refresh };
}
