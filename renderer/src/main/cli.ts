/**
 * Command-line arguments of the app. Pure: no Electron, so it can be unit-tested.
 *
 *   tuff-kit-viewer [schematic.litematic] [--client-jar <path>] [--views-dir <path>]
 *   ... --shot <out.png> [--meadow | --view <name> [--transparent]] [--size <W>x<H>] [--timeout <seconds>]
 *   ... --render <view>=<out.png> [--render <view>=<out.png> …] [--size <W>x<H>] [--transparent] [--timeout <seconds>]
 *   ... --ui-script <steps.json> --ui-out <window.png> [--size <W>x<H>] [--timeout <seconds>] [--workspace <dir>]
 *                                                     (dev: drive a hidden window; --workspace starts it with that Workspace)
 *
 * Unknown `--switches` are ignored, because Chromium and Electron add their own.
 */

import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** One requested output file. Studio jobs and orbits supply their own cameras. */
export interface ShotTarget {
  /** Name of a built-in or saved View; `undefined` means the default View. */
  readonly view: string | undefined;
  /** Absolute path of the PNG or MP4 to write. */
  readonly out: string;
}

/**
 * A headless launch (`--shot` or `--render`): read the jar and build the scene once, then Render
 * every target in order, write the PNGs and quit.
 */
export interface ShotArgs {
  readonly cutaway?: string;
  readonly orbit?: import('../preload/api.ts').ShotRequest['orbit'];
  readonly studio?: import('../preload/api.ts').ShotRequest['studio'];
  readonly meadow?: boolean;
  /** At least one; every `out` is different. */
  readonly renders: readonly ShotTarget[];
  readonly width: number | undefined;
  readonly height: number | undefined;
  readonly transparent: boolean;
  readonly timeoutMs: number;
}

/** A dev run that drives a hidden window with a script of steps and captures the whole window (`pnpm ui-shot`). */
export interface UiScriptArgs {
  /** Absolute path of the JSON steps file. */
  readonly script: string;
  /** Absolute path of the final whole-window PNG; named captures go next to it. */
  readonly out: string;
  /** Window content size. */
  readonly width: number | undefined;
  readonly height: number | undefined;
  readonly timeoutMs: number;
  /** Absolute path given with `--workspace`: the Workspace the harness window starts with. */
  readonly workspace?: string | undefined;
}

export interface LaunchArgs {
  /** Absolute path of the Schematic to open. */
  readonly schematicPath: string | undefined;
  /** Absolute path given with `--client-jar`. */
  readonly clientJarPath: string | undefined;
  readonly shot: ShotArgs | undefined;
  /** Absolute path given with `--views-dir`: where saved Views are read from and written to. */
  readonly viewsDir?: string | undefined;
  readonly uiScript?: UiScriptArgs | undefined;
}

export class CliError extends Error {
  override name = 'CliError';
}

export const DEFAULT_SHOT_TIMEOUT_MS = 60_000;

const VALUE_FLAGS = new Set(['--client-jar', '--shot', '--view', '--cutaway', '--size', '--timeout', '--views-dir', '--ui-script', '--ui-out', '--workspace']);
/** Flags that may be given more than once; every value is kept. */
const LIST_FLAGS = new Set(['--render']);
const BOOLEAN_FLAGS = new Set(['--transparent', '--meadow']);
const SHOT_ONLY_FLAGS = ['--view', '--size', '--transparent', '--timeout', '--meadow'];

/** Reads `<view>=<out.png>`. The View is everything before the first `=`, so the path may hold one. */
export function parseRenderTarget(text: string, abs: (path: string) => string): ShotTarget {
  const eq = text.indexOf('=');
  const view = eq === -1 ? '' : text.slice(0, eq).trim();
  const out = eq === -1 ? '' : text.slice(eq + 1);
  if (view === '' || out === '') throw new CliError(`--render must look like front-left=out/house.front-left.png, not "${text}"`);
  return { view, out: abs(out) };
}

/**
 * The arguments meant for the app: `process.argv` without the executable, and
 * without the app path when run as `electron <app>` (`process.defaultApp`).
 */
export function userArgs(argv: readonly string[], defaultApp: boolean): string[] {
  return argv.slice(defaultApp ? 2 : 1);
}

export function parseSize(text: string): { width: number; height: number } {
  const match = /^(\d+)x(\d+)$/i.exec(text.trim());
  const width = Number(match?.[1]);
  const height = Number(match?.[2]);
  if (!match || width < 1 || height < 1 || width > 16384 || height > 16384) {
    throw new CliError(`--size must look like 1280x800 (each side 1 to 16384), not "${text}"`);
  }
  return { width, height };
}

export function parseLaunchArgs(args: readonly string[], cwd: string): LaunchArgs {
  const values = new Map<string, string>();
  const lists = new Map<string, string[]>();
  const booleans = new Set<string>();
  const positionals: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith('--')) {
      // Single-dash switches come from Chromium (`-psn_…` on macOS and the like).
      if (!arg.startsWith('-')) positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    if (VALUE_FLAGS.has(flag) || LIST_FLAGS.has(flag)) {
      let value: string | undefined;
      if (eq !== -1) value = arg.slice(eq + 1);
      else value = args[++i];
      if (value === undefined || value === '') throw new CliError(`${flag} needs a value`);
      if (LIST_FLAGS.has(flag)) lists.set(flag, [...(lists.get(flag) ?? []), value]);
      else values.set(flag, value);
    } else if (BOOLEAN_FLAGS.has(flag)) {
      booleans.add(flag);
    }
  }

  if (positionals.length > 1) {
    throw new CliError(`Open one Schematic at a time (got ${positionals.length} paths)`);
  }
  // A Linux desktop entry passes files as `%U`, which file managers may fill with file:// URLs.
  const abs = (p: string): string => (p.startsWith('file://') ? fileURLToPath(p) : isAbsolute(p) ? p : resolve(cwd, p));
  const schematic = positionals[0];
  const clientJar = values.get('--client-jar');
  const shotOut = values.get('--shot');
  const renderTexts = lists.get('--render') ?? [];
  const headless = shotOut !== undefined || renderTexts.length > 0;
  const meadow = booleans.has('--meadow');
  const cutaway = values.get('--cutaway');
  if (cutaway && (!shotOut || values.has('--view') || meadow)) {
    throw new CliError('--cutaway requires --shot and sets its own View. Omit --view and --meadow.');
  }
  if (meadow && (!shotOut || values.has('--view') || booleans.has('--transparent'))) {
    throw new CliError('--meadow requires --shot and sets its own camera and background. Omit --view and --transparent.');
  }

  const uiScriptPath = values.get('--ui-script');
  const timeoutOf = (): number => {
    const timeoutText = values.get('--timeout');
    const timeoutSeconds = timeoutText === undefined ? DEFAULT_SHOT_TIMEOUT_MS / 1000 : Number(timeoutText);
    if (!(timeoutSeconds > 0)) throw new CliError(`--timeout must be a positive number of seconds, not "${timeoutText}"`);
    return timeoutSeconds * 1000;
  };

  let shot: ShotArgs | undefined;
  let uiScript: UiScriptArgs | undefined;
  if (uiScriptPath !== undefined) {
    if (headless) throw new CliError('--ui-script can not be used together with --shot or --render');
    const out = values.get('--ui-out');
    if (out === undefined) throw new CliError('--ui-script needs --ui-out <window.png>');
    const sizeText = values.get('--size');
    const size = sizeText === undefined ? undefined : parseSize(sizeText);
    const workspace = values.get('--workspace');
    uiScript = {
      script: abs(uiScriptPath),
      out: abs(out),
      width: size?.width,
      height: size?.height,
      timeoutMs: timeoutOf(),
      ...(workspace === undefined ? {} : { workspace: abs(workspace) }),
    };
  } else if (values.has('--workspace')) {
    // A person sets the Workspace in Settings; only the harness, with its throwaway profile, takes it here.
    throw new CliError('--workspace only works together with --ui-script (the dev harness)');
  } else if (headless) {
    const mode = shotOut !== undefined ? '--shot' : '--render';
    if (shotOut !== undefined && renderTexts.length > 0) throw new CliError('Use either --shot (one Render) or --render (any number), not both');
    if (renderTexts.length > 0 && values.has('--view')) throw new CliError('--view only works with --shot; --render names its View as <view>=<out.png>');
    if (schematic === undefined) throw new CliError(`${mode} needs a Schematic to open`);
    const renders: ShotTarget[] =
      shotOut !== undefined ? [{ view: values.get('--view'), out: abs(shotOut) }] : renderTexts.map((text) => parseRenderTarget(text, abs));
    const seen = new Set<string>();
    for (const target of renders) {
      if (seen.has(target.out)) throw new CliError(`Two Renders would write the same file: ${target.out}`);
      seen.add(target.out);
    }
    const sizeText = values.get('--size');
    const size = sizeText === undefined ? undefined : parseSize(sizeText);
    const timeoutMs = timeoutOf();
    shot = {
      ...(cutaway ? { cutaway } : {}),
      ...(meadow ? { meadow } : {}),
      renders,
      width: size?.width,
      height: size?.height,
      transparent: cutaway !== undefined || booleans.has('--transparent'),
      timeoutMs,
    };
  } else {
    const stray = SHOT_ONLY_FLAGS.filter((f) => values.has(f) || booleans.has(f));
    if (stray.length > 0) throw new CliError(`${stray.join(', ')} only work together with --shot or --render`);
  }

  const viewsDir = values.get('--views-dir');
  return {
    schematicPath: schematic === undefined ? undefined : abs(schematic),
    clientJarPath: clientJar === undefined ? undefined : abs(clientJar),
    shot,
    ...(viewsDir === undefined ? {} : { viewsDir: abs(viewsDir) }),
    ...(uiScript === undefined ? {} : { uiScript }),
  };
}
