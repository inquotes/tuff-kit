import { landscapes, lighting, limits, presets, presetPhoto, type Photo, type Preset } from '../../core/photo.ts';
import { locationId } from '../../core/collections.ts';
import { h } from '../dom.ts';

export function button(text: string, run: () => void, cls = ''): HTMLButtonElement {
  const el = h('button', { type: 'button', class: cls }, text);
  el.addEventListener('click', run);
  return el;
}

export function picker(label: string, options: Record<string, string>): HTMLSelectElement {
  return h('select', { 'aria-label': label }, ...Object.entries(options).map(([value, text]) => h('option', { value }, text)));
}

type Numeric = keyof typeof limits;
const camera = ['orbit', 'tilt', 'zoom', 'fov', 'panX', 'panY'] as const;
const environment = ['landscape', 'terrain', 'east', 'south', 'rotation', 'variation'] as const;
const light = ['light', 'sun', 'elevation', 'exposure', 'fog', 'warmth'] as const;

export function controls(read: () => Photo, edit: (change: Partial<Photo>) => void, defaults: () => Photo, size: () => import('../../core/types.ts').Vec3) {
  const sync: (() => void)[] = [];
  const preset = picker('Shot preset', { '': 'Free camera', ...presets });
  preset.onchange = () => edit(preset.value ? presetPhoto(preset.value as Preset, size(), read()) : { preset: undefined });
  sync.push(() => { preset.value = read().preset ?? ''; });
  let location: HTMLSelectElement;
  function slider(key: Numeric, label: string, unit = '') {
    const [min, max] = limits[key];
    const input = h('input', { type: 'range', 'aria-label': label, min: String(min), max: String(max), step: '1' });
    const value = h('output');
    input.addEventListener('input', () => edit({ [key]: input.valueAsNumber }));
    sync.push(() => {
      const n = read()[key];
      if (key === 'variation') input.disabled = !!read().terrain;
      input.valueAsNumber = n;
      value.value = (key === 'exposure' ? (n / 10).toFixed(1) : n) + unit;
      input.setAttribute('aria-valuetext', value.value);
    });
    return h('label', { class: 'st-slider' }, h('span', {}, label), value, input);
  }
  function choice(key: 'landscape' | 'rotation' | 'light', label: string, options: Record<string, string>) {
    const input = picker(label, options);
    if (key === 'landscape') location = input;
    input.addEventListener('change', () => {
      if (key === 'light') {
        const light = input.value as Photo['light'];
        edit({ light, ...lighting[light] });
      } else if (key === 'rotation') edit({ rotation: Number(input.value) });
      else edit(input.value.startsWith('file:') ? { terrain: input.value.slice(5), landscape: 'meadow', variation: 0 }
        : { landscape: input.value as Photo['landscape'], terrain: undefined });
    });
    sync.push(() => { input.value = key === 'landscape' ? locationId(read()) : String(read()[key]); });
    return h('label', { class: 'st-choice' }, label, input);
  }
  function section(title: string, keys: readonly (keyof Photo)[], ...items: HTMLElement[]) {
    const reset = button('Reset', () => {
      const base = defaults();
      const values = keys === camera && read().preset ? presetPhoto(read().preset!, size(), read()) : base;
      edit(Object.fromEntries(keys.map(key => [key, values[key]])));
    }, 'quiet small');
    reset.title = 'Reset ' + title.toLowerCase();
    return h('section', {}, h('header', {}, h('strong', {}, title), reset), ...items);
  }
  const tabs = h('div', { class: 'st-tabs' });
  const pages = [
    section('Composition', camera, h('label', { class: 'st-choice' }, 'Shot preset', preset),
      slider('orbit', 'Orbit', '°'), slider('tilt', 'Tilt', '°'), slider('zoom', 'Zoom', '%'),
      slider('fov', 'Field of view', '°'), slider('panX', 'Horizontal shift', '%'), slider('panY', 'Vertical shift', '%'),
      h('p', {}, 'Drag the portrait to reframe. Scroll to zoom. Hold Shift and drag to orbit or tilt.')),
    section('Landscape', environment, choice('landscape', 'Location', landscapes),
      slider('variation', 'Variation'), choice('rotation', 'Build faces', { 0: 'South', 90: 'East', 180: 'North', 270: 'West' }),
      slider('east', 'East / west', ' blocks'), slider('south', 'South / north', ' blocks'),
      h('p', {}, 'Placement moves the Build within the landscape. The camera keeps the Build in frame.')),
    section('Lighting', light, choice('light', 'Time of day', Object.fromEntries(Object.keys(lighting).map(s => [s, s]))),
      slider('sun', 'Sun direction', '°'), slider('elevation', 'Sun height', '°'), slider('exposure', 'Exposure', ' EV'),
      slider('fog', 'Mist', '%'), slider('warmth', 'Warmth')),
  ];
  const choose = (index: number) => pages.forEach((page, i) => {
    page.hidden = i !== index;
    tabs.children[i]!.setAttribute('aria-pressed', String(index === i));
  });
  ['Camera', 'Scene', 'Light'].forEach((label, i) => tabs.append(button(label, () => choose(i))));
  choose(0);
  return { element: h('aside', { class: 'st-controls' }, tabs, ...pages), sync: () => sync.forEach(fn => fn()),
    scene: pages[1]!, library(names: string[]) {
      location.replaceChildren(...picker('Location', landscapes).children, ...names.map(name => h('option', { value: 'file:' + name }, 'Library · ' + name)));
    } };
}

export function gestures(el: HTMLCanvasElement, read: () => Photo, edit: (change: Partial<Photo>) => void) {
  let drag: { x: number; y: number; from: Photo; orbit: boolean } | undefined;
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary) return;
    el.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, from: read(), orbit: e.shiftKey };
  });
  el.addEventListener('lostpointercapture', () => { drag = undefined; });
  el.addEventListener('pointermove', e => {
    if (!drag || !el.hasPointerCapture(e.pointerId)) return;
    const { x, y, from, orbit } = drag;
    const dx = (e.clientX - x) / el.clientWidth;
    const dy = (e.clientY - y) / el.clientHeight;
    edit(orbit ? { orbit: from.orbit - dx * 180, tilt: from.tilt + dy * 50 } :
      { panX: from.panX + dx * 100, panY: from.panY + dy * 100 });
  });
  el.addEventListener('wheel', e => {
    e.preventDefault();
    edit({ zoom: read().zoom - Math.sign(e.deltaY) * 5 });
  }, { passive: false });
}
