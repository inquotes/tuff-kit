import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderCommand, thumbnailKey, ThumbnailMaker } from './thumbnails.ts';

describe('thumbnailKey', () => {
  it('changes when the file is rewritten', () => {
    const a = thumbnailKey('/w/builds/c/c_v001.litematic', 100, 1000);
    expect(thumbnailKey('/w/builds/c/c_v001.litematic', 100, 1000)).toBe(a);
    expect(thumbnailKey('/w/builds/c/c_v001.litematic', 101, 1000)).not.toBe(a);
    expect(thumbnailKey('/w/builds/c/c_v001.litematic', 100, 2000)).not.toBe(a);
    expect(thumbnailKey('/w/builds/c/c_v002.litematic', 100, 1000)).not.toBe(a);
  });
});

describe('renderCommand', () => {
  const base = { execPath: '/x/electron', jar: '/j/client.jar', schematic: '/w/a.litematic', out: '/c/t.png' };
  it('passes the app path in a checkout', () => {
    const { exe, args } = renderCommand({ ...base, defaultApp: true, appArg: 'out/main/index.js' });
    expect(exe).toBe('/x/electron');
    expect(args[0]).toBe('out/main/index.js');
    expect(args).toContain('--render=front-left=/c/t.png');
    expect(args.slice(-2)).toEqual(['--', '/w/a.litematic']);
  });
  it('runs the packaged app directly', () => {
    const { args } = renderCommand({ ...base, defaultApp: false, appArg: '/w/a.litematic' });
    expect(args[0]).toBe('--client-jar');
  });
});

describe('ThumbnailMaker', () => {
  let dir: string;
  let schematic: string;
  let runs: number;
  let fail: boolean;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'thumbs-'));
    schematic = join(dir, 'a.litematic');
    writeFileSync(schematic, 'one');
    runs = 0;
    fail = false;
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const maker = (): ThumbnailMaker =>
    new ThumbnailMaker({
      dir: join(dir, 'cache'),
      jar: async () => '/j/client.jar',
      command: (_jar, _schematic, out) => ({ exe: 'fake', args: [out] }),
      run: async (_exe, args) => {
        runs++;
        if (fail) return { code: 1, stderr: 'no scene\n' };
        await writeFile(args[0]!, `png ${runs}`);
        return { code: 0, stderr: '' };
      },
    });

  it('renders once, then serves the cache; a rewritten file renders again', async () => {
    const m = maker();
    const [a, b] = await Promise.all([m.get(schematic), m.get(schematic)]);
    expect(a.ok && new TextDecoder().decode(a.bytes)).toBe('png 1');
    expect(b).toEqual(a);
    expect(runs).toBe(1);
    expect((await m.get(schematic)).ok).toBe(true);
    expect(runs).toBe(1);

    writeFileSync(schematic, 'two!');
    utimesSync(schematic, new Date(), new Date(Date.now() + 5000));
    const c = await m.get(schematic);
    expect(c.ok && new TextDecoder().decode(c.bytes)).toBe('png 2');
  });

  it('remembers a failure instead of rendering again', async () => {
    fail = true;
    const m = maker();
    const a = await m.get(schematic);
    expect(a.ok).toBe(false);
    expect(!a.ok && a.message).toContain('no scene');
    await m.get(schematic);
    expect(runs).toBe(1);
  });

  it('reports a missing file without rendering', async () => {
    const result = await maker().get(join(dir, 'gone.litematic'));
    expect(result.ok).toBe(false);
    expect(runs).toBe(0);
  });
});
