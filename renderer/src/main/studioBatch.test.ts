import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { defaultPhoto, presetPhoto } from '../core/photo.ts';
import { writeLitematic } from '../core/schematic/index.ts';
import { readLandscape, placeTerrain, terrainBytes } from '../core/terrain.ts';
import { hash } from '../node/publication/files.ts';
import { packTerrain, unpackTerrain } from '../ui/content/terrainCache.ts';
import { resolveFinish } from '../core/orbitFinish.ts';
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

it('exports a single orbit of the newest readable Version or a pinned Version', () => {
  const run = (...args: string[]) => studioLaunch(['--studio', dir, ...args], root).shot!;
  const latest = run('--orbit', 'cinematic');
  expect(latest.orbit).toEqual({ style: 'cinematic', format: 'landscape', seconds: 15 });
  expect(latest.renders).toEqual([{ view: undefined,
    out: join(dir, 'exports', 'v002', 'v002_cabin_orbit_cinematic_landscape_15s.mp4') }]);
  const pinned = run('--version', 'v001', '--orbit', 'technical', '--format', 'portrait', '--seconds', '20');
  expect(pinned).toMatchObject({ width: 1080, height: 1920 });
  expect(pinned.renders[0]!.out).toBe(join(dir, 'exports', 'v001', 'v001_cabin_orbit_technical_portrait_20s.mp4'));
  for (const args of [['--format', 'constructor'], ['--seconds', '3.5'], ['--seconds', '31'], ['--seconds', '0'],
    ['--shots', 'hero'], ['--locations', 'lake'], ['--waterline', '20']]) {
    expect(() => run('--orbit', 'technical', ...args)).toThrow();
  }
  expect(() => run('--orbit', '../escape')).toThrow();
  expect(() => run('--seconds', '15')).toThrow();
});

it('keeps clean exports silent and resolves social copy for each Build', () => {
  const run = (...args: string[]) => studioLaunch(['--studio', dir, '--orbit', 'cinematic', ...args], root).shot!.orbit!;
  expect(run().finish).toBeUndefined();
  expect(run('--finish', 'clean').finish?.sound.music).toBe('off');
  const orbit = run('--finish', 'grid', '--music', 'drift', '--variation', '2', '--volume', '60',
    '--opacity', '80', '--brand-size', '120', '--cta', 'off', '--title', '{build} · {height} tall');
  expect(orbit).toMatchObject({ format: 'portrait', background: 'grid' });
  const input = orbit.finish!;
  expect(resolveFinish(input, [15, 8, 13], 1095)).toMatchObject({
    sound: { music: 'drift', volume: .6, variation: 2 },
    graphics: { title: 'Cabin · 8 tall', facts: '15 × 13 · 1,095 blocks', cta: '', size: 1.2, opacity: .8 },
  });
  expect(resolveFinish({ ...input, key: 'oak-tree' }, [8, 7, 6], 410).graphics.facts).toBe('8 × 6 · 410 blocks');
  const auto = run('--finish', 'scenic', '--locations', 'lake').finish!;
  expect(auto.scene).toBe('lake');
  const take = () => resolveFinish(auto, [8, 7, 6], 410).sound.variation;
  expect([1, 2, 3]).toContain(take());
  expect(take()).toBe(take());
  expect(run('--finish', 'grid', '--format', 'square', '--background', 'studio')).toMatchObject({ format: 'square' });
  for (const args of [['--finish', 'unknown'], ['--music', 'constructor'], ['--variation', '4'],
    ['--volume', '-1'], ['--opacity', '101'], ['--brand-size', '0'], ['--position', 'top'],
    ['--music', 'custom'], ['--music', 'drift', '--wav', 'missing.wav']]) expect(() => run(...args)).toThrow();
  expect(() => studioLaunch(['--studio', dir, '--music', 'meadow'], root)).toThrow(/require --orbit/);
});

it('accepts orbit framing overrides and rejects invalid camera settings', () => {
  const run = (...args: string[]) => studioLaunch(['--studio', dir, '--version', '1', ...args], root).shot!;
  const shot = run('--orbit', 'cinematic', '--format', 'portrait', '--tilt', '35', '--zoom', '145', '--start', '0');
  expect(shot.orbit).toMatchObject({ tilt: 35, zoom: 145, start: 0 });
  expect(shot.renders[0]!.out).toContain('_portrait_tilt35_zoom145_start0_15s.mp4');
  expect(run('--orbit', 'technical', '--zoom', '100', '--start', '30').renders)
    .toEqual(run('--orbit', 'technical').renders);
  for (const args of [['--tilt', '1'], ['--tilt', '81'], ['--zoom', '74'], ['--zoom', '301'],
    ['--start', '360'], ['--start', ''], ['--start', '5.5'], ['--zoom', 'NaN']]) {
    expect(() => run('--orbit', 'cinematic', ...args)).toThrow();
  }
  expect(() => run('--tilt', '30')).toThrow(/require --orbit/);
});

it('names orbits by background and rejects ambiguous or unsafe scene options', () => {
  const run = (...args: string[]) => studioLaunch(['--studio', dir, '--orbit', 'technical', '--background', ...args], root).shot!;
  expect(run('grid').renders[0]!.out).toContain('_technical_grid_landscape_15s.mp4');
  expect(run('#B0c0d0').renders[0]!.out).toContain('_technical_rgb-b0c0d0_landscape_15s.mp4');
  const lake = run('scenic', '--locations', 'lake', '--lights', 'misty-morning');
  expect(lake.orbit).toMatchObject({ landscape: 'lake', light: 'Misty morning' });
  expect(lake.renders[0]!.out).toContain('_technical_lake_misty-morning_landscape_15s.mp4');
  expect(run('scenic').orbit).toMatchObject({ landscape: 'meadow', light: 'Clear day' });
  for (const args of [['#abc'], ['#11223344'], ['../grid'], ['grid', '--lights', 'clear-day'],
    ['scenic', '--locations', 'lake,garden'], ['scenic', '--locations', 'constructor'], ['scenic', '--lights', 'noon']]) {
    expect(() => run(...args)).toThrow();
  }
});

it('reuses a Gallery landscape only for its matching Version and Schematic', () => {
  const run = (...args: string[]) => studioLaunch(['--studio', dir, '--orbit', 'cinematic', '--background', 'scenic', ...args], root).shot!.orbit;
  mkdirSync(join(dir, 'release'));
  const save = (schematic: string) => writeFileSync(join(dir, 'release', 'gallery.json'),
    JSON.stringify({ version: 'v002', schematic, landscape: 'cherry-grove' }));
  save(hash(bytes));
  expect(run()).toMatchObject({ landscape: 'cherry', light: 'Golden hour' });
  expect(run('--locations', 'auto')?.landscape).toBe('cherry');
  expect(run('--locations', 'lake')?.landscape).toBe('lake');
  expect(run('--version', '1')?.landscape).toBe('meadow');
  save('outdated');
  expect(run()?.landscape).toBe('meadow');
});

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
