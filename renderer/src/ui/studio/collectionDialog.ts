import { collections, MAX_CANDIDATES, type CollectionPlan } from '../../core/collections.ts';
import { landscapes, lighting, presets, type Photo, type Preset } from '../../core/photo.ts';
import { h } from '../dom.ts';
import type { Modal } from '../modal.ts';
import { button, picker } from './controls.ts';

export const locations = (library: string[]) => ({
  ...landscapes, ...Object.fromEntries(library.map(name => ['file:' + name, 'Library · ' + name])),
});

export const collectionLabels = { pinterest: 'Website & Pinterest · 7 shots', essentials: 'Essentials · 4 shots', mood: 'Mood · 3 shots' };

export function collectionDialog(modal: Modal, scene: Photo, library: string[], initial: CollectionPlan): Promise<CollectionPlan | undefined> {
  const set = picker('Collection', { ...collectionLabels, custom: 'Custom selection' });
  set.value = Object.entries(collections).find(([, shots]) => shots.join() === initial.shots.join())?.[0] ?? 'custom';
  const summary = h('p', { class: 'st-summary', role: 'status' });
  function choices(label: string, options: Record<string, string>, initial: string[]) {
    const group = h('fieldset', {}, h('legend', {}, label));
    const inputs = Object.entries(options).map(([value, text]) => {
      const input = h('input', { type: 'checkbox', value, checked: initial.includes(value) });
      group.append(h('label', {}, input, text));
      return input;
    });
    const values = () => inputs.filter(i => i.checked).map(i => i.value);
    return { group, inputs, values };
  }
  const shots = choices('Shots', presets, initial.shots);
  const places = choices('Locations', locations(library), initial.locations);
  const lights = choices('Lighting', { auto: 'Match each shot', ...Object.fromEntries(Object.keys(lighting).map(n => [n, n])) }, initial.lights);
  const turns = choices('Build faces', { 0: 'South', 90: 'East', 180: 'North', 270: 'West' }, initial.rotations.map(String));
  const count = h('input', { type: 'number', min: '1', max: '100', value: String(initial.variations.length), 'aria-label': 'Variations' });
  const every = button('All locations', () => {
    const all = places.inputs.every(i => i.checked);
    for (const i of places.inputs) i.checked = !all;
    sync();
  }, 'quiet small');
  const body = h('div', { class: 'st-options' }, h('div', {}, set, every), shots.group, places.group, lights.group, turns.group,
    h('label', {}, 'Variations starting at ' + scene.variation, count), summary,
    h('small', {}, 'Match each shot uses the lighting preset designed for that angle.'));
  function sync() {
    const locations = places.values().reduce((n, loc) => n + (loc.startsWith('file:') ? 1 : count.valueAsNumber), 0);
    count.disabled = places.values().every(loc => loc.startsWith('file:'));
    const amount = locations * shots.values().length * lights.values().length * turns.values().length;
    const valid = (count.disabled || (count.value !== '' && count.validity.valid)) && amount >= 1 && amount <= MAX_CANDIDATES;
    summary.textContent = valid ? amount + (amount === 1 ? ' shot' : ' shots') : 'Choose 1 to ' + MAX_CANDIDATES + ' shots.';
    every.textContent = places.inputs.every(i => i.checked) ? 'Clear locations' : 'All locations';
    return valid;
  }
  set.onchange = () => {
    if (set.value !== 'custom') {
      const values: Preset[] = collections[set.value as keyof typeof collections];
      shots.inputs.forEach(i => { i.checked = values.includes(i.value as Preset); });
    }
    sync();
  };
  shots.group.onchange = () => { set.value = 'custom'; };
  lights.group.onchange = e => {
    const input = e.target as HTMLInputElement;
    if (input.checked) for (const i of lights.inputs) {
      if (i !== input && (!Object.hasOwn(lighting, input.value) || !Object.hasOwn(lighting, i.value))) i.checked = false;
    }
    sync();
  };
  body.oninput = sync;
  sync();
  return new Promise(resolve => {
    let plan: CollectionPlan | undefined;
    modal.open({ title: 'Customize collection', body: [body], className: 'st-generate',
      buttons: [{ label: 'Cancel' }, { label: 'Apply collection', primary: true, action: () => {
        if (!sync()) return false;
        plan = { locations: places.values(), shots: shots.values() as Preset[], lights: lights.values() as CollectionPlan['lights'],
          rotations: turns.values().map(Number), variations: Array.from({ length: count.valueAsNumber }, (_, i) => (scene.variation + i) % 100) };
        return true;
      } }], onClose: () => resolve(plan) });
  });
}
