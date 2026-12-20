import { environmentKeys } from '../../core/environment.ts';
import { environmentControls } from './environment.ts';
import { landscapes, lighting, limits, presets, presetPhoto, type Photo, type Preset } from '../../core/photo.ts';
import { locationId, sceneShot } from '../../core/collections.ts';
import { h } from '../dom.ts';
import { landscapeIcon } from './landscapeIcon.ts';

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
const environment = ['landscape', 'terrain', 'east', 'south', 'rotation', 'variation', ...environmentKeys] as const;
const light = ['light', 'sun', 'elevation', 'exposure', 'fog', 'warmth'] as const;

interface Target {
  read: () => Photo;
  edit: (change: Partial<Photo>) => void;
  defaults: () => Photo;
}

export function controls(shot: Target, group: Target, size: () => import('../../core/types.ts').Vec3) {
  const { read, edit } = shot;
  const sync: (() => void)[] = [];
  const preset = picker('Shot preset', { '': 'Free camera', ...presets });
  preset.onchange = () => edit(preset.value ? sceneShot(preset.value as Preset, size(), read()) : { preset: undefined });
  sync.push(() => { preset.value = read().preset ?? ''; });
  let location: HTMLSelectElement;
  function slider(key: Numeric, label: string, unit = '', target = shot) {
    const [min, max] = limits[key];
    const input = h('input', { type: 'range', 'aria-label': label, min: String(min), max: String(max), step: '1' });
    const value = h('output');
    input.addEventListener('input', () => target.edit({ [key]: input.valueAsNumber }));
    sync.push(() => {
      const n = target.read()[key];
      if (key === 'variation') input.disabled = !!target.read().terrain;
      input.valueAsNumber = n;
      value.value = (key === 'exposure' ? (n / 10).toFixed(1) : n) + unit;
      input.setAttribute('aria-valuetext', value.value);
    });
    return h('label', { class: 'st-slider' }, h('span', {}, label), value, input);
  }
  function choice(key: 'landscape' | 'rotation', label: string, options: Record<string, string>, target = shot) {
    const input = picker(label, options);
    if (key === 'landscape') location = input;
    input.addEventListener('change', () => {
      if (key === 'rotation') target.edit({ rotation: Number(input.value) });
      else edit(input.value.startsWith('file:') ? { terrain: input.value.slice(5), landscape: 'meadow', variation: 0 }
        : { landscape: input.value as Photo['landscape'], terrain: undefined });
    });
    sync.push(() => { input.value = key === 'landscape' ? locationId(target.read()) : String(target.read()[key]); });
    return h('label', { class: 'st-choice' }, label, input);
  }
  function section(target: Target, title: string, keys: readonly (keyof Photo)[], ...items: HTMLElement[]) {
    const reset = button('Reset', () => {
      const base = target.defaults();
      const values = keys === camera && read().preset ? presetPhoto(read().preset!, size(), read()) : base;
      target.edit(Object.fromEntries(keys.map(key => [key, values[key]])));
    }, 'quiet small');
    reset.title = 'Reset ' + title.toLowerCase();
    return h('section', {}, h('header', {}, h('strong', {}, title), reset), ...items);
  }
  const tabs = h('div', { class: 'st-tabs' });
  const placement = (target: Target) => [
    slider('variation', 'Variation', '', target), choice('rotation', 'Build faces', { 0: 'South', 90: 'East', 180: 'North', 270: 'West' }, target),
    slider('east', 'East / west', ' blocks', target), slider('south', 'South / north', ' blocks', target),
  ];
  const times = h('div', { class: 'st-times' });
  const illumination = section(shot, 'Lighting', light, times, slider('exposure', 'Exposure', ' EV'),
    slider('warmth', 'Warmth'), slider('fog', 'Mist', '%'),
    h('details', {}, h('summary', {}, 'Sun position'), slider('sun', 'Sun direction', '°'), slider('elevation', 'Sun height', '°')));
  function terrainOptions(target: Target) {
    const options = environmentControls(target.read, target.edit);
    sync.push(options.refresh);
    return options.element;
  }
  const pages = [
    illumination,
    section(shot, 'Composition', camera, h('label', { class: 'st-choice' }, 'Shot preset', preset),
      slider('orbit', 'Orbit', '°'), slider('tilt', 'Tilt', '°'), slider('zoom', 'Zoom', '%'),
      slider('fov', 'Field of view', '°'), slider('panX', 'Horizontal shift', '%'), slider('panY', 'Vertical shift', '%'),
      h('p', {}, 'Drag the portrait to reframe. Scroll to zoom. Hold Shift and drag to orbit or tilt.')),
    section(shot, 'Landscape', environment, choice('landscape', 'Location', landscapes), terrainOptions(shot), ...placement(shot),
      h('p', {}, 'Placement moves the Build within the landscape. The camera keeps the Build in frame.')),
  ];
  const choose = (index: number) => pages.forEach((page, i) => {
    page.hidden = i !== index;
    tabs.children[i]!.setAttribute('aria-pressed', String(index === i));
  });
  ['Light', 'Camera', 'Scene'].forEach((label, i) => tabs.append(button(label, () => choose(i))));
  choose(0);
  const places = h('div', { class: 'st-places' });
  for (const [key, label] of Object.entries(landscapes)) {
    const landscape = key as Photo['landscape'];
    const tile = button('', () => group.edit({ landscape, terrain: undefined }));
    tile.append(landscapeIcon(landscape), h('span', {}, label));
    tile.dataset.place = key;
    places.append(tile);
    sync.push(() => tile.setAttribute('aria-pressed', String(locationId(group.read()) === key)));
  }
  for (const light of Object.keys(lighting) as Photo['light'][]) {
    const tile = button(light, () => edit({ light, ...lighting[light] }));
    tile.dataset.light = light;
    times.append(tile);
    sync.push(() => tile.setAttribute('aria-pressed', String(read().light === light)));
  }
  const library = picker('Saved landscape', {});
  library.onchange = () => group.edit(library.value ? { terrain: library.value, landscape: 'meadow', variation: 0 } : { terrain: undefined });
  sync.push(() => { library.value = group.read().terrain ?? ''; });
  const landscape = section(group, 'Landscape', environment, places, library, terrainOptions(group),
    h('details', {}, h('summary', {}, 'Placement & variation'), ...placement(group)));
  return { element: h('aside', { class: 'st-controls st-editor' }, tabs, ...pages), sync: () => sync.forEach(fn => fn()),
    landscape, places, illumination,
    scene: pages[2]!, library(names: string[]) {
      library.hidden = names.length === 0;
      library.replaceChildren(h('option', { value: '' }, 'Choose from library…'), ...names.map(name => h('option', { value: name }, name)));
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
