import { afterEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { strToU8, zipSync } from 'fflate';
import { encode } from 'fast-png';
import { litematic } from '../../core/schematic/test-litematic.ts';
import { openSource, pinSource } from './source.ts';
import { writeJson } from './files.ts';
import { galleryState, saveGallery } from './gallery.ts';
import { approve, correct, review, exportRelease } from './review.ts';

const roots: string[] = [];
afterEach(async () => {
  for (const dir of roots.splice(0)) await rm(dir, {recursive:true, force:true});
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'release-'));
  roots.push(root);
  const dir = join(root, 'tile');
  const out = join(dir, 'exports', 'v001');
  const release = join(dir, 'release');
  await mkdir(out, {recursive:true});
  await mkdir(join(release,'icons'), {recursive:true});
  const file = join(dir, 'tile_v001.litematic');
  await writeFile(file, litematic([{ name:'floor', position:[0,0,0], size:[1,1,1],
    table:[{name:'minecraft:air'}, {name:'minecraft:stone'}], cells:[1] }], {name:'Tile v001'}));
  const jar = join(root, 'client.jar');
  await writeFile(jar, zipSync({'version.json':strToU8('{"id":"26.3","world_version":5023}')}));
  const source = await pinSource(dir, 1, '26.3', jar);
  const png = encode({width:1,height:1,channels:4,data:new Uint8Array([48,32,64,255])});
  const photo = join(out,'v001_tile_lakeside_custom.png');
  await writeFile(photo, png);
  await writeFile(join(release,'icons','stone.png'), png);
  await writeJson(join(release,'materials.json'), {bases:['stone'],display:{stone:{
    name:'Stone',stack:64,icon:'stone.png',reason:'Synthetic art'}}});
  const { token, candidates } = await galleryState(source);
  await saveGallery(source, {token, landscape:'lakeside', photos:[{...candidates[0]!,id:'hero',alt:'Tile'}]});
  const writing = {
    page:{title:'Tile',category:'Floor',summary:'One block',archetypes:['architectural'],credits:[{creator:'A',contribution:'Floor'}]},
    evidence:{sha256:source.sha256,claims:[{claim:'Tile',source:'Private plan',kind:'file'}],gaps:'',questions:[] as string[]},
  };
  const save = () => writeJson(join(release,'writing.json'), writing);
  await save();
  return {dir, source, photo, file, save, writing};
}

it('blocks open questions, binds approval to warning review and prevents a stale editor action', async () => {
  const {dir, writing, save} = await fixture();
  const first = await review(dir);
  expect(first.errors).toEqual([]);
  expect(first.warnings.join()).toMatch(/notes/);
  expect(first.suggestions.join()).toMatch(/tour/);
  await expect(approve(dir, first.token, [])).rejects.toThrow(/review/i);
  writing.evidence.questions.push('Confirm author');
  await save();
  await expect(approve(dir, first.token, first.checks)).rejects.toThrow();
  const incomplete = await review(dir);
  expect(incomplete.errors.join()).toContain('Confirm author');
  await expect(approve(dir, incomplete.token, incomplete.checks)).rejects.toThrow();
});

it('exports only reviewed files, repeats unchanged and preserves the last good copy on tampering', async () => {
  const {dir, photo, file} = await fixture();
  const first = await review(dir);
  await expect(exportRelease(dir)).rejects.toThrow(/approv/i);
  await approve(dir, first.token, first.checks);
  const bundle = await exportRelease(dir);
  expect(await exportRelease(dir)).toEqual(bundle);
  const manifest = await readFile(join(bundle,'release.json'),'utf8');
  expect(manifest).not.toContain('Private plan');
  expect(await readdir(bundle)).toHaveLength(4);
  expect(await readFile(join(bundle, 'tile-v001.litematic'))).toEqual(await readFile(file));
  await writeFile(photo,'changed');
  await expect(exportRelease(dir)).rejects.toThrow();
  expect(await readFile(join(bundle,'release.json'),'utf8')).toEqual(manifest);
});

it('retains identity across a photo correction, new result and later geometry change', async () => {
  const {dir,source,photo,writing,save} = await fixture();
  const first = await review(dir);
  await approve(dir, first.token, first.checks);
  await writeFile(photo,encode({width:1,height:1,channels:4,data:new Uint8Array([120,1,9,255])}));
  const {candidates,token} = await galleryState(source);
  await saveGallery(source,{token,landscape:'lakeside',photos:[{...candidates[0]!,id:'hero',alt:'Reframed tile'}]});
  const correction = await review(dir);
  expect(correction.approved).toBe(false);
  expect(correction.manifest.revision).toBe(2);
  expect(correction.manifest.schematic).toEqual(first.manifest.schematic);
  expect(correction.changes.join()).toContain('hero');
  expect(correction.manifest.assets.hero!.sha256).not.toEqual(first.manifest.assets.hero!.sha256);
  await approve(dir,correction.token,correction.checks);
  writing.evidence.claims.push({kind:'gameplay',source:'Test log',claim:'Walked across the floor'});
  await save();
  const result = await review(dir);
  expect(result.approved).toBe(false);
  expect(result.changes.join()).toContain('Evidence');
  expect(result.manifest.revision).toBe(3);
  await writeFile(join(dir,'tile_v002.litematic'),litematic([{name:'longer',position:[0,0,0],size:[2,1,1],
    table:[{name:'minecraft:air'},{name:'minecraft:stone'}],cells:[1,1]}],{name:'Tile v002'}));
  expect((await review(dir)).token).toBe(result.token);
  await pinSource(dir,2,'26.3',source.jar);
  const updated = await review(dir);
  expect(updated.changes.join()).toMatch(/geometry/);
  expect(updated.errors.join()).toMatch(/photos/);
  expect(updated.manifest.summary).toEqual(writing.page.summary);
  expect(updated.manifest.items.stone?.quantity).toEqual(2);
  expect(updated.manifest.revision).toBe(3);
  expect((await openSource(dir)).draft.revision).toBe(3);
}, 30000);

it('blocks private paths in player copy and rejects malformed edits before replacing good work', async () => {
  const {dir,source,writing,save} = await fixture();
  const {editToken} = await review(dir);
  await expect(correct(source, editToken, 'writing', {...writing,page:{...writing.page,credits:null}})).rejects.toThrow();
  expect((await review(dir)).manifest.credits).toEqual(writing.page.credits);
  writing.page.summary = 'See C:/Users/editor/Workspace/builds/tile/brief.md';
  await save();
  expect((await review(dir)).errors.join()).toMatch(/private/i);
});

it('rechecks named evidence files and keeps approval valid when the whole Build moves', async () => {
  const {dir,writing,save} = await fixture();
  const log = join(dir,'trial.txt');
  await writeFile(log,'Pass');
  Object.assign(writing.evidence.claims[0]!, {file:'trial.txt'});
  await save();
  const first = await review(dir);
  await approve(dir,first.token,first.checks);
  const moved = join(dir,'..','moved','tile');
  await mkdir(join(dir,'..','moved'));
  await rename(dir,moved);
  expect((await review(moved)).approved).toBe(true);
  await writeFile(join(moved,'trial.txt'),'Fail');
  expect((await review(moved)).approved).toBe(false);
  await expect(exportRelease(moved)).rejects.toThrow(/approval/);
});

it('blocks local paths in selected image descriptions', async () => {
  const {dir,source} = await fixture();
  const state = await galleryState(source);
  state.photos[0]!.alt = 'See /home/editor/Workspace/builds/tile/refs/front.png';
  await saveGallery(source,state);
  expect((await review(dir)).errors.join()).toMatch(/private/i);
});
