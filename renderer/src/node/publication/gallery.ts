import { lstat, readFile, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { checkedEnvironment } from '../../core/environment.ts';
import type { Scene } from './prepare.ts';
import { landscapes, lighting, photoNameProblem } from '../../core/photo.ts';
import { hash, readJson, validId, writeJson } from './files.ts';
import type { Asset, ReleaseSource } from './source.ts';

type Selection = Pick<ReleaseSource, 'dir' | 'version' | 'sha256'>;
interface Photo { file: string; sha256: string; id: string; alt: string; replaced?: boolean }
interface Gallery { recipe?: Scene; landscape: string; photos: Photo[] }
interface SavedGallery extends Gallery { version: string; schematic: string }
interface Candidate { file: string; landscape: string; sha256: string; preview?: string }
export interface GalleryEdits extends Gallery { token: string }
export interface GalleryState extends GalleryEdits { candidates: Candidate[]; errors: string[]; mismatched?:boolean }

function mismatched(source:Selection, saved?:SavedGallery) {
  return !!saved && (source.version !== saved.version || source.sha256 !== saved.schematic);
}

const pathOf = ({ dir }: Selection) => join(dir, 'release', 'gallery.json');
const folderOf = ({ dir, version }: Selection) => join(dir, 'exports', version);

// photoFileName includes optional shot and collision suffixes. Keep the entire
// name even when a numbered shot is indistinguishable from a second export.
function landscapeOf(source: Selection, file: string): string | undefined {
  const prefix = source.version + '_' + basename(source.dir) + '_';
  if (!file.startsWith(prefix)) return;
  const match = /^([a-z0-9-]+)_(standard|custom)(?:_([a-z0-9-]+))?(?:_\d{2,})?\.png$/.exec(file.slice(prefix.length));
  if (!match || photoNameProblem(match[1]!) || (match[3] && photoNameProblem(match[3]))) return;
  return match[1];
}

async function current(source: Selection) {
  const saved = await readJson<SavedGallery>(pathOf(source));
  const token = hash(JSON.stringify([source.version, source.sha256, saved]));
  return { saved, token };
}

async function exportsFolder(source: Selection): Promise<string | undefined> {
  const folder = folderOf(source);
  for (const dir of [join(source.dir, 'exports'), folder]) {
    const info = await lstat(dir).catch(e => {
      if (e.code !== 'ENOENT') throw e;
      return undefined;
    });
    if (!info) return;
    if (!info.isDirectory()) throw Error('Studio exports must be in folders without links.');
  }
  return folder;
}

async function readPhoto(path: string): Promise<Buffer> {
  const info = await lstat(path);
  if (!info.isFile() || info.size > 32 * 1024 * 1024) throw Error('Expected a regular Studio PNG up to 32 MiB.');
  const png = await readFile(path);
  if (png.length < 45 || !png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
      png.toString('ascii', png.length - 8, png.length - 4) !== 'IEND') {
    throw Error('Expected a complete PNG.');
  }
  return png;
}

export async function galleryState(source: Selection, thumbnail?: (png: Buffer) => string): Promise<GalleryState> {
  const { saved, token } = await current(source);
  const candidates: Candidate[] = [];
  const errors: string[] = [];
  const folder = await exportsFolder(source).catch(e => { errors.push(e.message); return undefined; });
  if (folder) for (const file of (await readdir(folder)).sort()) {
    const landscape = landscapeOf(source, file);
    if (!landscape) continue;
    try {
      const png = await readPhoto(join(folder, file));
      candidates.push({ file, landscape, sha256: hash(png), preview: thumbnail?.(png) });
    } catch (e) {
      errors.push(file + ' - ' + (e as Error).message);
    }
  }
  return { token, candidates, errors, recipe: saved?.recipe, photos: saved?.photos ?? [], landscape: saved?.landscape ?? '', mismatched:mismatched(source,saved) };
}

export async function saveGallery(source: Selection, edits: GalleryEdits): Promise<void> {
  const { saved: previous, token } = await current(source);
  if (token !== edits.token) throw Error('The Gallery changed. Reopen the Release before saving.');
  const photos = edits.photos.map(({ id, alt, file, sha256 }) => {
    const old = previous?.photos.find(photo => photo.id === id);
    const replaced = old && (old.replaced || old.file !== file || old.sha256 !== sha256);
    return { id, alt, file, sha256, ...(replaced ? { replaced } : {}) };
  });
  const saved: SavedGallery = { version: source.version, schematic: source.sha256, landscape: edits.landscape, photos };
  const recipe = edits.recipe ?? (previous?.landscape === edits.landscape ? previous.recipe : undefined);
  if (recipe && Object.hasOwn(landscapes, recipe.landscape) &&
      (recipe.light === 'auto' || Object.hasOwn(lighting, recipe.light))) {
    saved.recipe = { landscape: recipe.landscape, light: recipe.light, ...checkedEnvironment(recipe) };
  }
  const { errors } = await checkGallery(source, saved);
  if (errors.length) throw Error(errors.join('\n'));
  await writeJson(pathOf(source), saved);
}

export async function readGallery(source: Selection) {
  const review = await checkGallery(source, (await current(source)).saved);
  if (!review.gallery.photos.length) review.errors.push('Choose a cover. Export photos from Studio for ' + source.version + ' if needed.');
  for (const [id, photo] of Object.entries(review.assets)) {
    if (!photo.alt.trim()) review.errors.push('Describe ' + id + ' in its alt text.');
  }
  return review;
}

async function checkGallery(source: Selection, saved?: SavedGallery) {
  const assets: Record<string, Asset> = {};
  const files: Record<string, string> = {};
  const errors: string[] = [], warnings: string[] = [];
  const landscape = saved?.landscape ?? '';
  const gallery = {
    landscape: /^\d/.test(landscape) ? 'terrain-' + landscape : landscape,
    photos: saved?.photos.map(p => p.id) ?? [],
  };
  if (mismatched(source,saved)) {
    errors.push('Select photos for ' + source.version + ' and recheck framing, alt text and references.');
  }
  const seen = new Set<string>();
  const folder = await exportsFolder(source).catch(e => { errors.push(e.message); return undefined; });
  for (const photo of saved?.photos ?? []) {
    if (!validId(photo.id) || typeof photo.alt !== 'string') {
      errors.push('Each photo needs a lowercase ID starting with a letter, and an alt text field.');
      continue;
    }
    if (seen.has(photo.id) || seen.has(photo.file)) {
      errors.push('Duplicate photo ID or source for ' + photo.id);
      continue;
    }
    seen.add(photo.id);
    seen.add(photo.file);
    if (typeof photo.file !== 'string' || !landscape || landscapeOf(source, photo.file) !== landscape) {
      errors.push(photo.id + ' must be a Studio export for ' + source.version + ' in the selected landscape.');
      continue;
    }
    const path = join(folderOf(source), photo.file);
    const png = folder && await readPhoto(path).catch(e => {
      if (e.code !== 'ENOENT') errors.push(photo.file + ' - ' + e.message);
      return undefined;
    });
    if (!png || hash(png) !== photo.sha256) {
      errors.push(photo.file + (png ? ' changed' : ' is missing') + '. Choose a replacement or restore the original.');
      continue;
    }
    if (photo.replaced) warnings.push(photo.id + ' was replaced. Check alt text, framing and every use of this photo.');
    const file = 'photo-' + photo.id + '.png';
    assets[photo.id] = { file, alt: photo.alt, kind: 'photo', bytes: png.length, sha256: photo.sha256 };
    files[file] = path;
  }
  return { gallery, assets, files, errors, warnings };
}
