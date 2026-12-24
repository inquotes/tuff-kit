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
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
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
  console.log('pnpm studio <workspace/builds/name> --orbit cinematic|technical [--format landscape|portrait|square] [--seconds 3-30] [--version v002] [--no-build]');
  console.log('pnpm studio <workspace> --all --orbit cinematic|technical [--format landscape|portrait|square] [--seconds 3-30] [--no-build]');
  console.log('Orbit backgrounds: --background studio|grid|#rrggbb|scenic [--locations auto|meadow|lake|...] [--lights golden-hour|clear-day|misty-morning|blue-hour]');
  console.log('Orbit finish: [--finish clean|scenic|grid] [--music off|auto|meadow|dusk|drift|ancient|workshop] [--wav file] [--variation 1-3] [--volume 0-100] [--ambience 0-100]');
  console.log('Orbit text: [--brand text] [--position left|center|right] [--brand-size 60-150] [--opacity 0-100] [--title text] [--facts text] [--cta text]');
  console.log('Orbit camera: [--tilt 2-80] [--zoom 75-300] [--start 0-359] (angles in degrees, zoom in percent)');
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
async function render(args: string[]) {
  const child = spawnHeadless(electron, [mainScript, ...args], { cwd, stdio: ['ignore', 'inherit', 'inherit'], detached: group });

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
  function stop() {
    process.exitCode = 130;
    killApp();
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const [code, signal] = await once(child, 'exit');
    if (code !== 0 && process.exitCode !== 130) {
      console.error('shot: failed (' + (signal ?? 'exit code ' + code) + ')');
      process.exitCode = code ?? 1;
    }
  } catch (error) {
    die('could not start Electron: ' + (error as Error).message);
  } finally {
    clearTimeout(killer);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

if (studio && appArgs.includes('--all')) {
  if (!appArgs.some(a => /^--orbit(=|$)/.test(a)) || appArgs.some(a => /^--version(=|$)/.test(a)))
    die('Use --all with a Workspace and --orbit. Each Build uses its latest readable Version.');
  const { readWorkspace } = await import('../src/node/workspace/index.ts');
  const workspace = await readWorkspace(resolve(cwd, appArgs[1]!));
  const builds = workspace.builds.filter(b => b.versions.length);
  if (!builds.length) die('No Builds with Versions in ' + workspace.dir);
  const options = appArgs.slice(2).filter(a => a !== '--all');
  for (const [i, build] of builds.entries()) {
    console.log('Orbit ' + (i + 1) + '/' + builds.length + ' ' + build.name);
    await render(['--studio', build.dir, ...options]);
    if (process.exitCode === 130) break;
  }
} else await render(appArgs);
