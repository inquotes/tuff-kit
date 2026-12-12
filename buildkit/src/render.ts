/**
 * Render a Schematic from several Views with the renderer in this checkout: one hidden-window launch
 * reads the jar and builds the scene once, then Renders every View to a PNG.
 *
 *   const { files } = await render({ schematic: 'cottage_v001.litematic', outDir: 'scratch' });
 *   // scratch/cottage_v001.front-left.png, … .front-right.png, … .top.png, … .side.png
 */

import { existsSync } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { AppError, ensureBuilt, RENDERER_ROOT, startApp } from './rendererApp.ts';

/** The four fixed Views a Run checks its work with (saved in `renderer/views/`). */
export const DEFAULT_VIEWS: readonly string[] = ['front-left', 'front-right', 'top-down', 'side'];
/** Big enough to read block detail on a small house, small enough that four fit in one look. */
export const DEFAULT_RENDER_SIZE = { width: 1024, height: 768 } as const;
export const DEFAULT_RENDER_TIMEOUT_MS = 120_000;
/** How long past its own timeout the app gets before it is killed. */
const GRACE_MS = 20_000;

export interface RenderOptions {
  /** The `.litematic` file; relative paths resolve against the working directory. */
  readonly schematic: string;
  /** View names (built-in or saved in `renderer/views/`); defaults to `DEFAULT_VIEWS`. */
  readonly views?: readonly string[];
  /** Folder the PNGs go into; made if missing. */
  readonly outDir: string;
  readonly size?: { readonly width: number; readonly height: number };
  readonly timeoutMs?: number;
  /** A client jar other than the one the app finds by itself. */
  readonly clientJar?: string;
  /** Every line the app and the build print, as it comes (for `--verbose`). */
  readonly onLog?: (line: string) => void;
}

export interface RenderResult {
  /** One per View, in the order asked for. */
  readonly files: readonly { readonly view: string; readonly path: string }[];
  /** Wall-clock time, including any rebuild of the app. */
  readonly ms: number;
  /** Whether the renderer app had to be rebuilt first. */
  readonly rebuilt: boolean;
}

export class RenderError extends Error {
  override name = 'RenderError';
}

/** `cottage.litematic` + `front-left` → `cottage.front-left.png`; a View's name is made file-safe. */
export function renderFileName(schematic: string, view: string): string {
  const stem = basename(schematic, extname(schematic));
  const viewPart =
    view
      .toLowerCase()
      .replace(/\.json$/, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'view';
  return `${stem}.${viewPart}.png`;
}

/** The lines of the app's stderr that say why it failed, or its last lines when none do. */
export function failureSummary(stderr: string, tailLines = 15): string {
  const lines = stderr.split(/\r?\n/).filter((l) => l.trim() !== '');
  const reasons = lines.filter((l) => /^(shot failed:|tuff-kit:|\[window error\])/.test(l));
  return (reasons.length > 0 ? reasons : lines.slice(-tailLines)).join('\n');
}

export async function render(options: RenderOptions): Promise<RenderResult> {
  const started = performance.now();
  const views = options.views ?? DEFAULT_VIEWS;
  const size = options.size ?? DEFAULT_RENDER_SIZE;
  const timeoutMs = options.timeoutMs ?? DEFAULT_RENDER_TIMEOUT_MS;
  const schematic = resolve(options.schematic);
  const outDir = resolve(options.outDir);

  if (views.length === 0) throw new RenderError('Name at least one View');
  const info = await stat(schematic).catch(() => undefined);
  if (info === undefined) throw new RenderError(`No such Schematic: ${schematic}`);
  if (!info.isFile()) throw new RenderError(`Not a file: ${schematic}`);
  if (options.clientJar !== undefined && !existsSync(resolve(options.clientJar))) throw new RenderError(`No such client jar: ${resolve(options.clientJar)}`);

  const files = views.map((view) => ({ view, path: join(outDir, renderFileName(schematic, view)) }));
  const clash = files.find((f, i) => files.findIndex((g) => g.path === f.path) !== i);
  if (clash !== undefined) throw new RenderError(`Two Views would write the same file: ${clash.path}`);

  await mkdir(outDir, { recursive: true });
  // A failed Render must not leave last time's PNGs looking like this time's.
  await Promise.all(files.map((f) => rm(f.path, { force: true })));

  let app;
  try {
    app = await ensureBuilt();
  } catch (error) {
    throw error instanceof AppError ? new RenderError(error.message) : error;
  }
  try {
    const appArgs = [
      schematic,
      // Keep the switch attached so Windows Electron accepts drive-letter paths.
      ...files.map((f) => `--render=${f.view}=${f.path}`),
      '--size',
      `${size.width}x${size.height}`,
      '--timeout',
      String(timeoutMs / 1000),
      '--views-dir',
      join(RENDERER_ROOT, 'views'),
      ...(options.clientJar === undefined ? [] : ['--client-jar', resolve(options.clientJar)]),
    ];
    await runApp(app.mainScript, appArgs, outDir, timeoutMs + GRACE_MS, options.onLog);
  } finally {
    await app.release();
  }

  const missing = files.filter((f) => !existsSync(f.path));
  if (missing.length > 0) throw new RenderError(`The renderer exited without writing ${missing.map((f) => f.path).join(', ')}`);
  return { files, ms: performance.now() - started, rebuilt: app.built };
}

function runApp(mainScript: string, appArgs: readonly string[], cwd: string, killAfterMs: number, onLog: ((line: string) => void) | undefined): Promise<void> {
  let started;
  try {
    started = startApp(mainScript, appArgs, { cwd });
  } catch (error) {
    throw error instanceof AppError ? new RenderError(error.message) : error;
  }
  const { child, kill } = started;
  let stderr = '';
  let killedForTime = false;
  const log = (chunk: Buffer, keep: boolean): void => {
    const text = chunk.toString();
    if (keep) stderr += text;
    if (onLog !== undefined) for (const line of text.split(/\r?\n/)) if (line !== '') onLog(line);
  };
  child.stdout?.on('data', (chunk: Buffer) => log(chunk, false));
  child.stderr?.on('data', (chunk: Buffer) => log(chunk, true));

  const onSignal = (): void => kill();
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  const killer = setTimeout(() => {
    killedForTime = true;
    kill();
  }, killAfterMs);

  return new Promise<void>((resolvePromise, reject) => {
    const done = (): void => {
      clearTimeout(killer);
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
    };
    child.on('error', (error) => {
      done();
      reject(new RenderError(`Could not start the renderer: ${error.message}`));
    });
    child.on('exit', (code, signal) => {
      done();
      if (code === 0) return resolvePromise();
      if (killedForTime) return reject(new RenderError(`The renderer did not finish within ${killAfterMs / 1000} s and was stopped`));
      const why = failureSummary(stderr);
      reject(new RenderError(`The renderer failed (${signal ?? `exit code ${code}`})${why === '' ? '' : `:\n${why}`}`));
    });
  });
}
