import { WebGLRenderer } from 'three';
import { suggestedLocation } from '../../core/location.ts';
import { landscapeKey } from '../../core/landscapes.ts';
import { defaultPhoto, limits, photoExport, photoFileName, photoNameProblem, presets, type Photo, type SavedPhoto } from '../../core/photo.ts';
import { CollectionSession, collections, fitSaved, locationId, locationLabel, sameSettings, scenePlan, shotName, withLighting, type CollectionPlan, type CollectionShot } from '../../core/collections.ts';
import { collectionDialog, collectionLabels } from './collectionDialog.ts';
import { orbitDialog } from './orbitDialog.ts';
import { libraryDialog } from './libraryDialog.ts';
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
  let orbitLocation: Photo['landscape'] | undefined;
  let pinnedClient: string | undefined;
  let requested: VersionRef | undefined;
  let content: BuiltContent | undefined;
  let modified: number | undefined;
  let rendered: Photo | undefined;
  let renderer: WebGLRenderer | undefined;
  let photos: SavedPhoto[] = [];
  let terrainNames: string[] = [];
  const loaded = new Set<string>();
  let session = new CollectionSession();
  let browsingSaved = false;
  let lastShot = '';
  let customPlan: CollectionPlan | undefined;
  const selectedSaved = new Set<string>();
  const browse = button('Collection', () => void navigate(false));
  const saved = button('Saved photos', () => void navigate(true));
  const filter = picker('Gallery', { saved: 'All saved photos', favorites: 'Favorites' });
  const customize = button('Customize…', () => void customizeCollection(), 'quiet small');
  const collection = picker('Collection', collectionLabels);
  const collectionKey = () => collection.value as keyof typeof collections;
  collection.onchange = () => {
    if (collection.value !== 'custom') {
      customPlan = undefined;
      customOption.remove();
    }
    populate();
  };
  const customOption = h('option', { value: 'custom' }, 'Custom collection');
  const visiblePhotos = (): SavedPhoto[] => browsingSaved ?
    photos.filter(p => filter.value !== 'favorites' || p.favorite) : session.shots;
  const currentShot = () => browsingSaved ? undefined : session.shots.find(p => p.name === active);
  const isShot = (photo: SavedPhoto): photo is CollectionShot => 'initial' in photo;
  const included = (photo: SavedPhoto) => isShot(photo) ? photo.included : selectedSaved.has(photo.name);
  function include(photo: SavedPhoto, value: boolean) {
    if (isShot(photo)) photo.included = value;
    else if (value) selectedSaved.add(photo.name);
    else selectedSaved.delete(photo.name);
  }
  filter.onchange = async () => {
    if (!await canLeave()) { filter.value = filter.value === 'saved' ? 'favorites' : 'saved'; return; }
    selectedSaved.clear();
    showPhoto(visiblePhotos()[0]);
  };
  let active = '';
  let draft = defaultPhoto([1, 1, 1]);
  let scene = draft;
  let original = draft;
  let visible = false;
  let busy = false;
  let orbitOpen = false;
  let pendingRefresh = false;
  let previewTimer: number | undefined;
  let thumbnailTimer: number | undefined;
  let thumbnails = new WeakMap<Photo, string>();

  const build = picker('Build', {});
  const version = picker('Version', {});
  const title = h('strong');
  const framing = h('span', { class: 'st-framing' });
  const info = h('span', { class: 'st-info' });
  const canvas = h('canvas', { width: '600', height: '900', 'aria-label': 'Portrait preview' });
  const thumbnailCanvas = h('canvas', { width: '128', height: '192' });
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
  const orbit = button('Orbit video…', async () => {
    if (!current || !content || busy) return;
    lock(true);
    clearTimeout(thumbnailTimer);
    thumbnailTimer = undefined;
    orbitOpen = true;
    try { await orbitDialog(ctx, current, content, files, orbitLocation); }
    catch (e) { error(e); }
    finally { orbitOpen = false; lock(false); preview(); queueThumbnail(); }
  }, 'st-orbit-open');
  const single = button('Export PNG', () => void runExport(false));
  const batch = button('Export selected', () => void runExport(true), 'primary');
  const folder = button('Open folder', () => {
    if (current) void api.studioFolder(current).catch(error);
  }, 'quiet small');
  const all = button('Select all', () => {
    const list = visiblePhotos();
    const select = !list.every(included);
    for (const photo of list) include(photo, select);
    drawGallery();
  }, 'quiet small');
  const fresh = button('+ New', async () => {
    if (content && await canLeave()) showPhoto();
  });
  const defaults = () => defaultPhoto(content?.volume.size ?? [1, 1, 1]);
  const inspector = controls(
    { read: () => draft, edit, defaults: () => currentShot()?.initial ?? defaults() },
    { read: () => scene, edit: change => edit(change, true), defaults }, () => content!.volume.size);
  inspector.scene.append(button('Landscape library…', () => void openLibrary(false), 'st-library-open'));
  const addLandscape = button('Landscape library', () => void openLibrary(true), 'st-add-landscape');
  addLandscape.title = 'Save current scenery or import a landscape';
  inspector.places.append(addLandscape);
  const applyLight = button('Apply lighting to all shots', () => {
    for (const shot of session.shots) {
      if (shot.name !== active) shot.settings = withLighting(shot.settings, draft);
    }
    drawGallery();
  }, 'st-library-open');
  inspector.illumination.append(applyLight);
  const reset = button('Reset shot', () => {
    const shot = currentShot();
    if (shot) edit(shot.initial);
  }, 'quiet small');
  const left = h('aside', { class: 'st-controls st-setup' },
    h('section', { class: 'st-collection' }, h('header', {}, h('strong', {}, 'Collection'), customize), collection),
    inspector.landscape);
  gestures(canvas, () => draft, edit);
  const top = h('header', { class: 'st-bar' }, h('h2', {}, 'Studio'), build, version,
    h('nav', { 'aria-label': 'Studio' }, browse, saved, orbit), h('span', { class: 'spacer' }), folder, all, batch);
  const actions = h('div', { class: 'st-actions' }, save, copy, single);
  const stage = h('main', { class: 'st-stage' },
    h('header', {}, title, framing, reset, guides), h('div', { class: 'st-mat' }, frame, notice),
    h('footer', {}, h('span', {}, 'PNG · 1000 × 1500'), actions, info));
  const tools = h('header', { class: 'st-tools' }, filter, fresh);
  const strip = h('aside', { class: 'st-library', 'aria-label': 'Photos' }, tools, gallery,
    h('div', { class: 'st-selection' }, h('small', {}, 'Checked shots export together')));
  const panels = h('div', { class: 'st-panels' }, left, inspector.element);
  const studio = h('div', { class: 'st' }, top, panels, stage, strip);
  const empty = h('div', { class: 'area-gate' }, h('div', { class: 'gate-card' }, h('h2', {}, 'No Versions to photograph'),
    h('p', {}, 'Studio opens a finished Version from your Workspace.'), button('Go to Builds', () => ctx.nav.showArea('builds'), 'primary')));
  root.replaceChildren(studio, empty);
  studio.hidden = empty.hidden = true;
  sync();

  function error(e: unknown) { toast.show(message(e), { duration: 8000 }); }
  function dirty() {
    return !sameSettings(original, draft);
  }
  async function fetchTerrain(name: string) {
    if (!current || !content || loaded.has(name)) return;
    const file = await api.studioTerrain(current, { kind: 'read', name });
    if (file) {
      content.addTerrain(name, file.bytes);
      loaded.add(name);
    }
  }
  async function openLibrary(group: boolean) {
    const ref = current;
    if (!content || !ref || busy) return;
    const source = group ? scene : draft;
    const action = await libraryDialog(modal, terrainNames, source.terrain ? undefined : name => content!.snapshotTerrain(name, source));
    if (!action || ref !== current) return;
    lock(true);
    status('Preparing landscape…');
    try {
      const file = await api.studioTerrain(ref, action);
      if (file) {
        content.addTerrain(file.name, file.bytes);
        loaded.add(file.name);
        terrainNames.push(file.name);
        inspector.library(terrainNames.sort());
        // The saved snapshot already includes the current placement and facing.
        const relative = (angle: number) => (angle - source.rotation + 540) % 360 - 180;
        const next = { ...source, terrain: file.name, landscape: 'meadow' as const, variation: 0,
          orbit: relative(source.orbit), sun: relative(source.sun), rotation: 0, east: 0, south: 0 };
        if (group) setScene(next);
        else updateDraft(next);
        toast.show('Saved landscapes/' + file.name + '.litematic');
      }
    } catch (e) { error(e); }
    finally { lock(false); status(); sync(); preview(); queueThumbnail(); }
  }
  async function canLeave() {
    return !busy && (!browsingSaved || !dirty() ||
      await modal.confirm('Unsaved changes', 'Discard the adjustments to this photograph?', 'Discard'));
  }
  async function navigate(toSaved: boolean) {
    if (browsingSaved === toSaved || !content || !await canLeave()) return;
    if (toSaved) lastShot = active;
    browsingSaved = toSaved;
    gallery.scrollTop = gallery.scrollLeft = 0;
    panels.scrollTop = 0;
    showPhoto((toSaved ? undefined : session.shots.find(p => p.name === lastShot)) ?? visiblePhotos()[0]);
  }
  function sync() {
    const shot = currentShot();
    const stored = photos.find(p => p.name === active);
    const changed = shot ? !sameSettings(shot.initial, draft) : dirty();
    left.hidden = browsingSaved;
    tools.hidden = !browsingSaved;
    applyLight.hidden = browsingSaved || session.shots.length < 2;
    reset.hidden = !shot;
    reset.disabled = !changed;
    studio.dataset.view = browsingSaved ? 'saved' : 'collection';
    browse.setAttribute('aria-pressed', String(!browsingSaved));
    saved.setAttribute('aria-pressed', String(browsingSaved));
    saved.textContent = 'Saved photos (' + photos.length + ')';
    title.textContent = (shot && draft.preset ? presets[draft.preset] : active || 'New photograph') +
      (changed ? shot ? ' · Edited' : ' •' : '');
    save.textContent = stored ? 'Save changes' : 'Save photo';
    copy.hidden = !stored;
    copy.textContent = stored && !sameSettings(stored.settings, draft) ? 'Save as…' : 'Duplicate';
    collection.disabled = customize.disabled = !content;
    save.disabled = !content || (!!stored && sameSettings(stored.settings, draft));
    orbit.disabled = single.disabled = !content;
    framing.hidden = !current || !content;
    if (current && content) {
      const output = photoExport(draft, content.volume.size, shotName({ name: active || draft.preset || draft.landscape, settings: draft }));
      framing.textContent = locationLabel(draft) + ' · ' + draft.light;
      framing.title = single.title = photoFileName(current, output);
    }
    info.textContent = current ? 'exports/' + versionLabel(current.number) : '';
    const list = visiblePhotos();
    const count = list.filter(included).length;
    all.textContent = count === list.length ? 'Clear selection' : 'Select all';
    all.hidden = !list.length;
    batch.textContent = count ? 'Export ' + count + (count === 1 ? ' photo' : ' photos') : 'Export selected';
    batch.disabled = !content || !count;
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
      if (currentShot()) {
        thumbnailCanvas.getContext('2d')!.drawImage(canvas, 0, 0, 128, 192);
        setThumbnail(active, draft, thumbnailCanvas.toDataURL());
      }
      frame.hidden = false;
      status();
    } catch (e) {
      rendered = undefined;
      frame.hidden = true;
      status(message(e));
    }
  }
  function edit(change: Partial<Photo>, group = false) {
    if (!content || busy) return;
    if (change.terrain && !loaded.has(change.terrain)) {
      lock(true);
      const ref = current;
      void fetchTerrain(change.terrain).catch(error).finally(() => {
        lock(false);
        if (ref === current && loaded.has(change.terrain!)) edit(change, group);
        else sync();
        queueThumbnail();
      });
      return;
    }
    const next = { ...(group ? scene : draft), ...change };
    for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
      const [lo, hi] = limits[key];
      next[key] = Math.min(hi, Math.max(lo, Math.round(next[key])));
    }
    if (group) {
      setScene(next, change);
      return;
    }
    updateDraft(next);
    sync();
    // Keep painting during a drag. Only pause to coalesce changes that replant the landscape.
    if (rendered && landscapeKey(rendered) !== landscapeKey(draft)) {
      clearTimeout(previewTimer);
      previewTimer = window.setTimeout(preview, 140);
    } else if (previewTimer === undefined) previewTimer = window.setTimeout(preview, 40);
  }
  function updateDraft(next: Photo) {
    draft = next;
    const shot = currentShot();
    if (shot) {
      shot.settings = next;
      const card = gallery.querySelector<HTMLButtonElement>('.st-card > button:first-child[aria-pressed=true]');
      if (card && current && content) card.title = photoFileName(current, photoExport(next, content.volume.size, shotName(shot)));
      card?.classList.toggle('edited', !sameSettings(shot.initial, next));
      const label = card?.querySelector('b');
      if (label) label.textContent = next.preset ? presets[next.preset] : shot.name;
    }
  }
  function setScene(next: Photo, change: Partial<Photo> = next) {
    const previous = scene;
    const previousPlan = customPlan;
    try {
      scene = next;
      if (previousPlan) {
        customPlan = { ...previousPlan };
        if ('landscape' in change || 'terrain' in change) customPlan.locations = [locationId(scene)];
        if ('rotation' in change) customPlan.rotations = [scene.rotation];
        if ('variation' in change) customPlan.variations = [scene.variation];
      }
      populate('east' in change || 'south' in change || 'variation' in change);
    } catch (e) {
      scene = previous;
      customPlan = previousPlan;
      sync();
      error(e);
    }
  }
  function plan(): CollectionPlan {
    return customPlan ?? scenePlan(scene, collectionKey());
  }
  function populate(deferPreview = false) {
    if (!content) return;
    const preset = currentShot()?.initial.preset;
    session.populate(content.volume.size, plan(), scene, photos);
    const photo = session.shots.find(p => p.name === active) ??
      session.shots.find(p => p.initial.preset === preset) ?? session.shots[0]!;
    if (!browsingSaved) showPhoto(photo, deferPreview);
  }
  async function customizeCollection() {
    const ref = current;
    if (!content || !ref || busy) return;
    const next = await collectionDialog(modal, scene, terrainNames, plan());
    if (!next || current !== ref) return;
    lock(true);
    try {
      for (const place of next.locations) if (place.startsWith('file:')) await fetchTerrain(place.slice(5));
      customPlan = next;
      collection.append(customOption);
      collection.value = 'custom';
      const first = next.locations[0]!;
      scene = { ...scene, rotation: next.rotations[0]!, variation: next.variations[0]!,
        terrain: first.startsWith('file:') ? first.slice(5) : undefined,
        landscape: first.startsWith('file:') ? 'meadow' : first as Photo['landscape'] };
      populate();
    } catch (e) { error(e); }
    finally { lock(false); preview(); queueThumbnail(); }
  }

  function setThumbnail(name: string, settings: Photo, url: string) {
    thumbnails.set(settings, url);
    const image = gallery.querySelector<HTMLImageElement>('img[data-name="' + name + '"]');
    if (image) image.src = url;
  }

  // Paint one thumbnail per turn so a long collection never holds the editor hostage.
  function queueThumbnail() {
    clearTimeout(thumbnailTimer);
    thumbnailTimer = undefined;
    if (!visible || !content || busy) return;
    const next = visiblePhotos().find(p => !thumbnails.has(p.settings));
    if (!next) return;
    thumbnailTimer = window.setTimeout(() => {
      thumbnailTimer = undefined;
      if (previewTimer !== undefined || thumbnails.has(next.settings)) return queueThumbnail();
      try {
        setThumbnail(next.name, next.settings, draw(next.settings, 128).toDataURL());
      } catch (e) { thumbnails.set(next.settings, ''); error(e); }
      queueThumbnail();
    }, 75);
  }
  function drawGallery() {
    gallery.replaceChildren();
    const list = visiblePhotos();
    if (!list.length) gallery.append(h('p', {}, filter.value === 'favorites' ? 'Star a shot to keep it here.' :
      'Save your first composition to reuse it across Versions of this Build.'));
    for (const photo of list) {
      const { name, settings } = photo;
      const check = h('input', { type: 'checkbox', 'aria-label': 'Include ' + name + ' in export', title: 'Include in export' });
      check.checked = included(photo);
      check.onchange = () => {
        include(photo, check.checked);
        sync();
      };
      const thumb = h('img', { alt: '', 'data-name': name, src: thumbnails.get(settings) || undefined });
      const filename = current && content ? photoFileName(current, photoExport(settings, content.volume.size, shotName(photo))) : name;
      const label = !browsingSaved && settings.preset ? presets[settings.preset] : name;
      const initial = isShot(photo) ? photo.initial : undefined;
      const open = h('button', { type: 'button', 'aria-pressed': String(active === name), title: filename,
        class: initial && !sameSettings(initial, settings) ? 'edited' : '' },
        thumb, h('span', {}, h('b', {}, label), h('small', {}, locationLabel(settings)), h('small', {}, settings.light)));
      open.onclick = async () => { if (active !== name && await canLeave()) showPhoto(photo); };
      const starred = photos.find(p => p.name === name)?.favorite;
      const star = button(starred ? '★' : '☆', () => void favorite(photo), 'st-star');
      star.title = starred ? 'Remove from favorites' : 'Save as favorite';
      star.setAttribute('aria-label', star.title + ' ' + name);
      star.setAttribute('aria-pressed', String(!!starred));
      gallery.append(h('div', { class: 'st-card' }, open, check, star));
    }
    sync();
    queueThumbnail();
  }
  function remember(photo: SavedPhoto) {
    const index = photos.findIndex(p => p.name === photo.name);
    if (index === -1) photos.push(photo);
    else photos[index] = photo;
  }
  async function favorite(photo: SavedPhoto) {
    if (!current || !content || busy) return;
    const stored = photos.find(p => p.name === photo.name);
    const next = { name: photo.name, settings: stored?.settings ?? photo.settings,
      favorite: !stored?.favorite, size: content.volume.size };
    lock(true);
    try {
      await api.studioSave(current, next, !!stored);
      remember(next);
      if (filter.value === 'favorites' && !next.favorite) selectedSaved.delete(photo.name);
    } catch (e) { error(e); }
    finally { lock(false); drawGallery(); preview(); }
  }
  function showPhoto(photo?: SavedPhoto, deferPreview = false) {
    active = photo?.name ?? '';
    original = draft = photo?.settings ?? defaults();
    drawGallery();
    if (deferPreview) {
      clearTimeout(previewTimer);
      previewTimer = window.setTimeout(preview, 140);
    } else preview();
    gallery.querySelector('button[aria-pressed=true]:first-child')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  async function savePhoto(asNew: boolean) {
    const ref = current;
    if (!ref || busy || !content) return;
    const stored = asNew ? undefined : photos.find(p => p.name === active);
    let name = active;
    if (!name || asNew) {
      const answer = await modal.prompt(asNew ? 'Duplicate photograph' : 'Save photograph', 'Photo name',
        active ? active + '-copy' : draft.preset ?? '', 'Save', text => {
          const id = slugify(text);
          return photoNameProblem(id) ?? (photos.some(p => p.name === id) || session.hasName(id) ? 'That name is already used.' : undefined);
        });
      if (!answer || ref !== current) return;
      name = slugify(answer);
    }
    lock(true);
    const photo = { name, settings: draft, favorite: !!stored?.favorite, size: content.volume.size };
    try {
      await api.studioSave(ref, photo, !!stored);
      remember(photo);
      if (!active || asNew) { browsingSaved = true; filter.value = 'saved'; selectedSaved.clear(); }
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
    const jobs = multiple ? visiblePhotos().filter(included).map(p =>
      p.name === active ? { ...p, settings: draft } : p) : [{ name: active || draft.preset || draft.landscape, settings: draft }];
    if (!jobs.length) return;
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
        lastPath = await api.studioExport(ref, photoExport(job.settings, size, shotName(job)), new Uint8Array(await blob.arrayBuffer()));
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
      session = new CollectionSession();
      selectedSaved.clear();
      thumbnails = new WeakMap();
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
    if (!same) browsingSaved = false;
    session = new CollectionSession();
    lastShot = '';
    customPlan = undefined;
    customOption.remove();
    selectedSaved.clear();
    filter.value = 'saved';
    current = ref;
    modified = revision;
    rendered = undefined;
    content?.dispose();
    content = undefined;
    thumbnails = new WeakMap();
    if (!same) {
      active = '';
      original = scene = draft = defaults();
    }
    photos = [];
    gallery.replaceChildren();
    try {
      const data = await api.studioLoad(ref);
      orbitLocation = data.orbitLocation;
      pinnedClient = data.gameFiles?.clientHash;
      content = await buildContent(data.bytes, data.gameFiles ?? await files, data.name);
      await content.prepareLandscapes(api);
      terrainNames = data.landscapes;
      inspector.library(terrainNames);
      loaded.clear();
      photos = data.photos.map(p => fitSaved(p, content!.volume.size));
      for (const p of [...photos.map(photo => photo.settings), ...(same ? [scene, draft] : [])]) {
        if (p.terrain && terrainNames.includes(p.terrain)) await fetchTerrain(p.terrain).catch(error);
      }
      if (data.warnings.length) error(data.warnings.join('\n'));
      store.markSeen(ref);
      if (!same) scene = { ...defaults(), landscape: suggestedLocation(content.volume) };
      populate();
      if (browsingSaved && !dirty()) {
        if (!photos.some(p => p.name === active)) active = '';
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
    let reload = false;
    if (current && current.build === ref.build && current.number === ref.number) {
      try {
        const {draft} = await api.publication(ref, {kind:'status'});
        reload = pinnedClient !== (draft?.number === ref.number ? draft.clientHash : undefined);
      } catch (e) { error(e); return; }
    }
    if (current && (reload || current.build !== ref.build || current.number !== ref.number)) {
      if (current.build !== ref.build && !await canLeave()) { refresh(); return; }
      if (session.hasUnsavedEdits(photos) && !await modal.confirm('Leave collection?', 'Switching versions clears unsaved edits. Saved photos and exported PNGs stay available.', 'Continue')) {
        refresh();
        return;
      }
    }
    if (reload) modified = -1;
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
    idle: () => (!busy || (orbitOpen && modal.isOpen)) && previewTimer === undefined && thumbnailTimer === undefined,
  };
}
