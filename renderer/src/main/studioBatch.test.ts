import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { defaultPhoto, presetPhoto } from '../core/photo.ts';
import { writeLitematic } from '../core/schematic/index.ts';
import { readLandscape, placeTerrain, terrainBytes } from '../core/terrain.ts';
import { packTerrain, unpackTerrain } from '../ui/content/terrainCache.ts';
import { studioLaunch } from './studioLaunch.ts';
import { terrainCache } from './terrainCache.ts';
import { StudioFiles } from './studio.ts';

const bytes = writeLitematic({ name: 'test', dataVersion: 3953, regions: [{ name: 'hill',
  size: [5,3,5], states: [{ name: 'stone' }], cells: new Uint32Array(75) }] });
let root: string, dir: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'studio-batch-'));
  dir = join(root, 'builds', 'cabin');
  mkdirSync(join(dir, 'photos'), { recursive: true });
  for (const v of [1,2,3]) writeFileSync(join(dir, 'cabin_v00' + v + '.litematic'), v === 3 ? 'partial' : bytes);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('selects the newest readable Version, supports favorites and restricts output to the Build', () => {
  const settings = presetPhoto('hero', [5,3,5], defaultPhoto([5,3,5]));
  for (const name of ['front', 'side']) writeFileSync(join(dir,'photos',name + '.json'),
    JSON.stringify({ version: 1, settings, favorite: name === 'front' }));
  const run = (...args: string[]) => studioLaunch(['--studio',dir,...args], root).shot!;
  const batch = run('--collection','favorites');
  expect(batch.renders).toHaveLength(1);
  expect(batch.renders[0]!.out).toBe(join(dir,'exports','v002','v002_cabin_flower-meadow_standard_front.png'));
  expect(run('--version','v001','--locations','garden,lake','--shots','hero,detail').renders).toHaveLength(4);
  expect(() => run('--version','v003')).toThrow();
  expect(() => run('--collection','saved','--shots','../front')).toThrow();
});

it('imports a centered landscape, carves a temporary clearing, and reuses the same file from the CLI', async () => {
  const file = join(dir,'cabin_v001.litematic');
  const files = new StudioFiles({ current: root, versionFile: async () => ({ ok: true, file }) });
  const ref = { workspace: root, number: 1, build: 'cabin' };
  const action = { kind: 'import' as const, name: 'hill', ground: 1 };
  const saved = await files.terrain(ref, action, async () => file);
  await expect(files.terrain(ref, action, async () => file)).rejects.toMatchObject({ code: 'EEXIST' });
  expect((await files.load(ref)).landscapes).toEqual(['hill']);
  const scene = readLandscape(saved!.bytes);
  expect(scene.field.origin).toEqual([-2,-2,-2]);
  const source = scene.field.cells.slice();
  for (const rotation of [0,90,180,270]) {
    const photo = { ...defaultPhoto([2,2,2]), rotation };
    const { field } = placeTerrain(scene.field, [2,2,2], photo);
    expect(field.cells.slice(2 * field.size[0] * field.size[2]).filter(Boolean)).toHaveLength(21);
    expect(() => placeTerrain(scene.field, [8,1,2], photo)).toThrow(/outside/);
  }
  expect(scene.field.cells).toEqual(source);
  expect(terrainBytes('hill', scene, 3953)).toEqual(saved!.bytes);
  const batch = studioLaunch(['--studio',dir,'--locations','library/hill','--version','1'], root).shot!;
  expect(batch.studio?.library[0]?.bytes).toEqual(saved!.bytes);
  expect(batch.renders[0]!.out).toContain('v001_cabin_hill_standard_hero.png');
});

it('round trips cached blocks across sessions and bounds disk entries', async () => {
  const field = readLandscape(bytes).field;
  const id = 'a'.repeat(64);
  const dir = join(root, 'cache');
  const packed = packTerrain(field);
  for (let i = 0; i < 34; i++) await terrainCache(dir, id, { key: 'v1-' + i, bytes: packed });
  const entries = await terrainCache(dir, id);
  expect(entries).toHaveLength(32);
  expect(unpackTerrain(entries[0]!.bytes).cells).toEqual(field.cells);
  await expect(terrainCache(dir, '../bad')).rejects.toThrow();
});

it('passes environment options to every view, including CLI publication arguments', () => {
  const run = (...args: string[]) => studioLaunch(['--studio',dir,'--version','1',...args],root).shot!.studio!.jobs;
  const jobs = run('--locations','ocean','--shots','hero,approach,overview,evening',
    '--ground=level','--surface=sand','--waterline=64','--vegetation','40','--relief=75');
  expect(jobs).toHaveLength(4);
  for (const job of jobs) expect(job.settings).toMatchObject({
    landscape:'ocean', ground:'level', surface:'sand', waterline:64, vegetation:40, relief:75,
  });
  expect(run('--locations','auto')[0]!.settings.landscape).toBe('meadow');
  expect(run('--locations','all','--shots','hero')).toHaveLength(12);
  expect(() => run('--waterline','200')).toThrow(/waterline/);
  expect(() => run('--surface','air')).toThrow(/surface/);
  expect(() => run('--collection','saved','--ground','auto')).toThrow(/already specify/);
});
