import { WebGLRenderer } from 'three';
import { landscapeKey } from '../../core/landscapes.ts';
import { defaultPhoto, landscapes, limits, photoExport, photoFileName, photoNameProblem, type Photo, type SavedPhoto } from '../../core/photo.ts';
import { slugify } from '../../core/workspace/names.ts';
import type { StudioRef, VersionRef } from '../../preload/api.ts';
import { renderPhotograph } from '../../scene/photograph.ts';
import { buildContent, type BuiltContent, type GameFiles } from '../content/buildContent.ts';
import { h } from '../dom.ts';
import type { AreaContext, AreaHandle } from '../shell/areas.ts';
import { versionLabel } from '../shell/versionCrumb.ts';
import { button, controls, gestures, picker } from './controls.ts';
import './studio.css';

const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** A separate camera and full, unmasked Version. Preview, thumbnails and final PNG use the same pass. */
export function mountStudio(root: HTMLElement, ctx: AreaContext, files: Promise<GameFiles>): AreaHandle<VersionRef> {
  const { api, store, toast, modal } = ctx;
  let current: StudioRef | undefined;
  let requested: VersionRef | undefined;
  let content: BuiltContent | undefined;
  let modified: number | undefined;
  let rendered: Photo | undefined;
  let renderer: WebGLRenderer | undefined;
  let photos: SavedPhoto[] = [];
  let selected = new Set<string>();
  let active = '';
  let draft = defaultPhoto([1, 1, 1]);
  let original = draft;
  let visible = false;
  let busy = false;
  let pendingRefresh = false;
  let previewTimer: number | undefined;
  let thumbnailTimer: number | undefined;
  const thumbnails = new Map<string, string>();

  const build = picker('Build', {});
  const version = picker('Version', {});
  const title = h('strong');
  const framing = h('span', { class: 'st-framing' });
  const info = h('span', { class: 'st-info' });
  const canvas = h('canvas', { width: '600', height: '900', 'aria-label': 'Portrait preview' });
  const grid = h('div', { class: 'st-grid', hidden: true });
  const guides = button('Thirds', () => {
    grid.hidden = !grid.hidden;
    guides.setAttribute('aria-pressed', String(!grid.hidden));
  });
  guides.setAttribute('aria-pressed', 'false');
  const frame = h('div', { class: 'st-frame' }, canvas, grid);
  const notice = h('p', { class: 'st-notice', role: 'status' });
  const gallery = h('div', { class: 'st-gallery' });
  const save = button('Save photo', () => void savePhoto(false));
  const copy = button('Save as…', () => void savePhoto(true));
  const single = button('Export PNG', () => void runExport(false), 'primary');
  const batch = button('Export selected', () => void runExport(true));
  const folder = button('Open folder', () => {
    if (current) void api.studioFolder(current).catch(error);
  }, 'quiet small');
  const all = button('Select all', () => {
    selected = selected.size === photos.length ? new Set() : new Set(photos.map(p => p.name));
    drawGallery();
  }, 'quiet small');
  const fresh = button('+ New', async () => {
    if (content && await canLeave()) showPhoto();
  });
  const library = h('aside', { class: 'st-library' },
    h('header', {}, h('strong', {}, 'Photographs'), fresh), gallery,
    h('div', { class: 'st-selection' }, all, batch));
  const defaults = () => defaultPhoto(content?.volume.size ?? [1, 1, 1]);
  const inspector = controls(() => draft, edit, defaults);
  gestures(canvas, () => draft, edit);
  const top = h('header', { class: 'st-bar' }, h('h2', {}, 'Studio'), build, version, h('span', { class: 'spacer' }), save, copy, single);
  const stage = h('main', { class: 'st-stage' },
    h('header', {}, title, framing, guides), h('div', { class: 'st-mat' }, frame, notice),
    h('footer', {}, h('span', {}, 'Pinterest · 1000 × 1500'), info, folder));
  const studio = h('div', { class: 'st' }, top, library, stage, inspector.element);
  const empty = h('div', { class: 'area-gate' }, h('div', { class: 'gate-card' }, h('h2', {}, 'No Versions to photograph'),
    h('p', {}, 'Studio opens a finished Version from your Workspace.'), button('Go to Builds', () => ctx.nav.showArea('builds'), 'primary')));
  root.replaceChildren(studio, empty);
  studio.hidden = empty.hidden = true;

  function error(e: unknown) { toast.show(message(e), { duration: 8000 }); }
  function dirty() { return (Object.keys(draft) as (keyof Photo)[]).some(k => draft[k] !== original[k]); }
  async function canLeave() {
    return !busy && (!dirty() || await modal.confirm('Unsaved changes', 'Discard the adjustments to this photograph?', 'Discard'));
  }
  function sync() {
    const changed = dirty();
    title.textContent = (active || 'New photograph') + (changed ? ' •' : '');
    title.title = changed ? 'Unsaved changes' : title.textContent;
    save.textContent = active ? 'Save changes' : 'Save photo';
    copy.hidden = !active;
    copy.textContent = changed ? 'Save as…' : 'Duplicate';
    save.disabled = !content || (!!active && !changed);
    single.disabled = !content;
    framing.hidden = !current || !content;
    if (current && content) {
      const output = photoExport(draft, content.volume.size, active || draft.landscape);
      framing.textContent = output.framing === 'standard' ? 'Standard' : 'Custom';
      framing.title = single.title = photoFileName(current, output);
    }
    info.textContent = current ? 'exports/' + versionLabel(current.number) : '';
    all.textContent = selected.size === photos.length ? 'Clear' : 'Select all';
    all.hidden = !photos.length;
    batch.textContent = selected.size ? 'Export ' + selected.size + ' selected' : 'Export selected';
    batch.disabled = !content || !selected.size;
    inspector.sync();
  }
  function lock(value: boolean) {
    busy = value;
    studio.inert = value;
    studio.setAttribute('aria-busy', String(value));
    if (!value && pendingRefresh) {
      pendingRefresh = false;
      refresh();
    }
  }
  function status(text = '') {
    notice.textContent = text;
    notice.hidden = !text;
  }
  function draw(photo: Photo, width: number): HTMLCanvasElement {
    if (!content) throw new Error('Choose a Version first.');
    const scene = content.photograph(photo);
    renderer ??= new WebGLRenderer({ alpha: false });
    const height = width * 1.5;
    if (renderer.domElement.width !== width) renderer.setSize(width, height, false);
    renderPhotograph(renderer, scene, width / height);
    return renderer.domElement;
  }
  function preview() {
    clearTimeout(previewTimer);
    previewTimer = undefined;
    if (!visible || !content || busy || rendered === draft) return;
    try {
      canvas.getContext('2d')!.drawImage(draw(draft, canvas.width), 0, 0);
      rendered = draft;
      frame.hidden = false;
      status();
    } catch (e) {
      rendered = undefined;
      frame.hidden = true;
      status(message(e));
    }
  }
  function edit(change: Partial<Photo>) {
    if (!content || busy) return;
    draft = { ...draft, ...change };
    for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
      const [lo, hi] = limits[key];
      draft[key] = Math.min(hi, Math.max(lo, Math.round(draft[key])));
    }
    sync();
    // Keep painting during a drag. Only pause to coalesce changes that replant the landscape.
    if (rendered && landscapeKey(rendered) !== landscapeKey(draft)) {
      clearTimeout(previewTimer);
      previewTimer = window.setTimeout(preview, 140);
    } else if (previewTimer === undefined) previewTimer = window.setTimeout(preview, 40);
  }

  // Paint one thumbnail per turn so a long collection never holds the editor hostage.
  function queueThumbnail() {
    clearTimeout(thumbnailTimer);
    thumbnailTimer = undefined;
    if (!visible || !content || busy) return;
    const next = photos.find(p => !thumbnails.has(p.name));
    if (!next) return;
    thumbnailTimer = window.setTimeout(() => {
      thumbnailTimer = undefined;
      if (previewTimer !== undefined) return queueThumbnail();
      try {
        const url = draw(next.settings, 128).toDataURL();
        thumbnails.set(next.name, url);
        const image = gallery.querySelector<HTMLImageElement>('img[data-name="' + next.name + '"]');
        if (image) image.src = url;
      } catch (e) { thumbnails.set(next.name, ''); error(e); }
      queueThumbnail();
    }, 75);
  }
  function drawGallery() {
    gallery.replaceChildren();
    if (!photos.length) gallery.append(h('p', {}, 'Save your first composition to reuse it across Versions of this Build.'));
    for (const photo of photos) {
      const { name, settings } = photo;
      const check = h('input', { type: 'checkbox', 'aria-label': 'Select ' + name });
      check.checked = selected.has(name);
      check.onchange = () => {
        if (check.checked) selected.add(name);
        else selected.delete(name);
        sync();
      };
      const thumb = h('img', { alt: '', 'data-name': name, src: thumbnails.get(name) || undefined });
      const filename = current && content ? photoFileName(current, photoExport(settings, content.volume.size, name)) : name;
      const open = h('button', { type: 'button', 'aria-pressed': String(active === name), title: filename },
        thumb, h('span', {}, h('b', {}, name), h('small', {}, landscapes[settings.landscape]), h('small', {}, settings.light)));
      open.onclick = async () => { if (active !== name && await canLeave()) showPhoto(photo); };
      gallery.append(h('div', { class: 'st-card' }, open, check));
    }
    sync();
    queueThumbnail();
  }
  function showPhoto(photo?: SavedPhoto) {
    active = photo?.name ?? '';
    original = draft = photo?.settings ?? defaults();
    drawGallery();
    preview();
  }
  async function savePhoto(asNew: boolean) {
    const ref = current;
    if (!ref || busy || !content) return;
    const replace = !!active && !asNew;
    let name = active;
    if (!replace) {
      const answer = await modal.prompt(asNew ? 'Duplicate photograph' : 'Save photograph', 'Photo name',
        active ? active + '-copy' : '', 'Save', text => {
          const id = slugify(text);
          return photoNameProblem(id) ?? (photos.some(p => p.name === id) ? 'That name is already used.' : undefined);
        });
      if (!answer || ref !== current) return;
      name = slugify(answer);
    }
    lock(true);
    const photo = { name, settings: draft };
    try {
      await api.studioSave(ref, photo, replace);
      photos = [...photos.filter(p => p.name !== name), photo].sort((a,b) => a.name.localeCompare(b.name));
      thumbnails.delete(name);
      active = name;
      original = draft;
      toast.show('Saved photos/' + name + '.json');
    } catch (e) { error(e); }
    finally { lock(false); drawGallery(); preview(); }
  }
  async function runExport(multiple: boolean) {
    if (!current || !content || busy) return;
    const ref = current;
    const size = content.volume.size;
    const jobs = multiple ? photos.filter(p => selected.has(p.name)) : [{ name: active || draft.landscape, settings: draft }];
    if (!jobs.length) return;
    if (multiple && selected.has(active) && dirty() &&
      !await modal.confirm('Export saved photographs?', 'This batch uses the saved settings. Current unsaved edits will stay in the editor.', 'Export saved')) return;
    if (ref !== current) return;
    lock(true);
    clearTimeout(thumbnailTimer);
    let count = 0;
    let lastPath = '';
    try {
      for (const job of jobs) {
        status('Exporting ' + (count + 1) + ' of ' + jobs.length + ' · ' + job.name);
        await pause();
        const image = draw(job.settings, 1000);
        const blob = await new Promise<Blob | null>(resolve => image.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('Could not encode the PNG.');
        lastPath = await api.studioExport(ref, photoExport(job.settings, size, job.name), new Uint8Array(await blob.arrayBuffer()));
        count++;
      }
      const result = count === 1 ? lastPath.split(/[\\/]/).pop() : count + ' to ' + ref.build + '/exports/' + versionLabel(ref.number);
      toast.show('Exported ' + result, {
        actions: [{ label: 'Open folder', run: () => void api.studioFolder(ref).catch(error) }],
      });
    } catch (e) { error('Exported ' + count + ' of ' + jobs.length + '. ' + message(e)); }
    finally { lock(false); status(); preview(); queueThumbnail(); }
  }

  function refresh() {
    if (busy) { pendingRefresh = true; return; }
    const snapshot = store.snapshot;
    if (current && current.workspace !== snapshot?.dir) {
      content?.dispose();
      content = current = undefined;
      active = '';
      original = draft;
      selected.clear();
      thumbnails.clear();
      photos = [];
    }
    if (!visible || !store.usable || !snapshot) return;
    const builds = snapshot.builds.filter(b => b.versions.length);
    studio.hidden = !builds.length;
    empty.hidden = !!builds.length;
    if (!builds.length) return;
    const wanted = requested ?? current;
    requested = undefined;
    const chosen = builds.find(b => b.name === wanted?.build) ?? builds[0]!;
    const target = chosen.versions.find(v => v.number === wanted?.number) ?? chosen.versions.at(-1)!;
    build.replaceChildren(...builds.map(b => h('option', { value: b.name }, b.name)));
    build.value = chosen.name;
    version.replaceChildren(...chosen.versions.map(v => h('option', { value: String(v.number) }, versionLabel(v.number))));
    version.value = String(target.number);
    if (current?.build === chosen.name && current.number === target.number && modified === target.modified && content) {
      preview();
      queueThumbnail();
      return;
    }
    void load({ workspace: snapshot.dir, build: chosen.name, number: target.number }, target.modified);
  }
  async function load(ref: StudioRef, revision: number) {
    lock(true);
    clearTimeout(thumbnailTimer);
    frame.hidden = true;
    status('Preparing ' + ref.build + '…');
    const same = current?.build === ref.build && current.workspace === ref.workspace;
    const previous = same ? active : '';
    current = ref;
    modified = revision;
    rendered = undefined;
    content?.dispose();
    content = undefined;
    thumbnails.clear();
    if (!same) {
      selected.clear();
      active = '';
      original = draft = defaults();
    }
    photos = [];
    gallery.replaceChildren();
    try {
      const data = await api.studioLoad(ref);
      content = await buildContent(data.bytes, await files, data.name);
      photos = data.photos;
      selected = new Set([...selected].filter(name => photos.some(p => p.name === name)));
      if (data.warnings.length) error(data.warnings.join('\n'));
      store.markSeen(ref);
      if (!same || !dirty()) {
        active = previous && photos.some(p => p.name === previous) ? previous : (!same ? photos[0]?.name ?? '' : '');
        original = draft = photos.find(p => p.name === active)?.settings ?? defaults();
      }
    } catch (e) { status(message(e)); }
    finally {
      lock(false);
      drawGallery();
      preview();
    }
  }
  async function choose(ref: VersionRef) {
    if (current?.build !== ref.build && dirty() && !await canLeave()) { refresh(); return; }
    requested = ref;
    refresh();
  }
  build.onchange = () => void choose({ build: build.value, number: -1 });
  version.onchange = () => void choose({ build: build.value, number: Number(version.value) });
  store.subscribe(update => { if (update.snapshot || update.status) refresh(); });
  return {
    request(ref) { void choose(ref); },
    shown() { visible = true; refresh(); },
    hidden() { visible = false; clearTimeout(thumbnailTimer); thumbnailTimer = undefined; },
    idle: () => !busy && previewTimer === undefined && thumbnailTimer === undefined,
  };
}
