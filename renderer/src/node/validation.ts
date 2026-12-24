import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { defaultServerJar, simulationCommand } from '../../../buildkit/src/commands/simulate.ts';
import { prepareSimulation, readProfile, SERVER_SHA256, summarize, type Profile } from '../../../buildkit/src/simulation.ts';
import type { VersionValidation } from '../core/validation.ts';
import { validationFor, versionFileName, versionId, type ValidationPreferences } from '../core/workspace/index.ts';
import { readBrief } from './workspace/index.ts';

type Evidence = NonNullable<VersionValidation['evidence']>;

function evaluate(evidence: Evidence, profile: Profile, requested?: ValidationPreferences): VersionValidation {
  const failures: string[] = [], gaps: string[] = [];
  const { rates, total, outside } = evidence;
  const goals = profile.minimumPerHour ?? {};
  for (const { item, perHour } of rates) {
    const goal = goals[item];
    if (goal !== undefined && perHour < goal) failures.push(`${item} fell below ${goal} per hour.`);
  }
  if (outside !== undefined && outside > (profile.maxOutside ?? 0)) {
    failures.push(`${outside} outside the intended box. Allowed up to ${profile.maxOutside ?? 0}.`);
  }
  if (total === 0) gaps.push('No new entities were observed to check containment.');
  if (rates.length && rates.every(rate => rate.delta <= 0)) gaps.push('No net production was observed.');
  if (requested?.enabled) {
    if (requested.production && !rates.length) gaps.push('Production was not measured.');
    if (requested.containment && !profile.watch) gaps.push('Spawn locations were not checked.');
    if (requested.target && (requested.target !== profile.target || !Object.keys(goals).length)) {
      gaps.push('Check the performance target against the measurements in this trial.');
    }
    if (requested.conditions && requested.conditions !== profile.conditions) {
      gaps.push('This trial does not confirm the requested test conditions.');
    }
  }
  const status = failures.length ? 'failed' : gaps.length ? 'partial' : 'passed';
  return { status, reasons: [...failures, ...gaps], evidence };
}

async function regularFile(file: string) {
  if (!(await lstat(file)).isFile()) throw new Error(`Expected a regular file at ${file}`);
  return readFile(file);
}

async function directory(path: string) {
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (stat && !stat.isDirectory()) throw new Error(`Expected a folder without links at ${path}`);
  return !!stat;
}

async function versionBytes(dir: string, number: number) {
  const name = versionFileName(basename(dir), number, 'schematic');
  if (!await directory(dir)) throw new Error('The Build folder is missing.');
  const bytes = await regularFile(join(dir, name));
  return { bytes, name, sha256: createHash('sha256').update(bytes).digest('hex') };
}

interface Conditions {
  schematic: string;
  sha256: string;
  started: string;
  minecraft: string;
  serverSha256: string;
  profile: unknown;
  world: string;
  limitations: string[];
}

/** Only the generated header of matching notes can attest to the original hard checks. */
function structuralChecks(notes: string, name: string, sha256: string): VersionValidation['structural'] {
  const header = notes.replaceAll('\r\n', '\n').split('\n## ')[0]!;
  const pin = header.match(/^- Schematic: (\S+) \(sha256 ([a-f0-9]{16,64})\)$/m);
  if (pin?.[1] !== name || !sha256.startsWith(pin[2]!)) return undefined;
  const block = header.match(/^- Hard checks:\n((?:  - [^\n]+\n)+)/m)?.[1];
  if (!block) return undefined;
  const fields = [...block.matchAll(/^  - (\w+): (ok|FAILED): (.+)$/gm)];
  const expected = /^- Palette: none$/m.test(header) ? ['size', 'floating'] : ['palette', 'size', 'floating'];
  const complete = expected.every(key => fields.some(m => m[1] === key && m[2] === 'ok'));
  const failed = fields.some(m => m[2] === 'FAILED');
  return { status: failed ? 'failed' : complete ? 'passed' : 'partial', checks: fields.map(m => m[0].slice(4)) };
}

export async function readValidation(dir: string, number: number, expectedHash?: string): Promise<VersionValidation> {
  const version = await versionBytes(dir, number);
  if (expectedHash && expectedHash !== version.sha256) return { status: 'untested', reasons: ['The selected Version has changed.'] };
  const notes = await regularFile(join(dir, versionFileName(basename(dir), number, 'notes'))).catch(() => undefined);
  const result = await readTrial(dir, number, version);
  if (notes) result.structural = structuralChecks(notes.toString(), version.name, version.sha256);
  return result;
}

/** Only trust a finished trial whose raw observations reproduce its reported measurements. */
async function readTrial(dir: string, number: number, { name, bytes, sha256 }: Awaited<ReturnType<typeof versionBytes>>): Promise<VersionValidation> {
  const untested = (reason: string): VersionValidation => ({ status: 'untested', reasons: [reason] });
  const scratch = join(dir, 'scratch'), root = join(scratch, 'simulations');
  const prefix = versionId(basename(dir), number) + '-';
  if (!await directory(scratch) || !await directory(root)) return untested('No simulation recorded for this Version.');
  const folders = (await readdir(root, { withFileTypes: true })).filter(d => d.isDirectory() && d.name.startsWith(prefix));
  if (!folders.length) return untested('No simulation recorded for this Version.');
  const trials: { path: string; conditions: Conditions }[] = [];
  for (const folder of folders) {
    const path = join(root, folder.name);
    try {
      const c: Conditions = JSON.parse(String(await regularFile(join(path, 'conditions.json'))));
      if (c.schematic === name && c.sha256 === sha256 && Number.isFinite(Date.parse(c.started))) {
        trials.push({ path, conditions: c });
      }
    } catch { /* A trial may still be starting. */ }
  }
  trials.sort((a, b) => Date.parse(b.conditions.started) - Date.parse(a.conditions.started));
  if (!trials.length) return untested('No evidence matches this Schematic. Retest this Version.');
  const brief = await readBrief(dir).catch(() => undefined);
  for (const { path, conditions: c } of trials) {
    try {
      if (c.minecraft !== '26.3' || c.serverSha256 !== SERVER_SHA256 || typeof c.world !== 'string' ||
          !Array.isArray(c.limitations) || !c.limitations.every(s => typeof s === 'string')) continue;
      const saved = JSON.parse(String(await regularFile(join(path, 'summary.json'))));
      const profile = readProfile(c.profile);
      const { placement } = prepareSimulation(bytes, profile);
      const raw = await regularFile(join(path, 'observations.jsonl'));
      const { summary } = summarize(raw.toString(), profile, placement.occupants.length);
      // Early reports used a fixed setup clock, before setupTicks was stored.
      if (!isDeepStrictEqual({ setupTicks: 100, ...saved }, JSON.parse(JSON.stringify(summary)))) continue;
      const result = evaluate({
        path, started: c.started, world: c.world, limitations: c.limitations,
        profile: JSON.stringify(profile, null, 2), warmupTicks: profile.warmupTicks, measureTicks: profile.measureTicks,
        rates: Object.entries(summary.measurement.items).map(([item, { delta, perHour }]) => ({ item, delta, perHour })),
        ...(profile.watch ? { watch: profile.watch, ...summary.allSpawns } : {}),
      }, profile, brief && validationFor(brief));
      if (path !== trials[0]!.path) {
        result.reasons.unshift('A newer trial is incomplete or inconsistent. Showing the last verified measurements.');
        if (result.status === 'passed') result.status = 'partial';
      }
      return result;
    } catch { /* Never apply a broken or incomplete report to a Version. */ }
  }
  return untested('The trial is incomplete or inconsistent. Check the server log or retest.');
}

const running = new Set<string>();

/** Launch the toolkit's own harness. Never execute code from the selected Workspace. */
export async function retestVersion(dir: string, number: number, options: { jar?: string; profile?: string } = {}) {
  const { name, sha256 } = await versionBytes(dir, number);
  const file = join(dir, name);
  if (running.has(file)) throw new Error('A test of this Version is already running.');
  running.add(file);
  try {
    const previous = await readValidation(dir, number, sha256);
    const saved = options.profile ? undefined : previous.evidence?.profile;
    const profile = options.profile ?? join(dir, 'scratch', 'simulation.json');
    if (!saved && !(await lstat(profile).catch(() => undefined))?.isFile()) {
      throw Object.assign(new Error('Choose the JSON simulation profile for this Version.'), { code: 'NEED_PROFILE' });
    }
    const jar = options.jar ?? defaultServerJar();
    if (!(await lstat(jar).catch(() => undefined))?.isFile()) {
      throw Object.assign(new Error('Choose the Mojang Java 26.3 server bundle.'), { code: 'NEED_JAR' });
    }
    const runtime = process as NodeJS.Process & { resourcesPath?: string; defaultApp?: boolean };
    const packaged = runtime.resourcesPath && !runtime.defaultApp;
    const checkout = resolve(import.meta.dirname, '../../..');
    const source = join(packaged ? runtime.resourcesPath! : join(checkout, 'buildkit'), 'gametest', 'Simulation.java');
    const command = simulationCommand(source, packaged ? undefined : checkout);
    const temp = await mkdtemp(join(tmpdir(), 'tuff-retest-'));
    try {
      const config = join(temp, 'profile.json');
      await writeFile(config, saved ?? await regularFile(profile));
      await command.run([file, '--profile', config, '--server-jar', resolve(jar)], { cwd: dir, stdout() {}, stderr() {} });
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
    if ((await versionBytes(dir, number)).sha256 !== sha256) throw new Error('The Version changed during the test. Retest it.');
    return await readValidation(dir, number, sha256);
  } finally {
    running.delete(file);
  }
}
