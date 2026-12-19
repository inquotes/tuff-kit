import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VERSION_MANIFEST_URL } from './download.ts';
import { cacheDir, launcherCandidates, locateClientJar, type LocateEnvironment } from './index.ts';

const JAR = new TextEncoder().encode('PK fake jar bytes '.repeat(1000));
const sha1 = (bytes: Uint8Array) => createHash('sha1').update(bytes).digest('hex');

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'tuff-kit-gamefiles-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

/** A Mojang stand-in: knows 26.3 and serves `served` as its client jar. */
function fakeMojang(served: Uint8Array = JAR, listed: { sha1: string; size: number } = { sha1: sha1(JAR), size: JAR.length }) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url === VERSION_MANIFEST_URL) {
      return Response.json({ versions: [{ id: '26.2', url: 'https://meta/26.2.json' }, { id: '26.3', url: 'https://meta/26.3.json' }] });
    }
    if (url === 'https://meta/26.3.json') {
      return Response.json({ downloads: { client: { url: 'https://data/client.jar', ...listed } } });
    }
    if (url === 'https://data/client.jar') {
      // Two chunks, to exercise progress reporting.
      const half = served.length >> 1;
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(served.slice(0, half));
            controller.enqueue(served.slice(half));
            controller.close();
          },
        }),
      );
    }
    return new Response('not found', { status: 404 });
  });
}

function linux(fetchFn: typeof fetch = fakeMojang(), env: Record<string, string> = {}): LocateEnvironment {
  return { platform: 'linux', home, env, fetch: fetchFn };
}

function put(file: string, bytes: Uint8Array = JAR): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  return file;
}

const multimcJar = () => join(home, 'MultiMC/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar');

describe('locateClientJar', () => {
  it('uses the explicit path first', async () => {
    put(multimcJar());
    const flag = put(join(home, 'mine.jar'));
    expect(await locateClientJar({ version: '26.3', explicitPath: flag }, linux())).toEqual({ version: '26.3', path: flag, origin: 'flag' });
  });

  it('fails on an explicit path that does not exist instead of looking elsewhere', async () => {
    put(multimcJar());
    await expect(locateClientJar({ version: '26.3', explicitPath: join(home, 'nope.jar') }, linux())).rejects.toThrow(
      /No client jar at .*nope\.jar \(given with --client-jar\)/,
    );
  });

  it('finds launcher jars before the cache', async () => {
    put(join(cacheDir('26.3', linux()), 'client.jar'));
    put(multimcJar());
    expect(await locateClientJar({ version: '26.3' }, linux())).toEqual({ version: '26.3', path: multimcJar(), origin: 'launcher' });
  });

  it.each([
    ['Prism', '.local/share/PrismLauncher/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar'],
    ['Prism Flatpak', '.var/app/org.prismlauncher.PrismLauncher/data/PrismLauncher/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar'],
    ['MultiMC (XDG)', '.local/share/multimc/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar'],
    ['official launcher', '.minecraft/versions/26.3/26.3.jar'],
  ])('finds %s', async (_, relative) => {
    const file = put(join(home, relative));
    expect(await locateClientJar({ version: '26.3' }, linux())).toMatchObject({ path: file, origin: 'launcher' });
  });

  it('honours XDG_DATA_HOME for launcher folders', async () => {
    const data = join(home, 'data');
    const file = put(join(data, 'PrismLauncher/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar'));
    expect(await locateClientJar({ version: '26.3' }, linux(fakeMojang(), { XDG_DATA_HOME: data }))).toMatchObject({ path: file });
  });

  it('ignores other versions and empty files', async () => {
    put(join(home, '.minecraft/versions/26.2/26.2.jar'));
    put(multimcJar(), new Uint8Array());
    const fetchFn = fakeMojang();
    expect(await locateClientJar({ version: '26.3' }, linux(fetchFn))).toMatchObject({ origin: 'download' });
  });

  it('uses the cache when no launcher has the version', async () => {
    const cached = put(join(home, '.cache/tuff-kit/26.3/client.jar'));
    const fetchFn = fakeMojang();
    expect(await locateClientJar({ version: '26.3' }, linux(fetchFn))).toEqual({ version: '26.3', path: cached, origin: 'cache' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('downloads into the cache, reporting progress', async () => {
    const progress: [number, number | undefined][] = [];
    const result = await locateClientJar({ version: '26.3', onProgress: (r, t) => progress.push([r, t]) }, linux());
    const expected = join(home, '.cache/tuff-kit/26.3/client.jar');
    expect(result).toEqual({ version: '26.3', path: expected, origin: 'download' });
    expect(readFileSync(expected)).toEqual(Buffer.from(JAR));
    expect(readdirSync(dirname(expected))).toEqual(['client.jar']);
    expect(progress.at(0)).toEqual([0, JAR.length]);
    expect(progress.at(-1)).toEqual([JAR.length, JAR.length]);
    expect(progress.length).toBe(3);
    // The next lookup finds it in the cache.
    expect(await locateClientJar({ version: '26.3' }, linux())).toMatchObject({ origin: 'cache' });
  });

  it('downloads into XDG_CACHE_HOME when set', async () => {
    const cache = join(home, 'xdg-cache');
    const result = await locateClientJar({ version: '26.3' }, linux(fakeMojang(), { XDG_CACHE_HOME: cache }));
    expect(result.path).toBe(join(cache, 'tuff-kit/26.3/client.jar'));
  });

  it('rejects a download with the wrong checksum and leaves nothing behind', async () => {
    const tampered = JAR.slice();
    tampered[10] = 0;
    await expect(locateClientJar({ version: '26.3' }, linux(fakeMojang(tampered)))).rejects.toThrow(/client jar is corrupt/);
    expect(readdirSync(join(home, '.cache/tuff-kit/26.3'))).toEqual([]);
  });

  it('explains an unknown version', async () => {
    await expect(locateClientJar({ version: '99.9' }, linux())).rejects.toThrow(/Minecraft 99\.9 isn't in Mojang's version list/);
  });

  it('explains network failures', async () => {
    const offline = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(locateClientJar({ version: '26.3' }, linux(offline))).rejects.toThrow(/Couldn't download Mojang's version manifest .*fetch failed/);
  });

  it('lists where it looked when downloading is off', async () => {
    const fetchFn = fakeMojang();
    const failure = locateClientJar({ version: '26.3', allowDownload: false }, linux(fetchFn));
    await expect(failure).rejects.toThrow(/downloading is turned off[\s\S]*MultiMC[\s\S]*\.cache\/tuff-kit\/26\.3\/client\.jar/);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('Windows layout', () => {
  const windows = {
    platform: 'win32' as const,
    home: 'C:\\Users\\steve',
    env: { APPDATA: 'C:\\Users\\steve\\AppData\\Roaming', LOCALAPPDATA: 'D:\\Local' },
  };

  it('caches under LOCALAPPDATA', () => {
    expect(cacheDir('26.3', windows)).toBe('D:\\Local\\tuff-kit\\26.3');
    expect(cacheDir('26.3', { ...windows, env: {} })).toBe('C:\\Users\\steve\\AppData\\Local\\tuff-kit\\26.3');
  });

  it('checks Prism Launcher and the official launcher under APPDATA first', () => {
    expect(launcherCandidates('26.3', windows).slice(0,2).map((c) => c.path)).toEqual([
      'C:\\Users\\steve\\AppData\\Roaming\\PrismLauncher\\libraries\\com\\mojang\\minecraft\\26.3\\minecraft-26.3-client.jar',
      'C:\\Users\\steve\\AppData\\Roaming\\.minecraft\\versions\\26.3\\26.3.jar',
    ]);
  });

  it('finds portable MultiMC under the user profile or Apps on the system drive', () => {
    const pc = { ...windows, env: { ...windows.env, SystemDrive:'D:' } };
    expect(launcherCandidates('26.4', pc).filter(c => c.launcher === 'MultiMC').map(c => c.path)).toEqual([
      'C:\\Users\\steve\\MultiMC\\libraries\\com\\mojang\\minecraft\\26.4\\minecraft-26.4-client.jar',
      'D:\\Apps\\MultiMC\\libraries\\com\\mojang\\minecraft\\26.4\\minecraft-26.4-client.jar',
    ]);
  });
});

describe('Linux layout', () => {
  it('caches under ~/.cache unless XDG_CACHE_HOME is an absolute path', () => {
    const machine = { platform: 'linux' as const, home: '/home/steve', env: {} };
    expect(cacheDir('26.3', machine)).toBe('/home/steve/.cache/tuff-kit/26.3');
    expect(cacheDir('26.3', { ...machine, env: { XDG_CACHE_HOME: '/var/cache/steve' } })).toBe('/var/cache/steve/tuff-kit/26.3');
    expect(cacheDir('26.3', { ...machine, env: { XDG_CACHE_HOME: 'relative' } })).toBe('/home/steve/.cache/tuff-kit/26.3');
  });
});
