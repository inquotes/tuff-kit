/**
 * Dev harness: drive the real app's window, hidden, with a script of steps and capture the whole
 * window (toolbar, side panel, dialogs) as PNGs. The way to look at UI you can't click by hand.
 *
 *   pnpm ui-shot [schematic] --out <window.png> --steps <steps.json> [--size 1280x800]
 *                [--views-dir <dir>] [--client-jar <path>] [--timeout <seconds>] [--workspace <dir>] [--no-build]
 *
 * The steps file format is documented in src/main/uiScript.ts. `{"capture": "name"}` steps write
 * `<dir of --out>/<name>.png`; the final state is written to --out. Exits 0 when everything was
 * captured, non-zero otherwise (with the window's console on stderr). Never shows a window.
 *
 * The window gets a throwaway profile, so it starts with no Workspace unless `--workspace <dir>`
 * names one (it is remembered in that profile only; the app's own setting is never touched).
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { spawnHeadless } from '../src/node/shotProfile.ts';

const USAGE =
  'usage: pnpm ui-shot [schematic] --out <window.png> --steps <steps.json> [--size WxH] [--views-dir <dir>] [--client-jar <path>] [--timeout <s>] [--workspace <dir>] [--no-build]';
const DEFAULT_TIMEOUT_S = 120;
const GRACE_S = 20;

const root = join(import.meta.dirname, '..');
const cwd = process.env['INIT_CWD'] ?? process.cwd();

function die(message: string): never {
  process.stderr.write(`ui-shot: ${message}\n`);
  process.exit(2);
}

const input = process.argv.slice(2);
if (input.length === 0 || input.includes('--help') || input.includes('-h')) die(USAGE);

let build = true;
let hasOut = false;
let hasSteps = false;
let timeoutS = DEFAULT_TIMEOUT_S;
const appArgs: string[] = [];
for (let i = 0; i < input.length; i++) {
  const arg = input[i]!;
  if (arg === '--no-build') build = false;
  else if (arg === '--out' || arg.startsWith('--out=')) {
    hasOut = true;
    appArgs.push(arg.replace(/^--out/, '--ui-out'));
  } else if (arg === '--steps' || arg.startsWith('--steps=')) {
    hasSteps = true;
    appArgs.push(arg.replace(/^--steps/, '--ui-script'));
  } else {
    if (arg === '--timeout') timeoutS = Number(input[i + 1]) || DEFAULT_TIMEOUT_S;
    else if (arg.startsWith('--timeout=')) timeoutS = Number(arg.slice('--timeout='.length)) || DEFAULT_TIMEOUT_S;
    appArgs.push(arg);
  }
}
if (!hasOut || !hasSteps) die(`--out and --steps are required\n${USAGE}`);
if (!appArgs.some((a) => a === '--timeout' || a.startsWith('--timeout='))) appArgs.push('--timeout', String(timeoutS));

if (build) {
  const result = spawnSync('pnpm', ['exec', 'electron-vite', 'build'], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stdout + result.stderr);
    die('the build failed');
  }
}

const mainScript = join(root, process.env['TUFFKIT_OUT'] ?? 'out', 'main', 'index.js');
if (!existsSync(mainScript)) die(`${mainScript} is missing; run without --no-build`);

const electron = createRequire(import.meta.url)('electron') as unknown as string;
const group = process.platform !== 'win32';
const child = spawnHeadless(electron, [mainScript, ...appArgs], { cwd, stdio: ['ignore', 'inherit', 'inherit'], detached: group });

function killApp(): void {
  try {
    if (group && child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {
    // Already gone.
  }
}

const killer = setTimeout(() => {
  process.stderr.write(`ui-shot: the app did not exit within ${timeoutS + GRACE_S} s; killing it\n`);
  killApp();
}, (timeoutS + GRACE_S) * 1000);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    killApp();
    process.exitCode = 130;
  });
}

child.on('error', (error) => {
  clearTimeout(killer);
  process.stderr.write(`ui-shot: could not start Electron: ${error.message}\n`);
  process.exitCode = 2;
});
child.on('exit', (code, signal) => {
  clearTimeout(killer);
  // Chromium helpers left in the group go too.
  killApp();
  // Let the launcher finish removing the temporary profile before Node exits.
  if (code === 0 || process.exitCode === 130) return;
  process.stderr.write(`ui-shot: failed (${signal ?? `exit code ${code}`})\n`);
  process.exitCode = code ?? 1;
});
