/**
 * Player-head skins for the main process: Mojang lookups and a disk cache under
 * `<cache root>/tuff-kit/skins/`.
 *
 * - `<hash>.png`: a skin as `textures.minecraft.net/texture/<hash>` serves it. A texture hash
 *   names its image for good, so these never expire.
 * - `profiles/id-<uuid>.json`, `profiles/name-<name>.json`: what a UUID's profile
 *   (`sessionserver.mojang.com`) and a name (`api.minecraftservices.com`) resolved to, and when.
 *   Fresh for `PROFILE_TTL_MS`; an older answer is used when asking again fails.
 *
 * Only those three hosts are contacted, over https, with URLs built here from validated hashes,
 * UUIDs and names; each request gives up after `timeoutMs`. Concurrent requests for the same
 * thing share one lookup. Failures resolve undefined (the window then shows the default skin).
 */

import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { decodeTexturesValue, textureHash } from '../../core/builtin/headProfile.ts';
import type { SkinRequest, SkinResponse } from '../../core/builtin/headSkin.ts';

export const TEXTURE_URL = 'https://textures.minecraft.net/texture/';
export const PROFILE_URL = 'https://sessionserver.mojang.com/session/minecraft/profile/';
export const NAME_LOOKUP_URL = 'https://api.minecraftservices.com/minecraft/profile/lookup/name/';

/** How long a resolved name or profile is trusted before asking again. */
export const PROFILE_TTL_MS = 24 * 60 * 60 * 1000;
/** Per-request network timeout. */
export const NETWORK_TIMEOUT_MS = 10_000;
/** Larger downloads are not skins. */
const MAX_SKIN_BYTES = 1 << 20;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const HASH = /^[0-9a-f]{1,128}$/;
const UUID = /^[0-9a-f]{32}$/;
const NAME = /^[A-Za-z0-9_]{1,16}$/;

export interface SkinStoreOptions {
  /** The skins folder. */
  readonly dir: string;
  readonly fetch: typeof fetch;
  readonly timeoutMs?: number;
  readonly now?: () => number;
}

interface Cached<T> {
  readonly value: T | null;
  readonly time: number;
}

/** Checks an untrusted request (it comes over IPC); undefined when it isn't a valid one. */
export function validSkinRequest(request: unknown): SkinRequest | undefined {
  if (request === null || typeof request !== 'object') return undefined;
  const { hash, id, name } = request as Record<string, unknown>;
  if (typeof hash === 'string') return HASH.test(hash) ? { hash } : undefined;
  if (typeof id === 'string') return UUID.test(id) ? { id } : undefined;
  if (typeof name === 'string') return NAME.test(name) ? { name } : undefined;
  return undefined;
}

export class SkinStore {
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly options: SkinStoreOptions;

  constructor(options: SkinStoreOptions) {
    this.options = options;
    this.timeoutMs = options.timeoutMs ?? NETWORK_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
  }

  /** The skin for a request (validated here), or undefined when there is none or it can't be had. */
  async get(request: unknown): Promise<SkinResponse | undefined> {
    const valid = validSkinRequest(request);
    if (valid === undefined) return undefined;
    try {
      let hash = valid.hash;
      if (hash === undefined) {
        const id = valid.id ?? (valid.name !== undefined ? await this.idForName(valid.name) : undefined);
        hash = id === undefined ? undefined : await this.hashForId(id);
      }
      if (hash === undefined) return undefined;
      const png = await this.skin(hash);
      return png === undefined ? undefined : { png, hash };
    } catch {
      return undefined;
    }
  }

  private shared<T>(key: string, run: () => Promise<T>): Promise<T> {
    let pending = this.inFlight.get(key) as Promise<T> | undefined;
    if (pending === undefined) {
      pending = run().finally(() => this.inFlight.delete(key));
      this.inFlight.set(key, pending);
    }
    return pending;
  }

  private skin(hash: string): Promise<Uint8Array | undefined> {
    return this.shared(`skin:${hash}`, async () => {
      const file = path.join(this.options.dir, `${hash}.png`);
      const cached = await readFile(file).catch(() => undefined);
      if (cached !== undefined) return new Uint8Array(cached);
      const response = await this.request(TEXTURE_URL + hash);
      if (response === undefined || !response.ok) return undefined;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > MAX_SKIN_BYTES || !PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return undefined;
      await this.write(file, bytes);
      return bytes;
    });
  }

  private idForName(name: string): Promise<string | undefined> {
    const key = name.toLowerCase();
    return this.shared(`name:${key}`, () =>
      this.resolveCached(`name-${key}.json`, async () => {
        const response = await this.request(NAME_LOOKUP_URL + encodeURIComponent(name));
        if (response === undefined) return undefined; // network failure: try the stale answer
        if (response.status === 404 || response.status === 204) return { value: null };
        if (!response.ok) return undefined;
        const json = (await response.json()) as { id?: unknown };
        const id = typeof json.id === 'string' ? json.id.replace(/-/g, '').toLowerCase() : '';
        return { value: UUID.test(id) ? id : null };
      }),
    );
  }

  private hashForId(id: string): Promise<string | undefined> {
    return this.shared(`id:${id}`, () =>
      this.resolveCached(`id-${id}.json`, async () => {
        const response = await this.request(PROFILE_URL + id);
        if (response === undefined) return undefined;
        if (response.status === 204 || response.status === 404) return { value: null };
        if (!response.ok) return undefined;
        const json = (await response.json()) as { properties?: { name?: unknown; value?: unknown }[] };
        const textures = json.properties?.find((p) => p.name === 'textures')?.value;
        const url = typeof textures === 'string' ? decodeTexturesValue(textures)?.url : undefined;
        return { value: (url !== undefined ? textureHash(url) : undefined) ?? null };
      }),
    );
  }

  /**
   * A profile answer from `profiles/<file>` when fresh, else from `lookup` (and stored); a stale
   * answer when the lookup can't answer. `lookup` resolves `{ value: null }` for "none".
   */
  private async resolveCached(file: string, lookup: () => Promise<{ value: string | null } | undefined>): Promise<string | undefined> {
    const target = path.join(this.options.dir, 'profiles', file);
    const cached = await readFile(target, 'utf8')
      .then((text) => JSON.parse(text) as Cached<string>)
      .catch(() => undefined);
    const valid = cached !== undefined && typeof cached.time === 'number' && (cached.value === null || typeof cached.value === 'string');
    if (valid && this.now() - cached.time < PROFILE_TTL_MS) return cached.value ?? undefined;
    const fresh = await lookup().catch(() => undefined);
    if (fresh === undefined) return valid ? (cached.value ?? undefined) : undefined;
    await this.write(target, new TextEncoder().encode(JSON.stringify({ value: fresh.value, time: this.now() } satisfies Cached<string>)));
    return fresh.value ?? undefined;
  }

  /** A GET with the timeout; undefined when it fails to answer. */
  private async request(url: string): Promise<Response | undefined> {
    try {
      return await this.options.fetch(url, { signal: AbortSignal.timeout(this.timeoutMs), redirect: 'error' });
    } catch {
      return undefined;
    }
  }

  /** Writes through a temporary file, so a reader sees all of it or nothing. */
  private async write(file: string, bytes: Uint8Array): Promise<void> {
    await mkdir(path.dirname(file), { recursive: true });
    const partial = `${file}.${randomBytes(6).toString('hex')}.part`;
    try {
      await writeFile(partial, bytes);
      await rename(partial, file);
    } catch {
      await rm(partial, { force: true }).catch(() => undefined);
    }
  }
}
