/**
 * Thumbnails of Versions for the Builds area. Each one is a Render made by a background copy of the
 * app itself (`--render front-left=<png>`, the same headless path as `tuff-kit render`), one at a time,
 * and cached as a PNG in tuff-kit's cache folder: never in the repo, never in the Workspace.
 *
 * The cache key is the Schematic's path, size and modified time, so a rewritten file gets a new
 * picture instead of a stale one. A Render that failed is not retried until the file changes or the
 * app restarts; the window shows its quiet placeholder meanwhile.
 */

import type { ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnHeadless } from '../node/shotProfile.ts';
import type { PictureRead } from '../preload/api.ts';

/** Pixel size of a thumbnail Render (4:3, about 2.5× the largest tile it fills). */
export const THUMBNAIL_SIZE = { width: 192, height: 144 } as const;

/** How long one background Render may take before it is stopped. */
const RENDER_LIMIT_MS = 90_000;

/** The cache file name of a Schematic as it is now. */
export function thumbnailKey(file: string, size: number, modifiedMs: number): string {
  return createHash('sha256').update(`${file}\0${size}\0${Math.trunc(modifiedMs)}`).digest('hex').slice(0, 40);
}

export interface RenderCommandInput {
  /** `process.execPath`. */
  readonly execPath: string;
  /** `process.defaultApp`: true when started as `electron <app>`, i.e. in a checkout. */
  readonly defaultApp: boolean;
  /** `process.argv[1]`: the app path `electron` was given, when `defaultApp`. */
  readonly appArg: string | undefined;
  readonly jar: string;
  readonly schematic: string;
  readonly out: string;
}

/** The command that makes one thumbnail; works in a checkout (`electron <app> …`) and in a packaged app. */
export function renderCommand(input: RenderCommandInput): { readonly exe: string; readonly args: string[] } {
  const prefix = input.defaultApp && input.appArg !== undefined ? [input.appArg] : [];
  return {
    exe: input.execPath,
    args: [
      ...prefix,
      '--client-jar',
      input.jar,
      // Windows Electron rejects a standalone "front-left=C:\..." argument.
      `--render=front-left=${input.out}`,
      '--size',
      `${THUMBNAIL_SIZE.width}x${THUMBNAIL_SIZE.height}`,
      '--timeout',
      String(RENDER_LIMIT_MS / 1000 - 10),
      '--',
      input.schematic,
    ],
  };
}

export interface ThumbnailMakerOptions {
  /** Cache folder; made when first needed. */
  readonly dir: string;
  /** The client jar's path, or a reason there is none. */
  readonly jar: () => Promise<string | { readonly reason: string }>;
  /** Builds the command for one Render (see `renderCommand`). */
  readonly command: (jar: string, schematic: string, out: string) => { readonly exe: string; readonly args: string[] };
  /** Runs a command; resolves with its exit code and the end of its stderr. Replaceable in tests. */
  readonly run?: (exe: string, args: string[]) => Promise<{ readonly code: number | null; readonly stderr: string }>;
}

export class ThumbnailMaker {
  private readonly options: ThumbnailMakerOptions;
  private readonly run: NonNullable<ThumbnailMakerOptions['run']>;
  /** One Render at a time: each new one waits on this. */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly pending = new Map<string, Promise<PictureRead>>();
  private readonly failed = new Map<string, string>();
  private closed = false;
  private readonly children = new Set<ChildProcess>();

  constructor(options: ThumbnailMakerOptions) {
    this.options = options;
    this.run = options.run ?? ((exe, args) => this.spawnChild(exe, args));
  }

  /** The thumbnail of a complete Version's Schematic: from the cache, or rendered (queued) now. */
  async get(schematic: string): Promise<PictureRead> {
    let key: string;
    try {
      const info = await stat(schematic);
      key = thumbnailKey(schematic, info.size, info.mtimeMs);
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
    const file = join(this.options.dir, `${key}.png`);
    const cached = await readPng(file);
    if (cached !== undefined) return cached;
    const failure = this.failed.get(key);
    if (failure !== undefined) return { ok: false, message: failure };
    const already = this.pending.get(key);
    if (already !== undefined) return already;

    const made = this.enqueue(() => this.make(schematic, file)).then((result) => {
      this.pending.delete(key);
      if (!result.ok) this.failed.set(key, result.message);
      return result;
    });
    this.pending.set(key, made);
    return made;
  }

  /** Stops any running Render (on quit). */
  close(): void {
    this.closed = true;
    for (const child of this.children) child.kill();
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async make(schematic: string, file: string): Promise<PictureRead> {
    if (this.closed) return { ok: false, message: 'The app is closing' };
    const jar = await this.options.jar();
    if (typeof jar !== 'string') return { ok: false, message: jar.reason };
    await mkdir(this.options.dir, { recursive: true });
    // The child writes next to the cache file and we rename, so a reader never sees a half PNG.
    const temporary = join(this.options.dir, `.${randomBytes(6).toString('hex')}.render.png`);
    try {
      const { exe, args } = this.options.command(jar, schematic, temporary);
      const { code, stderr } = await this.run(exe, args);
      if (code !== 0) return { ok: false, message: `The thumbnail Render failed (exit ${String(code)}): ${stderr.trim().split('\n').slice(-3).join(' ')}` };
      await rename(temporary, file);
      return (await readPng(file)) ?? { ok: false, message: 'The thumbnail Render wrote no picture' };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    } finally {
      await rm(temporary, { force: true });
    }
  }

  private spawnChild(exe: string, args: string[]): Promise<{ code: number | null; stderr: string }> {
    return new Promise((resolve) => {
      const child = spawnHeadless(exe, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      this.children.add(child);
      let stderr = '';
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-4000);
      });
      const timer = setTimeout(() => child.kill(), RENDER_LIMIT_MS);
      const done = (code: number | null, extra = ''): void => {
        clearTimeout(timer);
        this.children.delete(child);
        resolve({ code, stderr: stderr + extra });
      };
      child.on('error', (e) => done(null, e.message));
      child.on('close', (code) => done(code));
    });
  }
}

async function readPng(file: string): Promise<PictureRead | undefined> {
  try {
    return { ok: true, bytes: new Uint8Array(await readFile(file)), type: 'image/png' };
  } catch {
    return undefined;
  }
}
