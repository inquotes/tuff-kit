import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { presetView } from '../scene/view.ts';
import { resolveViewFolders, ViewStore } from './views.ts';

const dirs: string[] = [];
const temp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'tuffkit-views-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('resolveViewFolders', () => {
  it('prefers --views-dir, then the repository, then user data', () => {
    const base = { packaged: false, mainDir: '/nowhere/out/main', userData: '/u', resources: undefined, appPath: '/app' };
    expect(resolveViewFolders({ ...base, explicit: '/x' }).user).toBe('/x');
    expect(resolveViewFolders({ ...base, explicit: undefined, mainDir: import.meta.dirname }).user).toMatch(/renderer[\\/]views$/);
    expect(resolveViewFolders({ ...base, explicit: undefined, packaged: true, resources: '/res' })).toEqual({
      user: join(base.userData, 'views'), bundled: [join('/res', 'views'), join(base.appPath, 'views')],
    });
  });
});

describe('ViewStore', () => {
  it('saves, lists, renames and deletes Views; reports malformed files', async () => {
    const user = temp();
    const bundled = temp();
    mkdirSync(bundled, { recursive: true });
    writeFileSync(join(bundled, 'hero.json'), JSON.stringify({ name: 'Hero', yaw: 30, pitch: 20, projection: { kind: 'orthographic' } }));
    writeFileSync(join(user, 'broken.json'), '{"yaw": 1');
    const store = new ViewStore({ user, bundled: [bundled] });

    expect(await store.save({ ...presetView('front'), name: 'Front porch' }, false)).toEqual({ ok: true, file: 'front-porch.json' });
    expect(await store.save({ ...presetView('front'), name: 'front porch' }, false)).toMatchObject({ ok: false, reason: 'exists' });
    expect(await store.save({ ...presetView('front'), name: 'Top' }, false)).toMatchObject({ ok: false, reason: 'invalid' });

    let listing = await store.list();
    expect(listing.views.map((v) => [v.view.name, v.file, v.readOnly])).toEqual([
      ['Front porch', 'front-porch.json', false],
      ['Hero', 'hero.json', true],
    ]);
    expect(listing.problems).toEqual([expect.stringMatching(/^broken\.json: not valid JSON/)]);

    expect(await store.rename('front-porch.json', 'Gate', false)).toEqual({ ok: true, file: 'gate.json' });
    expect(readdirSync(user).sort()).toEqual(['broken.json', 'gate.json']);
    expect(await store.rename('../etc/passwd', 'x', false)).toMatchObject({ ok: false });
    expect(await store.remove('gate.json')).toEqual({ ok: true });
    listing = await store.list();
    expect(listing.views.map((v) => v.view.name)).toEqual(['Hero']);
  });
});

describe('ViewStore and other files', () => {
  it('ignores files that are not View files (a README, editor backups, folders)', async () => {
    const user = temp();
    writeFileSync(join(user, 'README.md'), '# Saved Views\n');
    writeFileSync(join(user, 'hero.json~'), 'backup');
    writeFileSync(join(user, '.DS_Store'), '\0');
    mkdirSync(join(user, 'old'));
    writeFileSync(join(user, 'hero.json'), JSON.stringify({ name: 'Hero', yaw: 30, pitch: 20, projection: { kind: 'orthographic' } }));
    const listing = await new ViewStore({ user, bundled: [] }).list();
    expect(listing.views.map((v) => v.file)).toEqual(['hero.json']);
    expect(listing.problems).toEqual([]);
  });
});
