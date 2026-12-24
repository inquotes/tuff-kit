import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { isValidName, LAYOUT, parseVersionFileName } from '../../../renderer/src/core/workspace/names.ts';
import type { Command } from '../command.ts';
import { UsageError } from '../command.ts';
import { prepareSimulation, readProfile, SERVER_SHA256, summarize } from '../simulation.ts';

const USAGE = `usage: tuff-kit simulate <file.litematic> [--profile <simulation.json>] [--server-jar <server.jar>]

Measure a numbered Version or <build>/scratch/<build>.litematic in a disposable GameTest world.
Requires JDK 25 on PATH and Mojang's unmodified server bundle. See docs/simulation.md.
Defaults to <build>/scratch/simulation.json and TUFF_KIT_SERVER_JAR or the local 26.3 cache.
Writes numbered evidence under scratch/simulations/ and scratch trials under scratch/trials/.
Exit 0 means the simulation completed, including when no items arrived or spawns were outside.`;

export function defaultServerJar(): string {
  const cache = process.env.LOCALAPPDATA || process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
  return process.env.TUFF_KIT_SERVER_JAR || join(cache, 'tuff-kit', 'gametest', '26.3', 'server.jar');
}

function sha256(data: Uint8Array) {
  return createHash('sha256').update(data).digest('hex');
}

function outsideCheckout(dir: string, checkout?: string) {
  if (!checkout) return;
  const path = relative(realpathSync(checkout), realpathSync(dir));
  if (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)) {
    throw new Error('Keep the Build and simulation results in a Workspace outside the checkout');
  }
}

async function runServer(work: string, results: string) {
  const log = join(results, 'server.log');
  const fd = openSync(log, 'wx');
  function run(command: string, args: string[]) {
    return new Promise<void>((resolve, reject) => {
      const child = spawn(command, args, { cwd: work, stdio: ['ignore', fd, fd], windowsHide: true });
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve() : reject(new Error(`${command} failed. See ${log}`)));
    });
  }
  try {
    await run('java', ['-version']);
    await run('javac', ['-version']);
    await run('java', ['-DbundlerMainClass=net.minecraft.gametest.Main', '-jar', 'server.jar', '--help']);
    const jars = ['libraries', 'versions'].flatMap(dir =>
      readdirSync(join(work, dir), { recursive: true, encoding: 'utf8' }).filter(p => p.endsWith('.jar')).map(p => join(dir, p)));
    const cp = ['.', ...jars].join(delimiter);
    await run('javac', ['-proc:none', '-cp', cp, 'Simulation.java']);
    await run('java', ['-Xmx2G', '-XX:ActiveProcessorCount=5', '-cp', cp, 'Simulation', join(results, 'observations.jsonl')]);
  } finally {
    closeSync(fd);
  }
}

/** The CLI and app supply their own trusted copy of the harness. */
export function simulationCommand(sourcePath: string, checkout?: string): Command {
  const run: Command['run'] = async (args, io) => {
    let parsed;
    try {
      parsed = parseArgs({ args: [...args], allowPositionals: true, options: {
        profile: { type: 'string' }, 'server-jar': { type: 'string' },
      } });
    } catch (error) {
      throw new UsageError((error as Error).message);
    }
    const { positionals, values } = parsed;
    const file = resolve(io.cwd, positionals[0] ?? '');
    const name = basename(file);
    const numbered = parseVersionFileName(name)?.kind === 'schematic';
    const build = numbered ? dirname(file) : dirname(dirname(file));
    const scratch = join(build, LAYOUT.scratch);
    if (positionals.length !== 1 || (!numbered && (dirname(file) !== scratch ||
        !isValidName(basename(build)) || name !== basename(build) + '.litematic'))) {
      throw new UsageError('Name one numbered Version or <build>/scratch/<build>.litematic');
    }
    outsideCheckout(build, checkout);
    const profilePath = values.profile ? resolve(io.cwd, values.profile) : join(scratch, 'simulation.json');
    const profile = readProfile(JSON.parse(readFileSync(profilePath, 'utf8')));
    const bytes = readFileSync(file);
    const { plan, placement } = prepareSimulation(bytes, profile);
    const jar = await readFile(resolve(io.cwd, values['server-jar'] ?? defaultServerJar()));
    if (sha256(jar) !== SERVER_SHA256) throw new Error('Unexpected SHA-256 for Mojang’s 26.3 server bundle');
    const source = readFileSync(sourcePath);
    const parent = join(scratch, numbered ? 'simulations' : 'trials');
    for (const dir of [scratch, parent]) {
      mkdirSync(dir, { recursive: true });
      if (!lstatSync(dir).isDirectory()) throw new Error(`Expected a directory without links: ${dir}`);
      outsideCheckout(dir, checkout);
    }
    outsideCheckout(tmpdir(), checkout);
    const results = mkdtempSync(join(parent, basename(name, '.litematic') + '-'));
    io.stderr(`Simulation evidence: ${results}\n`);
    const conditions = {
      started: new Date().toISOString(), schematic: name, sha256: sha256(bytes), placement, profile,
      minecraft: '26.3', serverSha256: SERVER_SHA256, harnessSha256: sha256(source), node: process.version,
      world: 'Fresh GameTest overworld, Normal, no players. Flat stone at Y=99 over chunks -1..1 on X and Z, all forced. Placement after at least 100 ticks once all chunks tick.',
      limitations: [
        'State placement and original entities only. No client paste, uneven terrain, player activity or plugins.',
        'Counts are container deltas, excluding items in transit. Rates use 72,000 simulated ticks per hour.',
        'Spawns are first sightings after ticks. No guarantee of exact birth position, future rates or containment.',
      ],
    };
    writeFileSync(join(results, 'conditions.json'), JSON.stringify(conditions, null, 2) + '\n');
    const work = mkdtempSync(join(tmpdir(), 'tuff-simulation-'));
    try {
      writeFileSync(join(work, 'input.litematic'), bytes);
      writeFileSync(join(work, 'plan.json'), JSON.stringify(plan));
      await writeFile(join(work, 'server.jar'), jar);
      writeFileSync(join(work, 'Simulation.java'), source);
      await runServer(work, results);
    } finally {
      await rm(work, { recursive: true, force: true, maxRetries: 3 });
    }
    const raw = readFileSync(join(results, 'observations.jsonl'), 'utf8');
    const { spawns, summary } = summarize(raw, profile, placement.occupants.length);
    writeFileSync(join(results, 'spawns.json'), JSON.stringify(spawns, null, 2) + '\n');
    const report = JSON.stringify(summary, null, 2) + '\n';
    writeFileSync(join(results, 'summary.json'), report);
    io.stdout(report);
    return 0;
  };
  return { name: 'simulate', summary: 'Measure a technical Build in a disposable Minecraft world', usage: USAGE, run };
}
