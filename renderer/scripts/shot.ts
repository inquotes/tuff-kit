/**
 * Dev screenshot harness: Render a Schematic to a PNG with the real app in a hidden window.
 *
 *   pnpm shot <schematic> --out <file.png> [--view <name> | --meadow] [--size 1280x800]
 *             [--client-jar <path>] [--transparent] [--timeout <seconds>] [--no-build]
 *
 * Builds the app (unless --no-build), starts it with `--shot`, and exits with the
 * app's code: 0 once the PNG is written (its path is printed), non-zero otherwise,
 * with the window's console and errors on stderr. Never waits longer than the
 * timeout plus a grace period.
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { spawnHeadless } from '../src/node/shotProfile.ts';

const USAGE =
  'usage: pnpm shot <schematic> --out <file.png> [--view <name> | --meadow] [--size WxH] [--client-jar <path>] [--transparent] [--timeout <s>] [--no-build]';
const studio = process.argv[2] === '--studio';
const DEFAULT_TIMEOUT_S = studio ? 600 : 60;
const GRACE_S = 20;

const root = join(import.meta.dirname, '..');
const cwd = process.env['INIT_CWD'] ?? process.cwd();

function die(message: string): never {
  process.stderr.write(`shot: ${message}\n`);
  process.exit(2);
}

const input = process.argv.slice(2);
if (studio && (input.length < 2 || input.includes('--help') || input.includes('-h'))) {
  console.log('pnpm studio <workspace/builds/name> [--version latest|v002] [--collection pinterest|essentials|mood|saved|favorites] [--shots hero,detail] [--locations meadow,lake,library/courtyard|auto|all] [--lights golden-hour,clear-day] [--rotations 0,90] [--variations 0,1] [--ground auto|level|blend] [--surface native|sand|stone|...] [--relief 0-100] [--vegetation 0-100] [--waterline 0-150] [--no-build]');
  process.exit(input.length < 2 ? 2 : 0);
}
if (input.length === 0 || input.includes('--help') || input.includes('-h')) die(USAGE);

let build = true;
let hasOut = false;
let timeoutS = DEFAULT_TIMEOUT_S;
const appArgs: string[] = [];
for (let i = 0; i < input.length; i++) {
  const arg = input[i]!;
  if (arg === '--no-build') build = false;
  else if (arg === '--out' || arg.startsWith('--out=')) {
    hasOut = true;
    appArgs.push(arg.replace(/^--out/, '--shot'));
  } else {
    if (arg === '--timeout') timeoutS = Number(input[i + 1]) || DEFAULT_TIMEOUT_S;
    else if (arg.startsWith('--timeout=')) timeoutS = Number(arg.slice('--timeout='.length)) || DEFAULT_TIMEOUT_S;
    appArgs.push(arg);
  }
}
if (!studio && !hasOut) die(`--out is required\n${USAGE}`);

if (build) {
  const result = spawnSync(process.execPath, [join(root, 'node_modules/electron-vite/bin/electron-vite.js'), 'build'], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stdout + result.stderr);
    die('the build failed');
  }
}

const mainScript = join(root, process.env['TUFFKIT_OUT'] ?? 'out', 'main', 'index.js');
if (!existsSync(mainScript)) die(`${mainScript} is missing; run without --no-build`);

const electron = createRequire(import.meta.url)('electron') as unknown as string;
// Its own process group on POSIX, so a kill takes Chromium's helper processes with it.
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
  process.stderr.write(`shot: the app did not exit within ${timeoutS + GRACE_S} s; killing it\n`);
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
  process.stderr.write(`shot: could not start Electron: ${error.message}\n`);
  process.exitCode = 2;
});
child.on('exit', (code, signal) => {
  clearTimeout(killer);
  // Let the launcher finish removing the temporary profile before Node exits.
  if (code === 0 || process.exitCode === 130) return;
  process.stderr.write(`shot: failed (${signal ?? `exit code ${code}`})\n`);
  process.exitCode = code ?? 1;
});
