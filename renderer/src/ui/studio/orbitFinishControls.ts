import { finishChoices, finishPreset, finishScene, maxWavBytes, musicChoices, resolveFinish,
  type Finish, type Graphics, type Sound } from '../../core/orbitFinish.ts';
import { chooseTheme } from '../../core/orbitMusic.ts';
import type { Orbit } from '../../core/orbit.ts';
import type { BuiltContent } from '../content/buildContent.ts';
import { h } from '../dom.ts';
import { orbitAudio } from '../orbitAudio.ts';
import { button, picker } from './controls.ts';

function percent(label: string, min = 0, max = 100) {
  const input = h('input', { type: 'range', min: String(min), max: String(max), 'aria-label': label });
  const output = h('output');
  const update = () => { output.value = input.value + '%'; };
  input.oninput = update;
  return {
    row: h('label', {}, label, input, output),
    get value() { return input.valueAsNumber / 100; },
    set value(n: number) { input.valueAsNumber = n * 100; update(); },
  };
}

export function finishControls(changed: (preset?: string) => void, report: (message: string) => void) {
  const preset = picker('Finish', finishChoices);
  const music = picker('Music', musicChoices);
  const variation = picker('Music variation', { 0: 'Auto', 1: '1', 2: '2', 3: '3' });
  const selection = h('small');
  let currentVariation = 1;
  const next = button('Next', () => {
    variation.value = String(currentVariation % 3 + 1);
    changed();
  }, 'quiet small');
  const volume = percent('Music level');
  const ambience = percent('Nature');
  const file = h('input', { type: 'file', accept: '.wav,audio/wav', 'aria-label': 'Custom WAV' });
  const fileRow = h('label', {}, 'WAV', file);
  const sound = h('details', { class: 'st-finish' }, h('summary', {}, 'Soundtrack'),
    h('label', {}, 'Music', music), fileRow, h('div', {}, h('label', {}, 'Variation', variation), next),
    selection, volume.row, ambience.row);
  let wav: Uint8Array | undefined;
  file.onchange = async () => {
    wav = undefined;
    const selected = file.files?.[0];
    if (!selected) return;
    if (selected.size > maxWavBytes) return report('Choose a WAV file up to 32 MiB.');
    try {
      const bytes = await selected.arrayBuffer();
      if (file.files?.[0] !== selected) return;
      wav = new Uint8Array(bytes);
      changed();
    } catch { report('Could not read that WAV file.'); }
  };
  const brand = h('input', { type: 'text', placeholder: 'Off' });
  const title = h('input', { type: 'text', placeholder: 'Off' });
  const facts = h('input', { type: 'text', placeholder: 'Off' });
  const cta = h('input', { type: 'text', placeholder: 'Off' });
  const guides = h('input', { type: 'checkbox' });
  const position = picker('Wordmark position', { left: 'Left', center: 'Center', right: 'Right' });
  const size = percent('Size', 60, 150);
  const opacity = percent('Opacity');
  const branding = h('details', { class: 'st-finish' }, h('summary', {}, 'Branding and text'),
    h('label', {}, 'Wordmark', brand), h('label', {}, 'Position', position), size.row, opacity.row,
    h('label', {}, 'Title', title), h('label', {}, 'Facts', facts), h('label', {}, 'Call to action', cta),
    h('small', {}, 'Use {build}, {footprint}, {height} or {blocks} for each Build. Clear a field to hide it.'),
    h('label', {}, guides, 'Safe zone · preview only'));
  function sync() {
    fileRow.hidden = music.value !== 'custom';
    next.disabled = variation.disabled = music.value === 'off' || music.value === 'custom';
  }
  function reset() {
    const { sound: s, graphics: g } = finishPreset(preset.value as keyof typeof finishChoices);
    music.value = s.music;
    variation.value = '0';
    volume.value = s.volume;
    ambience.value = s.ambience;
    brand.value = g.brand;
    position.value = g.position;
    size.value = g.size;
    opacity.value = g.opacity;
    title.value = g.title;
    facts.value = g.facts;
    cta.value = g.cta;
    sync();
  }
  reset();
  preset.onchange = () => { reset(); changed(preset.value); };
  sound.oninput = () => { sync(); changed(); };
  branding.oninput = () => changed();
  function read(key: string, source: BuiltContent, orbit: Orbit) {
    const finish = resolveFinish({
      key, scene: finishScene(orbit),
      sound: { music: music.value as Sound['music'], variation: Number(variation.value),
        volume: volume.value, ambience: ambience.value, wav: music.value === 'custom' ? wav : undefined },
      graphics: { brand: brand.value.trim(), position: position.value as Graphics['position'], size: size.value,
        opacity: opacity.value, title: title.value.trim(), facts: facts.value.trim(), cta: cta.value.trim() },
    }, source.volume.size, source.info.blockCount ?? 0);
    currentVariation = finish.sound.variation;
    const theme = finish.sound.music === 'auto' ? chooseTheme(key, finish.scene) : finish.sound.music;
    selection.hidden = theme === 'off' || theme === 'custom';
    selection.textContent = musicChoices[theme] + ' · Variation ' + currentVariation;
    return finish;
  }
  return { rows: [h('label', {}, 'Finish', preset), sound, branding], guides, read,
    ready: () => music.value !== 'custom' || !!wav };
}

/** Only synthesize on a change or a seek. Ignore a stale decode after pause, close or export. */
export function soundPreview(report: (message: string) => void) {
  let context: AudioContext | undefined;
  let current: AudioBufferSourceNode | undefined;
  let timer: number | undefined;
  let revision = 0;
  let cached: { key: string; wav?: Uint8Array; buffer: AudioBuffer } | undefined;
  function stop() {
    revision++;
    clearTimeout(timer);
    current?.stop();
    current = undefined;
  }
  function play(finish: Finish, seconds: number, turn: () => number) {
    const { wav, ...params } = finish.sound;
    const key = JSON.stringify([params, seconds, finish.scene, finish.key]);
    if (current && cached?.key === key && cached.wav === wav) return;
    stop();
    if ((params.music === 'off' || !params.volume) && !params.ambience) return;
    if (params.music === 'custom' && !wav) return;
    const token = revision;
    timer = window.setTimeout(async () => {
      try {
        const buffer = cached?.key === key && cached.wav === wav ? cached.buffer : await orbitAudio(finish, seconds);
        if (token !== revision || !buffer) return;
        cached = { key, wav, buffer };
        context ??= new AudioContext();
        await context.resume();
        if (token !== revision) return;
        current = context.createBufferSource();
        current.buffer = buffer;
        current.loop = true;
        current.connect(context.destination);
        current.start(0, (turn() % 1) * seconds);
      } catch (e) {
        if (token === revision) report((e as Error).message);
      }
    }, 100);
  }
  return { play, stop, dispose() { stop(); void context?.close(); } };
}
