/**
 * The renderer app in this checkout: building it when its sources changed, and starting it.
 *
 * Renders always come from the checkout (never an installed app), so the skills and the renderer
 * are at the same commit. Builds go to `renderer/out-render/<fingerprint>/`, one folder per state
 * of the renderer's sources, apart from `out/` (`pnpm dev`, `pnpm shot`). A build is made in a
 * temporary folder and renamed into place, so two Renders starting together never see half a build
 * and never rebuild under each other's running app; at worst both build and one result is dropped.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, rename, rm, stat, utimes } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { delimiter, join, relative, resolve, sep } from 'node:path';
import { spawnHeadless } from '../../renderer/src/node/shotProfile.ts';

/** The checkout's `renderer/` package. */
export const RENDERER_ROOT = resolve(import.meta.dirname, '..', '..', 'renderer');
/** Where `tuff-kit render` keeps its builds (`out-*` is ignored by git). */
export const BUILDS_DIR = join(RENDERER_ROOT, 'out-render');
/** Builds not used for this long are removed; longer than any Render runs. */
const PRUNE_AFTER_MS = 30 * 60_000;
/** Files outside `src/` that change what the build produces. */
const BUILD_INPUTS = ['electron.vite.config.ts', 'package.json', 'pnpm-lock.yaml', 'tsconfig.json'];

export class AppError extends Error {
  override name = 'AppError';
}

/** True for the files whose contents go into the built app (tests don't). */
export function isBuildInput(relativePath: string): boolean {
  return !/\.test\.ts$/.test(relativePath) && !relativePath.split(/[\\/]/).includes('__snapshots__');
}

/** A short hash of every build input's path and contents: the name of the build made from them. */
export async function sourceFingerprint(root: string = RENDERER_ROOT): Promise<string> {
  const files = [...BUILD_INPUTS.filter((f) => existsSync(join(root, f))), ...(await listFiles(join(root, 'src'), root))].filter(isBuildInput).sort();
  const hash = createHash('sha256');
  for (const file of files) {
    let contents: Buffer;
    try {
      contents = await readFile(join(root, file));
    } catch {
      continue; // Deleted while we looked.
    }
    hash.update(file.split(sep).join('/')).update('\0').update(String(contents.length)).update('\0').update(contents);
  }
  return hash.digest('hex').slice(0, 16);
}

async function listFiles(dir: string, root: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(path, root)));
    else if (entry.isFile()) out.push(relative(root, path));
  }
  return out;
}

export interface BuiltApp {
  /** The built main script to hand to Electron. */
  readonly mainScript: string;
  /** Whether this call built it (false: an earlier build was current). */
  readonly built: boolean;
  /** Call once the app has exited: removes a one-off build. */
  release(): Promise<void>;
}

/**
 * The built app for the renderer's current sources, building it first if there is none. When the
 * sources change while it builds (someone is editing them), the build is used for this Render only
 * and not kept under a name it may not match.
 */
export async function ensureBuilt(root: string = RENDERER_ROOT): Promise<BuiltApp> {
  const buildsDir = join(root, 'out-render');
  const fingerprint = await sourceFingerprint(root);
  const finalDir = join(buildsDir, fingerprint);
  const mainOf = (dir: string): string => join(dir, 'main', 'index.js');
  const keep = { release: async () => undefined };

  if (existsSync(mainOf(finalDir))) {
    const now = new Date();
    await utimes(finalDir, now, now).catch(() => undefined); // Marks it as in use, for pruning.
    return { mainScript: mainOf(finalDir), built: false, ...keep };
  }

  const tempDir = join(buildsDir, `.tmp-${fingerprint}-${process.pid}-${randomBytes(3).toString('hex')}`);
  await runBuild(root, tempDir);
  if (!existsSync(mainOf(tempDir))) throw new AppError(`The renderer build finished but wrote no ${mainOf(tempDir)}`);

  if ((await sourceFingerprint(root)) !== fingerprint) {
    return { mainScript: mainOf(tempDir), built: true, release: () => rm(tempDir, { recursive: true, force: true }) };
  }
  try {
    await rename(tempDir, finalDir);
  } catch {
    // Another Render finished the same build first: use theirs.
    await rm(tempDir, { recursive: true, force: true });
    if (!existsSync(mainOf(finalDir))) throw new AppError(`Could not move the renderer build into ${finalDir}`);
  }
  await pruneBuilds(buildsDir, fingerprint).catch(() => undefined);
  return { mainScript: mainOf(finalDir), built: true, ...keep };
}

function runBuild(root: string, outDir: string): Promise<void> {
  const req = createRequire(join(root, 'package.json'));
  let cli: string;
  try {
    cli = join(resolve(req.resolve('electron-vite/package.json'), '..'), 'bin', 'electron-vite.js');
  } catch {
    throw new AppError(`electron-vite is not installed in ${root}; run \`pnpm install\` there`);
  }
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [cli, 'build'], {
      cwd: root,
      env: { ...process.env, TUFFKIT_OUT: outDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('error', (error) => reject(new AppError(`Could not start the renderer build: ${error.message}`)));
    child.on('exit', (code) => {
      if (code === 0) resolvePromise();
      else {
        void rm(outDir, { recursive: true, force: true });
        reject(new AppError(`The renderer build failed (exit code ${code}):\n${output.trim()}`));
      }
    });
  });
}

/** Names in the builds folder that can go: not the current build, and unused for `maxAgeMs`. */
export function prunable(entries: readonly { name: string; mtimeMs: number }[], current: string, now: number, maxAgeMs = PRUNE_AFTER_MS): string[] {
  return entries.filter((e) => e.name !== current && now - e.mtimeMs > maxAgeMs).map((e) => e.name);
}

async function pruneBuilds(buildsDir: string, current: string): Promise<void> {
  const entries: { name: string; mtimeMs: number }[] = [];
  for (const name of await readdir(buildsDir)) {
    const info = await stat(join(buildsDir, name)).catch(() => undefined);
    if (info?.isDirectory()) entries.push({ name, mtimeMs: info.mtimeMs });
  }
  for (const name of prunable(entries, current, Date.now())) await rm(join(buildsDir, name), { recursive: true, force: true });
}

/** The Electron binary installed in the renderer package. */
export function electronBinary(root: string = RENDERER_ROOT): string {
  try {
    return createRequire(join(root, 'package.json'))('electron') as string;
  } catch {
    throw new AppError(`Electron is not installed in ${root}; run \`pnpm install\` there`);
  }
}

export type DisplayPlan = { readonly kind: 'direct' } | { readonly kind: 'xvfb'; readonly xvfbRun: string } | { readonly kind: 'none'; readonly message: string };

/** How to give the hidden window a display: the session's own, a virtual one, or none (and why). */
export function displayPlan(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, xvfbRun: string | undefined): DisplayPlan {
  if (platform !== 'linux') return { kind: 'direct' };
  if ((env['DISPLAY'] ?? '') !== '' || (env['WAYLAND_DISPLAY'] ?? '') !== '') return { kind: 'direct' };
  if (xvfbRun !== undefined) return { kind: 'xvfb', xvfbRun };
  return {
    kind: 'none',
    message:
      'No display: DISPLAY and WAYLAND_DISPLAY are both unset, and the renderer needs one even for its hidden window. ' +
      'Run from a desktop session, or install xvfb (e.g. `sudo apt install xvfb`) so Renders can use a virtual display.',
  };
}

/** The first executable called `name` on PATH. */
export function findOnPath(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const dir of (env['PATH'] ?? '').split(delimiter)) {
    if (dir === '') continue;
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Starts the built app with these arguments, in its own process group on POSIX (so a kill takes
 * Chromium's helper processes with it). Output is piped.
 */
export function startApp(mainScript: string, appArgs: readonly string[], options: { cwd: string; root?: string }): { child: ChildProcess; kill(): void } {
  const plan = displayPlan(process.env, process.platform, findOnPath('xvfb-run'));
  if (plan.kind === 'none') throw new AppError(plan.message);
  const electron = electronBinary(options.root);
  const [command, args] =
    plan.kind === 'xvfb' ? [plan.xvfbRun, ['-a', electron, mainScript, ...appArgs]] : [electron, [mainScript, ...appArgs]];
  const group = process.platform !== 'win32';
  const child = spawnHeadless(command, args, { cwd: options.cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: group });
  const kill = (): void => {
    try {
      if (group && child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch {
      // Already gone.
    }
  };
  return { child, kill };
}
