/**
 * `tuff-kit make-version`: the one step of a Run that makes a Version. Runs the Build's build.ts
 * twice, refuses when a hard check fails or the two runs differ, then writes
 * `<build>_vNNN.litematic` (never over an existing file) and starts `<build>_vNNN.notes.md`.
 */

import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { LAYOUT, validationFor, versionDisplayName, versionFileName, versionId, type Brief } from '../../../renderer/src/core/workspace/index.ts';
import { readBuild } from '../../../renderer/src/node/workspace/index.ts';
import type { Command, CommandIo } from '../command.ts';
import { UsageError } from '../command.ts';
import { formatSummary, MAKE_VERSION_ENV, reportSize, type SavedReport, type VersionTarget } from '../save.ts';
import { CHECKOUT } from './init.ts';

const USAGE = `usage: tuff-kit make-version <build-dir>

Makes the Build's next Version from its build.ts, once per Run:
  1. runs \`node build.ts\` twice (its save() writes to a temporary place, not scratch/),
  2. refuses if a hard check fails, if build.ts calls save() other than once, or if the
     two runs give different Schematics (something in build.ts isn't seeded),
  3. writes <build>_vNNN.litematic with the next number (stored name "Cottage v001"),
     never over an existing file,
  4. starts <build>_vNNN.notes.md with the facts (tuff-kit commit, Palette, size, block
     counts, checks) and marked sections for the agent to fill in.`;

export interface GitState {
  readonly commit: string;
  readonly dirty: boolean | undefined;
}

export async function gitState(checkout: string = CHECKOUT): Promise<GitState> {
  const run = promisify(execFile);
  try {
    const { stdout: head } = await run('git', ['-C', checkout, 'rev-parse', 'HEAD']);
    let dirty: boolean | undefined;
    try {
      const { stdout: status } = await run('git', ['-C', checkout, 'status', '--porcelain'], { maxBuffer: 16 * 1024 * 1024 });
      dirty = status.trim() !== '';
    } catch {
      dirty = undefined;
    }
    return { commit: head.trim(), dirty };
  } catch {
    return { commit: 'unknown (not a git checkout, or git is missing)', dirty: undefined };
  }
}

interface RunResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function runScript(buildDir: string, target: VersionTarget): Promise<RunResult> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [LAYOUT.buildScript], {
      cwd: buildDir,
      env: { ...process.env, [MAKE_VERSION_ENV]: JSON.stringify(target) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => (stdout += c.toString()));
    child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
    child.on('error', reject);
    child.on('exit', (code) => resolvePromise({ code, stdout, stderr }));
  });
}

export class VersionRefused extends Error {
  override name = 'VersionRefused';
}

async function runOnce(buildDir: string, dir: string, run: number, name: string, time: number): Promise<{ bytes: Buffer; report: SavedReport; output: RunResult }> {
  const target: VersionTarget = { schematic: join(dir, `run${run}.litematic`), report: join(dir, `run${run}.json`), name, time };
  const output = await runScript(buildDir, target);
  if (!existsSync(target.report) || !existsSync(target.schematic)) {
    const why = output.code === 0 ? 'it never called save()' : `it failed (exit code ${output.code})`;
    throw new VersionRefused(`build.ts made no Schematic: ${why}.${output.stderr.trim() === '' ? '' : `\n${output.stderr.trim()}`}`);
  }
  const report = JSON.parse(await readFile(target.report, 'utf8')) as SavedReport;
  if (report.saves !== 1) throw new VersionRefused(`build.ts called save() ${report.saves} times; it must call it exactly once`);
  if (output.code !== 0 && report.ok) throw new VersionRefused(`build.ts failed after saving (exit code ${output.code}):\n${output.stderr.trim()}`);
  return { bytes: await readFile(target.schematic), report, output };
}

export interface MadeVersion {
  readonly number: number;
  readonly schematic: string;
  readonly notes: string;
  readonly report: SavedReport;
}

/** Makes the next Version of the Build in `buildDir`. Throws `VersionRefused` with the reason when it can't. */
export async function makeVersion(buildDir: string, options: { now?: Date; git?: GitState } = {}): Promise<MadeVersion> {
  const folder = await readBuild(buildDir);
  if (folder.brief === undefined) throw new VersionRefused(`The Brief can't be read: ${folder.briefProblem ?? 'unknown problem'}`);
  if (!folder.hasBuildScript) throw new VersionRefused(`${join(folder.dir, LAYOUT.buildScript)} doesn't exist`);
  const number = folder.nextVersion;
  const name = versionDisplayName(folder.name, number);
  const now = options.now ?? new Date();
  const time = Math.floor(now.getTime() / 1000) * 1000;

  const temp = await mkdtemp(join(tmpdir(), 'tuff-kit-make-version-'));
  try {
    const first = await runOnce(folder.dir, temp, 1, name, time);
    if (!first.report.ok) {
      throw new VersionRefused(`A hard check failed, so no Version was made:\n${formatSummary(join(temp, 'run1.litematic'), first.report)}`);
    }
    const second = await runOnce(folder.dir, temp, 2, name, time);
    if (!first.bytes.equals(second.bytes)) {
      throw new VersionRefused(
        'build.ts gave a different Schematic on its second run, so it is not deterministic. Seed every random choice ' +
          '(use build.mix / build.gradient with a seed, never Math.random or the clock).',
      );
    }

    // Read the folder again: another Run may have made this number meanwhile.
    if ((await readBuild(folder.dir)).nextVersion !== number) throw new VersionRefused(`Version ${versionId(folder.name, number)} appeared while this ran; run make-version again`);
    const schematic = join(folder.dir, versionFileName(folder.name, number, 'schematic'));
    const notes = join(folder.dir, versionFileName(folder.name, number, 'notes'));
    await writeFile(schematic, first.bytes, { flag: 'wx' });
    const script = await readFile(join(folder.dir, LAYOUT.buildScript));
    const git = options.git ?? (await gitState());
    await writeFile(
      notes,
      notesText({ build: folder.name, brief: folder.brief, number, report: first.report, git, now, schematicBytes: first.bytes, script }),
      { flag: 'wx' },
    );
    return { number, schematic, notes, report: first.report };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export function notesText(f: { build: string; brief?: Brief; number: number; report: SavedReport; git: GitState; now: Date; schematicBytes: Uint8Array; script: Uint8Array }): string {
  const r = f.report;
  const type = f.brief?.buildType ?? 'architectural';
  const validation = validationFor(f.brief ?? {});
  const palette = r.palette ? `${r.palette.name} (strict: ${r.palette.strict}): ${r.palette.families.join(', ')}` : 'none';
  const design = [
    type === 'architectural' ? '' : 'Explain the mechanism, inputs, outputs, clearances and maintenance access.',
    type === 'technical' ? 'Explain why each component is needed.' :
      `the plan in a few lines. The role plan: each role, its blocks with their values, and the
     value gap between roles that touch. Then the openings, the accent, and each block from outside
     the Palette with why. Name any principle the build departs from, and why.`,
  ].filter(Boolean).join('\n     ');
  const evidence = validation.enabled ? `
## Functional validation

<!-- AGENT: Run simulate on this numbered Schematic with scratch/simulation.json.
     Check the full SHA-256 in conditions.json. Cite the evidence folder, actual conditions,
     duration, requested measurements, targets and outcomes. Explain any failure, missing
     evidence or unsupported check. Keep scratch trials separate. -->
` : '';
  const previous = f.number > 1 ? versionId(f.build, f.number - 1) : undefined;
  const dirty = f.git.dirty === undefined ? 'unknown whether the checkout had uncommitted changes' : f.git.dirty ? 'the checkout had uncommitted changes' : 'clean checkout';
  const checks = r.checks.map((c) => `  - ${c.name}: ${c.ok ? 'ok' : 'FAILED'}: ${c.message}`).join('\n');
  const warnings = r.warnings.length === 0 ? '' : `- Warnings:\n${r.warnings.map((w) => `  - ${w}`).join('\n')}\n`;
  return `# ${versionDisplayName(f.build, f.number)}

<!-- Facts written by \`tuff-kit make-version\`. Leave them as they are. -->

- Made: ${f.now.toISOString().replace(/\.\d+Z$/, 'Z')}
- tuff-kit: ${f.git.commit} (${dirty})
${type === 'architectural' ? '' : `- Build type: ${type}\n`}- Palette: ${palette}
- Size: ${reportSize(r, 'W x H x D')}
- Blocks: ${r.blockCount}
  - by Family: ${r.byFamily.map(([fam, n]) => `${fam} ${n}${r.palette && !r.palette.families.includes(fam) ? ' (bridging, not in the Palette)' : ''}`).join(', ')}
  - by block: ${r.byBlock.map(([b, n]) => `${b} ${n}`).join(', ')}
- Hard checks:
${checks}
${warnings}- Schematic: ${versionFileName(f.build, f.number, 'schematic')} (sha256 ${sha(f.schematicBytes).slice(0, 16)})
- build.ts: sha256 ${sha(f.script).slice(0, 16)}

## Player experience

<!-- AGENT: Describe this Version for someone showing it to another player. What is worth
seeing, from where, and why? Give useful landmarks or bounds in merged Schematic cells
(minimum corner = 0,0,0, +X east, +Y up, +Z south). If applicable, explain how to use it,
the intended result and any important constraints. Distinguish intent from actual tests.
Include relevant facts carried over from previous Versions. Omit private information. -->

## Which blocks went where, and why

<!-- AGENT: ${design} -->
${evidence}
## What changed since ${previous ?? 'the last Version'}

<!-- AGENT: ${previous === undefined ? '"First Version." and the approach in two or three lines.' : 'Revise: one line per Feedback item, what you did or why not, then any other change and why. Fresh take: how it differs from the earlier Versions.'}
     End with what you saw in the last Renders and left as it is. -->
`;
}

export const makeVersionCommand: Command = {
  name: 'make-version',
  summary: "Make the Build's next Version from its build.ts (once per Run)",
  usage: USAGE,
  async run(args: readonly string[], io: CommandIo): Promise<number> {
    if (args.length !== 1 || args[0]!.startsWith('-')) throw new UsageError(args.length === 0 ? 'name the Build folder' : `expected one Build folder, got ${args.join(' ')}`);
    const dir = resolve(io.cwd, args[0]!);
    try {
      const made = await makeVersion(dir);
      io.stdout(
        `Made ${versionDisplayName(made.report.build, made.number)}:\n  ${made.schematic}\n  ${made.notes}  <- fill in its AGENT sections\n` +
          `Checks: ${made.report.checks.map((c) => `${c.name} ok`).join(', ')}${made.report.warnings.length > 0 ? `; ${made.report.warnings.length} warning(s), see the notes` : ''}\n`,
      );
      return 0;
    } catch (error) {
      if (error instanceof VersionRefused) {
        io.stderr(`tuff-kit make-version: no Version made. ${error.message}\n`);
        return 1;
      }
      throw error;
    }
  },
};
