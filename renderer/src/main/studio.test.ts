import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultPhoto, photoExport, photoFileName, type PhotoExport } from '../core/photo.ts';
import { StudioFiles } from './studio.ts';

describe('Studio files', () => {
  let workspace: string;
  let build: string;
  let files: StudioFiles;
  const photo = { name: 'hero', settings: defaultPhoto([12, 18, 10]) };
  const output = photoExport(photo.settings, [12, 18, 10], photo.name);
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]);
  const ref = (number = 2) => ({ workspace, build: 'house', number });
  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'studio-'));
    build = join(workspace, 'builds', 'house');
    await mkdir(build, { recursive: true });
    const source = (n: unknown) => join(build, 'house_v00' + n + '.litematic');
    for (const n of [1, 2]) await writeFile(source(n), String(n));
    files = new StudioFiles({
      current: workspace.replaceAll('\\', '/'),
      versionFile: async (_, n) => ({ ok: true, file: source(n) }),
    });
  });
  afterEach(async () => { await rm(workspace, { recursive: true, force: true }); });

  it('shares compositions across Versions and only replaces one on explicit save', async () => {
    await files.save(ref(), photo, false);
    await expect(files.save(ref(), photo, false)).rejects.toMatchObject({ code: 'EEXIST' });
    const edited = { ...photo, settings: { ...photo.settings, tilt: 12 } };
    await files.save(ref(), edited, true);
    await writeFile(join(build, 'photos', 'broken.json'), '{');
    const loaded = await files.load(ref(1));
    expect(loaded.name).toBe('house_v001.litematic');
    expect(loaded.photos).toEqual([edited]);
    expect(loaded.warnings[0]).toContain('broken.json');
  });

  it('keeps each Version separate and never overwrites an earlier PNG', async () => {
    const path = join(build, 'exports', 'v002', 'v002_house_flower-meadow_standard_hero.png');
    expect(await files.export(ref(), output, png)).toBe(path);
    expect(await files.export(ref(), output, png.slice(0, 8))).toBe(join(build, 'exports', 'v002', 'v002_house_flower-meadow_standard_hero_02.png'));
    expect(await files.export(ref(1), output, png)).toBe(join(build, 'exports', 'v001', 'v001_house_flower-meadow_standard_hero.png'));
    expect(new Uint8Array(await readFile(path))).toEqual(png);
  });

  it('keeps both simultaneous MP4 exports and checks the video settings and bytes', async () => {
    const orbit = { style: 'technical', format: 'square', seconds: 20 } as const;
    const video = new Uint8Array([0, 0, 0, 12, 102, 116, 121, 112, 105, 115, 111, 109]);
    const first = join(build, 'exports', 'v002', 'v002_house_orbit_technical_square_20s');
    const paths = await Promise.all([1, 2].map(() => files.exportOrbit(ref(), orbit, video)));
    expect(paths.sort()).toEqual([first + '.mp4', first + '_02.mp4']);
    await expect(files.exportOrbit(ref(), orbit, png)).rejects.toThrow(/MP4/);
    await expect(files.exportOrbit(ref(), { ...orbit, seconds: NaN }, video)).rejects.toThrow(/seconds/);
    await expect(files.exportOrbit(ref(), { ...orbit, zoom: Infinity }, video)).rejects.toThrow(/zoom/);
    await expect(files.exportOrbit({ ...ref(), workspace: tmpdir() }, orbit, video)).rejects.toThrow(/Workspace changed/);
  });

  it('rejects stale Workspaces, unsafe file names, malformed data and redirected output', async () => {
    await expect(files.load({ ...ref(), workspace: tmpdir() })).rejects.toThrow(/Workspace changed/);
    for (const name of ['../escape', 'con', 'a/b', '']) await expect(files.export(ref(), { ...output, name }, png)).rejects.toThrow(/name/);
    for (const patch of [{ landscape: 'constructor' }, { landscape: '../lake' }, { framing: '../hero' }]) {
      await expect(files.export(ref(), { ...output, ...patch } as PhotoExport, png)).rejects.toThrow(/name/);
    }
    await expect(files.export(ref(), output, new Uint8Array())).rejects.toThrow(/PNG/);
    for (const patch of [{ tilt: NaN }, { zoom: 0 }, { rotation: 32 }, { light: 'constructor' }, { landscape: '' }]) {
      await expect(files.save(ref(), { ...photo, settings: { ...photo.settings, ...patch } } as typeof photo, false)).rejects.toThrow();
    }
    await symlink(workspace, join(build, 'exports'), 'junction');
    await expect(files.export(ref(), output, png)).rejects.toThrow(/folder/);
  });
});

describe('photo export names', () => {
  const ref = { build: 'trading-hall', number: 2 };
  const size = [51, 24, 22] as const;
  const lake = { ...defaultPhoto(size), landscape: 'lake' as const, variation: 9, sun: 91, east: 3 };
  it('uses the landscape label once and keeps distinct shot names', () => {
    for (const name of [undefined, 'lake', 'lakeside']) {
      expect(photoFileName(ref, photoExport(lake, size, name))).toBe('v002_trading-hall_lakeside_standard.png');
    }
    expect(photoFileName(ref, photoExport({ ...lake, tilt: 4 }, size, 'front-door'))).toBe('v002_trading-hall_lakeside_custom_front-door.png');
  });

  it('uses the rendered camera relative to the selected Version', () => {
    for (const patch of [{ orbit: 0 }, { zoom: 110 }, { panX: 4 }, { panY: -4 }, { fov: 52 }, { rotation: 90 }]) {
      expect(photoExport({ ...lake, ...patch }, size).framing).toBe('custom');
    }
    expect(photoExport(lake, [51, 13, 48]).framing).toBe('custom');
    expect(photoExport(lake, size).framing).toBe('standard');
  });
});
