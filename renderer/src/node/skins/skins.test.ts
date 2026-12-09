// The main-process skin store, with an injected fetch (no network) and a temporary folder.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NAME_LOOKUP_URL, PROFILE_TTL_MS, PROFILE_URL, SkinStore, TEXTURE_URL, validSkinRequest } from './index.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const ID = '069a79f444e94726a5befca90e38aaf5';
const HASH = 'abc123';
const texturesValue = btoa(JSON.stringify({ textures: { SKIN: { url: `http://textures.minecraft.net/texture/${HASH}` } } }));

type Route = (url: string) => Response | Promise<Response>;

describe('SkinStore', () => {
  let dir: string;
  let calls: string[];
  let now: number;
  const routes = new Map<string, Route>();
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    const route = routes.get(url);
    if (route === undefined) throw new Error(`unexpected ${url}`);
    if (init?.signal?.aborted) throw new Error('aborted');
    return route(url);
  }) as typeof fetch;
  const store = (timeoutMs?: number) => new SkinStore({ dir, fetch: fetchFn, now: () => now, ...(timeoutMs !== undefined && { timeoutMs }) });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tuffkit-skins-'));
    calls = [];
    now = 1_000_000;
    routes.clear();
    routes.set(NAME_LOOKUP_URL + 'Notch', () => Response.json({ id: ID, name: 'Notch' }));
    routes.set(PROFILE_URL + ID, () => Response.json({ id: ID, name: 'Notch', properties: [{ name: 'textures', value: texturesValue }] }));
    routes.set(TEXTURE_URL + HASH, () => new Response(PNG));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('resolves a name to a skin through the three Mojang endpoints, then serves it from disk', async () => {
    const result = await store().get({ name: 'Notch' });
    expect(result).toEqual({ png: PNG, hash: HASH });
    expect(calls).toEqual([NAME_LOOKUP_URL + 'Notch', PROFILE_URL + ID, TEXTURE_URL + HASH]);
    expect(calls.every((url) => /^https:\/\/(api\.minecraftservices\.com|sessionserver\.mojang\.com|textures\.minecraft\.net)\//.test(url))).toBe(true);
    expect(readdirSync(dir).sort()).toEqual([`${HASH}.png`, 'profiles']);
    expect(readdirSync(join(dir, 'profiles')).sort()).toEqual([`id-${ID}.json`, 'name-notch.json']);
    expect(new Uint8Array(readFileSync(join(dir, `${HASH}.png`)))).toEqual(PNG);

    calls = [];
    expect(await store().get({ name: 'notch' })).toEqual({ png: PNG, hash: HASH });
    expect(calls).toEqual([]);
  });

  it('shares one lookup between concurrent requests', async () => {
    const s = store();
    const [a, b] = await Promise.all([s.get({ hash: HASH }), s.get({ hash: HASH })]);
    expect(a).toEqual(b);
    expect(calls).toEqual([TEXTURE_URL + HASH]);
  });

  it('asks again after the profile TTL, and keeps the stale answer when that fails', async () => {
    await store().get({ id: ID });
    now += PROFILE_TTL_MS + 1;
    routes.set(PROFILE_URL + ID, () => {
      throw new Error('offline');
    });
    calls = [];
    expect(await store().get({ id: ID })).toEqual({ png: PNG, hash: HASH });
    expect(calls).toEqual([PROFILE_URL + ID]);
  });

  it('remembers names with no account', async () => {
    routes.set(NAME_LOOKUP_URL + 'Nobody', () => new Response(null, { status: 404 }));
    expect(await store().get({ name: 'Nobody' })).toBeUndefined();
    calls = [];
    expect(await store().get({ name: 'Nobody' })).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it('rejects downloads that are not PNGs, and does not cache them', async () => {
    routes.set(TEXTURE_URL + HASH, () => new Response('<html>'));
    expect(await store().get({ hash: HASH })).toBeUndefined();
    expect(readdirSync(dir)).toEqual([]);
  });

  it('gives up after the timeout', async () => {
    routes.set(TEXTURE_URL + HASH, () => new Promise<Response>(() => undefined));
    const slowFetch = ((url: string, init?: RequestInit) =>
      new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('timeout'))))) as unknown as typeof fetch;
    const start = performance.now();
    expect(await new SkinStore({ dir, fetch: slowFetch, timeoutMs: 50 }).get({ hash: HASH })).toBeUndefined();
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('validates requests before touching disk or network', async () => {
    expect(validSkinRequest({ hash: '../../etc/passwd' })).toBeUndefined();
    expect(validSkinRequest({ id: 'not-a-uuid' })).toBeUndefined();
    expect(validSkinRequest({ name: 'a/b' })).toBeUndefined();
    expect(validSkinRequest('Notch')).toBeUndefined();
    expect(validSkinRequest({ name: 'jeb_' })).toEqual({ name: 'jeb_' });
    expect(await store().get({ hash: '../x' })).toBeUndefined();
    expect(calls).toEqual([]);
  });
});
