// Load-or-build against the real client jar, in a throwaway cache folder. Skipped when the jar isn't installed.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { LocateEnvironment } from '../gamefiles/index.ts';
import { catalogPath, loadCatalog } from './index.ts';

const JAR = join(homedir(), 'MultiMC/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar');

describe.skipIf(!existsSync(JAR))('loadCatalog', () => {
  const home = mkdtempSync(join(tmpdir(), 'tuff-kit-catalog-'));
  const environment: LocateEnvironment = {
    platform: 'linux',
    home,
    env: {},
    fetch: () => Promise.reject(new Error('no network in tests')),
  };
  const options = { version: '26.3', clientJar: JAR, allowDownload: false };
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  it('builds blocks.json into the version cache folder, then reads it back', async () => {
    const file = catalogPath('26.3', environment);
    expect(file).toBe(join(home, '.cache', 'tuff-kit', '26.3', 'blocks.json'));

    const first = await loadCatalog(options, environment);
    expect(first).toMatchObject({ built: true, path: file });
    expect(Object.keys(first.catalog.blocks)).toHaveLength(1288);
    const text = readFileSync(file, 'utf8');
    expect(text).toMatch(/^ {4}"spruce": \{"name":"Spruce",/m);

    const second = await loadCatalog(options, environment);
    expect(second.built).toBe(false);
    expect(second.catalog).toEqual(first.catalog);

    const forced = await loadCatalog({ ...options, rebuild: true }, environment);
    expect(forced.built).toBe(true);
  });

  it('rebuilds when the file was built from something else', async () => {
    const file = catalogPath('26.3', environment);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/"rules":"[0-9a-f]+"/, '"rules":"stale"'));
    expect((await loadCatalog(options, environment)).built).toBe(true);
    writeFileSync(file, 'not json');
    expect((await loadCatalog(options, environment)).built).toBe(true);
  });
});
