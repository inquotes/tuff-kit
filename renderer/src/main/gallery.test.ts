import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { encode } from 'fast-png';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { StudioFiles } from './studio.ts';
import { galleryState, readGallery, saveGallery } from '../node/publication/gallery.ts';

let root: string;
let studio: StudioFiles;
const source = { dir: '', version: 'v002', sha256: 'a'.repeat(64) };
const ref = () => ({ workspace: root, build: 'house', number: 2 });
const png = (r: number) => encode({ width: 1, height: 1, channels: 3, data: new Uint8Array([r, 0, 0]) });
const hero = { landscape: 'lake', name: 'hero', framing: 'standard' } as const;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'gallery-'));
  source.dir = join(root, 'builds', 'house');
  await mkdir(join(source.dir, 'release'), { recursive: true });
  studio = new StudioFiles({
    current: root,
    versionFile: async () => ({ ok: true, file: join(source.dir, 'house_v002.litematic') }),
  });
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it('reopens the exact numbered Studio export as cover and keeps only the selected photos, in order', async () => {
  await studio.export(ref(), hero, png(1));
  const cover = await studio.export(ref(), hero, png(2));
  const last = await studio.export(ref(), { ...hero, framing: 'custom' }, png(3));
  await studio.export(ref(), { ...hero, landscape: 'meadow' }, png(4));
  const { candidates, token } = await galleryState(source);
  expect(candidates).toHaveLength(4);
  const photos = [cover, last].map((path, i) => ({
    ...candidates.find(c => c.file === basename(path))!, id: i ? 'rear' : 'cover', alt: i ? 'Garden' : 'Porch',
  }));
  await saveGallery(source, { token, landscape: 'lakeside', photos });
  const review = await readGallery(source);
  expect(review.errors).toEqual([]);
  expect(review.gallery).toEqual({ landscape: 'lakeside', photos: ['cover', 'rear'] });
  expect(review.files).toEqual({ 'photo-cover.png': cover, 'photo-rear.png': last });
  expect(review.assets['cover']).toEqual({
    file: 'photo-cover.png', kind: 'photo', alt: 'Porch', bytes: png(2).length, sha256: photos[0]!.sha256,
  });
  const reopened = await galleryState(source);
  await saveGallery(source, { ...reopened, photos: reopened.photos.reverse() });
  expect((await readGallery(source)).gallery.photos).toEqual(['rear', 'cover']);
});

it('reports changes and missing exports, and only accepts a deliberate replacement with the same ID', async () => {
  const path = await studio.export(ref(), hero, png(1));
  const choose = async () => {
    const { candidates, token } = await galleryState(source);
    await saveGallery(source, { token, landscape: 'lakeside', photos: [{ ...candidates[0]!, id: 'front', alt: 'Door' }] });
  };
  await choose();
  const old = await galleryState(source);
  await writeFile(path, png(2));
  expect((await readGallery(source)).errors.join()).toMatch(/changed/);
  await expect(saveGallery(source, old)).rejects.toThrow(/changed/);
  await choose();
  const review = await readGallery(source);
  expect(review.errors).toEqual([]);
  expect(review.assets['front']?.sha256).not.toBe(old.photos[0]!.sha256);
  expect(review.warnings.join()).toMatch(/front.*alt.*framing/);
  await expect(saveGallery(source, old)).rejects.toThrow(/reopen/i);
  expect((await readGallery({ ...source, version: 'v003' })).errors.join()).toMatch(/v003/);
  await rm(path);
  expect((await readGallery(source)).errors.join()).toMatch(/missing/);
});

it('offers Studio when the selected Version has no photos, and rejects another Version or landscape', async () => {
  const { token, candidates } = await galleryState(source);
  expect(candidates).toEqual([]);
  expect((await readGallery(source)).errors.join()).toMatch(/Studio/);
  await studio.export(ref(), hero, png(1));
  const photo = { ...(await galleryState(source)).candidates[0]!, id: 'hero', alt: 'A cottage' };
  const edits = { token, landscape: 'lakeside', photos: [photo] };
  await expect(saveGallery(source, { ...edits, landscape: 'desert' })).rejects.toThrow(/landscape/);
  for (const file of ['v001_house_lakeside_standard.png', '../other.png', 'v002_other_lakeside_custom.png']) {
    await expect(saveGallery(source, { ...edits, photos: [{ ...photo, file }] })).rejects.toThrow(/v002/);
  }
  await expect(saveGallery(source, { ...edits, photos: [photo, photo] })).rejects.toThrow(/duplicate/i);
  await expect(saveGallery(source, { ...edits, photos: [{ ...photo, id: '../hero' }] })).rejects.toThrow(/ID/);
  await saveGallery(source, edits);
  await saveGallery(source, { ...await galleryState(source), photos: [] });
  expect((await readGallery(source)).gallery.photos).toEqual([]);
});

it('ignores malformed PNGs and rejects redirected exports, including after a selection', async () => {
  await studio.export(ref(), hero, png(1));
  await studio.export(ref(), hero, png(2).slice(0, 8));
  const state = await galleryState(source);
  expect(state.candidates).toHaveLength(1);
  expect(state.errors.join()).toMatch(/02.png/);
  await saveGallery(source, { ...state, landscape: 'lakeside', photos: [{ ...state.candidates[0]!, id: 'hero', alt: 'House' }] });
  const folder = join(source.dir, 'exports');
  const target = join(root, 'displaced');
  await rename(folder, target);
  await symlink(target, folder, 'junction');
  expect((await galleryState(source)).candidates).toEqual([]);
  expect((await readGallery(source)).errors.join()).toMatch(/link/);
  expect((await readGallery(source)).files).toEqual({});
});

it('loads the pinned client for Studio on this Version only', async () => {
  const { litematic } = await import('../core/schematic/test-litematic.ts');
  const { zipSync, strToU8 } = await import('fflate');
  const { pinSource } = await import('../node/publication/source.ts');
  const jar = join(root,'client.jar');
  await writeFile(jar,zipSync({'version.json':strToU8('{"id":"26.4","world_version":5136}')}));
  for (const n of [1,2]) await writeFile(join(source.dir,'house_v00'+n+'.litematic'),litematic([{
    name:'floor',position:[0,0,0],size:[1,1,1],table:[{name:'minecraft:stone'}],cells:[0],
  }],{dataVersion:5136,name:'House v00'+n}));
  await pinSource(source.dir,2,'26.4',jar);
  expect((await studio.load(ref())).gameFiles?.targetVersion).toBe('26.4');
  expect((await studio.load({...ref(),number:1})).gameFiles).toBeUndefined();
});
