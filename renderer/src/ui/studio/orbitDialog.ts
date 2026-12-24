import { drawGraphics } from '../orbitGraphics.ts';
import { finishControls, soundPreview } from './orbitFinishControls.ts';
import { landscapes, lighting, type Photo } from '../../core/photo.ts';
import { suggestedLocation } from '../../core/location.ts';
import { checkedOrbit, orbitBackgrounds, orbitFit, orbitFormats, orbitLimits, orbitStyles, type Orbit } from '../../core/orbit.ts';
import type { StudioRef } from '../../preload/api.ts';
import { orbitScene } from '../../scene/orbit.ts';
import { buildContent, type BuiltContent, type GameFiles } from '../content/buildContent.ts';
import { h } from '../dom.ts';
import { loadSetting, saveSetting } from '../settings.ts';
import { encodeOrbit, orbitRenderer } from '../orbit.ts';
import type { AreaContext } from '../shell/areas.ts';
import { versionLabel } from '../shell/versionCrumb.ts';
import { button, picker } from './controls.ts';

function cameraControl(key: keyof typeof orbitLimits, label: string, unit: string, initial: number, edit: () => void) {
  const [min, max] = orbitLimits[key];
  const limits = { min: String(min), max: String(max), step: '1' };
  const input = h('input', { type: 'range', 'aria-label': label, ...limits });
  const field = h('input', { type: 'number', required: true, ...limits,
    'aria-label': label + (unit === '%' ? ' in percent' : ' in degrees') });
  const badge = h('small', {}, 'Auto');
  function set(value: number, auto = false) {
    input.valueAsNumber = Math.round(value);
    if (field.valueAsNumber !== input.valueAsNumber) field.value = input.value;
    badge.hidden = !auto;
    input.setAttribute('aria-valuetext', (auto ? 'Auto ' : '') + input.value + unit);
  }
  set(initial);
  input.oninput = () => { set(input.valueAsNumber); edit(); };
  field.oninput = () => {
    // Leave partial entries alone until they are valid, e.g. the first digit of 145%.
    if (!field.validity.valid) return;
    set(field.valueAsNumber);
    edit();
  };
  // Chromium places the caret after focus. Select on the first click and
  // allow subsequent clicks to position the caret for single-digit edits.
  let selectOnClick = false;
  field.onpointerdown = () => { selectOnClick = document.activeElement !== field; };
  field.onclick = () => { if (selectOnClick) field.select(); };
  field.onkeydown = event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    event.stopPropagation(); // The dialog otherwise starts an export.
    if (field.reportValidity()) field.blur();
  };
  const row = h('div', { class: 'st-orbit-slider' }, h('span', {}, label, ' ', badge), input,
    h('label', {}, field, h('span', {}, unit)));
  return { input, field, set, row };
}

export async function orbitDialog({ api, modal, store, toast }: AreaContext, current: StudioRef,
  content: BuiltContent, files: Promise<GameFiles>, gallery?: Photo['landscape']) {
  const latest = (store.snapshot?.builds ?? []).flatMap(b => {
    const v = b.versions.at(-1);
    return v ? [{ ...current, build: b.name, number: v.number }] : [];
  });
  const scope = picker('Export scope', {
    current: current.build + ' · ' + versionLabel(current.number),
    all: 'All Builds (' + latest.length + ') · latest',
  });
  const style = picker('Orbit style', orbitStyles);
  const background = picker('Background', orbitBackgrounds);
  const location = picker('Landscape', { auto: 'Auto per Build', ...landscapes });
  const suggestion = gallery ?? suggestedLocation(content.volume);
  const light = picker('Orbit lighting', { auto: 'Match style', ...Object.fromEntries(Object.keys(lighting).map(k => [k, k])) });
  const color = h('input', { type: 'color', value: '#e2ebf5', 'aria-label': 'Background color' });
  const landscapeRow = h('label', {}, 'Landscape', location);
  const lightRow = h('label', {}, 'Lighting', light);
  const colorRow = h('label', {}, 'Color', color);
  const format = picker('Video format', {
    landscape: 'Landscape · 1920 × 1080', portrait: 'Portrait · 1080 × 1920', square: 'Square · 1080 × 1080',
  });
  format.value = loadSetting<Orbit['format']>('orbit.format', 'portrait',
    (v): v is Orbit['format'] => typeof v === 'string' && Object.hasOwn(orbitFormats, v));
  const defaultZoom = () => format.value === 'portrait' ? 112 : 100;
  const hint = h('small');
  let autoTilt = true, autoZoom = true;
  let tiltTimer: number | undefined;
  const seconds = h('input', { type: 'number', min: '3', max: '30', value: '15', required: true, 'aria-label': 'Seconds per turn' });
  const description = h('small');
  const status = h('span', { role: 'status' });
  const progress = h('progress', { hidden: true });
  const renderer = orbitRenderer();
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', 'Orbit preview');
  const layer = h('canvas', { 'aria-hidden': 'true' });
  const overlay = layer.getContext('2d')!;
  const report = (message: string) => { status.textContent = message; };
  const audio = soundPreview(report);
  const finish = finishControls(preset => {
    report('');
    if (preset === 'scenic' || preset === 'grid') {
      background.value = preset;
      format.value = 'portrait';
      if (autoZoom) zoom.set(defaultZoom());
      refresh();
    } else animate();
  }, report);
  let view: ReturnType<typeof finish.read>;
  const controller = new AbortController();
  const { signal } = controller;
  let preview: ReturnType<typeof orbitScene> | undefined;
  let turn = 0;
  let last = 0;
  let raf = 0;
  let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const play = button('', () => {
    playing = !playing;
    animate();
  });
  const seek = h('input', { type: 'range', min: '0', max: '1000', value: '0', 'aria-label': 'Orbit position' });
  seek.oninput = () => {
    playing = false;
    turn = seek.valueAsNumber / 1000;
    animate();
  };
  const timestamp = h('output', { 'aria-label': 'Thumbnail time' });
  const cleanCover = h('input', { type: 'checkbox', checked: true });
  const cover = button('Save cover', async () => {
    playing = false;
    animate();
    const frame = h('canvas');
    frame.width = layer.width;
    frame.height = layer.height;
    const ctx = frame.getContext('2d')!;
    try {
      renderer.setSize(frame.width, frame.height, false);
      preview!.draw(turn);
      ctx.drawImage(canvas, 0, 0);
      if (!cleanCover.checked) drawGraphics(ctx, view.graphics, turn);
    } catch (e) {
      report((e as Error).message);
      return;
    } finally {
      renderer.setSize(frame.width / 2, frame.height / 2, false);
      animate();
    }
    try {
      const blob = await new Promise<Blob | null>(resolve => frame.toBlob(resolve, 'image/png'));
      if (!blob) throw Error('Could not encode the cover.');
      const result = await api.saveImage(new Uint8Array(await blob.arrayBuffer()), current.build + '-cover.png');
      if (!result.ok && !result.canceled) report(result.message);
    } catch (e) { report((e as Error).message); }
  }, 'quiet small');
  function draw(now: number) {
    const duration = seconds.validity.valid ? seconds.valueAsNumber : 15;
    if (playing && last) turn = (turn + (now - last) / (1000 * duration)) % 1;
    last = now;
    preview?.draw(turn);
    overlay.clearRect(0, 0, layer.width, layer.height);
    drawGraphics(overlay, view.graphics, turn, finish.guides.checked);
    timestamp.value = '00:' + String(Math.floor((turn % 1) * duration)).padStart(2, '0');
    seek.value = String(Math.round(turn * 1000));
    if (playing) raf = requestAnimationFrame(draw);
  }
  function animate() {
    cancelAnimationFrame(raf);
    last = 0;
    const orbit = settings(content);
    view = finish.read(current.build, content, orbit);
    cover.disabled = !preview;
    if (playing && preview) audio.play(view, orbit.seconds, () => turn);
    else audio.stop();
    play.textContent = playing ? 'Pause' : 'Play';
    draw(performance.now());
  }
  function settings(source: BuiltContent, saved?: Photo['landscape']) {
    const scenic = background.value === 'scenic';
    const selected = !scenic ? undefined : location.value !== 'auto' ? location.value :
      source === content ? suggestion : saved ?? suggestedLocation(source.volume);
    return checkedOrbit(style.value, format.value, seconds.validity.valid ? seconds.valueAsNumber : 15,
      background.value === 'custom' ? color.value : background.value,
      selected, scenic && light.value !== 'auto' ? light.value : undefined, {
        ...(!autoTilt && { tilt: tilt.input.valueAsNumber }),
        zoom: zoom.input.valueAsNumber, start: start.input.valueAsNumber,
      });
  }
  function updateHint() {
    hint.textContent = zoom.input.valueAsNumber * orbitFit > 100
      ? 'Edges may be cropped. Scrub through the turn to check the framing.'
      : 'The full Build stays in frame throughout the turn.';
  }
  function refresh() {
    clearTimeout(tiltTimer);
    updateHint();
    cancelAnimationFrame(raf);
    landscapeRow.hidden = lightRow.hidden = background.value !== 'scenic';
    colorRow.hidden = background.value !== 'custom';
    status.textContent = '';
    preview?.dispose();
    preview = undefined;
    const orbit = settings(content);
    const [width, height] = orbitFormats[orbit.format];
    layer.width = width;
    layer.height = height;
    renderer.setSize(width / 2, height / 2, false);
    description.textContent = orbit.style === 'cinematic'
      ? 'Warm light for exteriors.'
      : 'Clear daylight for exposed farms and mechanisms.';
    if (orbit.landscape) description.textContent = landscapes[orbit.landscape] + ' · ' + orbit.light + ' · Full 360° landscape';
    try {
      preview = orbitScene(renderer, content.object, content.volume.size, width / height, orbit, content.photograph);
      if (autoTilt) tilt.set(preview.tilt, true);
      animate();
    } catch (error) {
      audio.stop();
      cover.disabled = true;
      renderer.clear();
      status.textContent = (error as Error).message;
    }
  }
  format.onchange = () => {
    saveSetting('orbit.format', format.value);
    if (autoZoom) zoom.set(defaultZoom());
    refresh();
  };
  // Tilt changes the clearance needed for scenery. Avoid rebuilding the
  // landscape at every pixel of a drag. Zoom and start only change the lens.
  const tilt = cameraControl('tilt', 'Tilt', '°', 20, () => {
    autoTilt = false;
    clearTimeout(tiltTimer);
    tiltTimer = window.setTimeout(refresh, 160);
  });
  tilt.input.onchange = () => {
    autoTilt = false;
    tilt.set(tilt.input.valueAsNumber);
    refresh();
  };
  function reframe() {
    preview?.setLens(zoom.input.valueAsNumber, start.input.valueAsNumber);
    updateHint();
    if (!playing) animate();
  }
  const zoom = cameraControl('zoom', 'Zoom', '%', defaultZoom(), () => {
    autoZoom = false;
    reframe();
  });
  const start = cameraControl('start', 'Start angle', '°', 30, () => {
    playing = false;
    turn = 0;
    reframe();
  });
  const reset = button('Reset camera', () => {
    autoTilt = autoZoom = true;
    zoom.set(defaultZoom());
    start.set(30);
    turn = 0;
    refresh();
  }, 'quiet small');
  seconds.onchange = () => { audio.stop(); animate(); };
  const transport = h('div', { class: 'st-transport' }, play, seek, timestamp, cover);
  const coverOption = h('small', { class: 'st-orbit-info' },
    h('label', {}, cleanCover, ' Clean cover'), ' · Omit text and branding from the PNG only.');
  const options = h('div', { class: 'st-options' },
    h('label', {}, 'Export', scope), h('label', {}, 'Style', style),
    h('label', {}, 'Background', background), landscapeRow, lightRow, colorRow, description,
    h('label', {}, 'Frame', format), h('label', {}, 'Seconds per turn', seconds),
    h('div', { class: 'st-orbit-camera' }, h('strong', {}, 'Camera'), reset),
    tilt.row, zoom.row, start.row, hint, ...finish.rows);
  const body = h('div', { class: 'st-orbit-body' },
    h('div', {}, h('div', { class: 'st-monitor' }, canvas, layer), transport, coverOption), options);
  let pending: Promise<void> | undefined;
  async function run() {
    const jobs = scope.value === 'all' ? latest : [current];
    const errors: string[] = [];
    let completed = 0;
    clearTimeout(tiltTimer);
    cancelAnimationFrame(raf);
    preview?.dispose();
    preview = undefined;
    audio.stop();
    layer.hidden = true;
    transport.hidden = true;
    coverOption.hidden = true;
    options.inert = true;
    progress.hidden = false;
    progress.max = jobs.length;
    progress.value = 0;
    for (const [index, ref] of jobs.entries()) {
      if (signal.aborted) break;
      let source = content;
      let saved: Photo['landscape'] | undefined;
      const label = (index + 1) + ' / ' + jobs.length + ' · ' + ref.build;
      status.textContent = label + ' · Preparing…';
      try {
        if (ref.build !== current.build || ref.number !== current.number) {
          const data = await api.studioLoad(ref);
          signal.throwIfAborted();
          saved = data.orbitLocation;
          source = await buildContent(data.bytes, data.gameFiles ?? await files, data.name);
        }
        const orbit = settings(source, saved);
        const bytes = await encodeOrbit(renderer, source, orbit, signal, (frame, total) => {
          status.textContent = label + ' · ' + frame + ' / ' + total + ' frames';
          progress.value = index + frame / total;
        }, finish.read(ref.build, source, orbit));
        signal.throwIfAborted();
        await api.studioOrbit(ref, orbit, bytes);
        completed++;
      } catch (e) {
        if (!signal.aborted) errors.push(ref.build + ' · ' + (e as Error).message);
      } finally {
        if (source !== content) source.dispose();
      }
    }
    const summary = (signal.aborted ? 'Stopped. ' : '') + (completed && jobs.length === 1
      ? 'Exported the orbit video for ' + jobs[0]!.build + '.'
      : 'Exported ' + completed + ' of ' + jobs.length + ' videos.');
    toast.show([summary, ...errors].join('\n'), {
      duration: errors.length ? 12000 : 5000,
      actions: completed && jobs.length === 1 ? [{ label: 'Open folder', run: () => void api.studioFolder(jobs[0]!).catch(e => toast.show(e.message)) }] : [],
    });
  }
  try {
    refresh();
    for (const control of [style, background, location, light, color]) control.onchange = refresh;
    await new Promise<void>(resolve => {
      modal.open({ title: 'Orbit video', className: 'st-orbit', body: [body, progress, status],
        buttons: [{ label: 'Cancel' }, { label: 'Export MP4', primary: true, action: async () => {
          for (const { field } of [tilt, zoom, start]) {
            if (!field.reportValidity()) return false;
          }
          if (!seconds.reportValidity()) {
            status.textContent = 'Choose 3 to 30 whole seconds.';
            return false;
          }
          if (!finish.ready()) {
            report('Choose a WAV file and wait for it to load.');
            return false;
          }
          if (!preview) return false;
          pending = run();
          await pending;
          return !signal.aborted;
        } }],
        onClose: () => { controller.abort(); resolve(); },
      });
    });
    await pending;
  } finally {
    clearTimeout(tiltTimer);
    cancelAnimationFrame(raf);
    preview?.dispose();
    audio.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
