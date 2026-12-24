/**
 * Saving a Build: as work in progress into the Build's `scratch/` folder, or, when run by
 * `tuff-kit make-version`, wherever that command says (it reads the result back and makes the
 * Version itself).
 */

import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { writeLitematic } from '../../renderer/src/core/schematic/index.ts';
import { formatSize, LAYOUT } from '../../renderer/src/core/workspace/index.ts';
import { BuildError } from './blocks.ts';
import type { Build, BuildReport } from './build.ts';

/** Set by `tuff-kit make-version` for the build script it runs: JSON of `VersionTarget`. */
export const MAKE_VERSION_ENV = 'TUFFKIT_MAKE_VERSION';

export interface VersionTarget {
  /** Where to write the Schematic. */
  readonly schematic: string;
  /** Where to write the report (JSON of `SavedReport`). */
  readonly report: string;
  /** The name stored in the file, "Cottage v001". */
  readonly name: string;
  /** Created time in ms; the same for both runs. */
  readonly time: number;
}

export interface SavedReport extends BuildReport {
  /** How many times the script has called save() so far in this run. */
  readonly saves: number;
}

export interface SaveResult {
  /** The file written. */
  readonly file: string;
  readonly report: BuildReport;
  readonly bytes: Uint8Array;
}

/** The checkout's `buildkit/bin/tuff-kit.ts`, for the render line in the summary. */
const CLI = resolve(import.meta.dirname, '..', 'bin', 'tuff-kit.ts');

let saves = 0;

export function versionTarget(env: NodeJS.ProcessEnv = process.env): VersionTarget | undefined {
  const raw = env[MAKE_VERSION_ENV];
  if (raw === undefined || raw === '') return undefined;
  const t = JSON.parse(raw) as VersionTarget;
  if (typeof t.schematic !== 'string' || typeof t.report !== 'string' || typeof t.name !== 'string' || typeof t.time !== 'number') {
    throw new Error(`${MAKE_VERSION_ENV} is set but is not what tuff-kit make-version writes`);
  }
  return t;
}

export async function saveBuild(build: Build, options: { readonly quiet?: boolean } = {}): Promise<SaveResult> {
  const target = versionTarget();
  const { input, report } = build.schematic(target === undefined ? {} : { name: target.name, time: target.time });
  const bytes = writeLitematic(input);
  saves++;
  let file: string;
  if (target !== undefined) {
    file = target.schematic;
    await writeAtomic(file, bytes);
    const saved: SavedReport = { ...report, saves };
    await writeAtomic(target.report, `${JSON.stringify(saved, null, 2)}\n`);
  } else {
    if (build.dir === undefined) throw new BuildError('This Build has no folder to save into; open it with openBuild(import.meta.dirname)');
    file = join(build.dir, LAYOUT.scratch, `${build.name}.litematic`);
    await writeAtomic(file, bytes);
  }
  if (options.quiet !== true) process.stdout.write(formatSummary(file, report, { renderHint: target === undefined }));
  if (!report.ok) process.exitCode = 1;
  return { file, report, bytes };
}

/** The measured size and any user limits, shared by the summary and Version notes. */
export function reportSize(report: BuildReport, axes: string): string {
  const limit = report.limit === undefined ? 'no size limits in the Brief' : `the Brief allows ${formatSize(report.limit, ' x ')}`;
  return `${formatSize(report.size, ' x ')} (${axes}); ${limit}`;
}

/** The summary printed after each save, for the agent to read. */
export function formatSummary(file: string, report: BuildReport, options: { renderHint?: boolean; cwd?: string } = {}): string {
  const cwd = options.cwd ?? process.cwd();
  const shown = relative(cwd, file).startsWith('..') ? file : relative(cwd, file) || file;
  const lines: string[] = [];
  lines.push(`Saved ${shown}`);
  lines.push(`  size     ${reportSize(report, 'W x H x D, x y z')}`);
  lines.push(`  corner   your (${report.min.join(', ')}) is (0, 0, 0) in the Schematic`);
  lines.push(`  blocks   ${report.blockCount}: ${report.byFamily.map(([f, n]) => `${f} ${n}${report.palette && !report.palette.families.includes(f) ? ' (not in Palette)' : ''}`).join(', ')}`);
  lines.push('Checks:');
  for (const c of report.checks) lines.push(`  ${c.ok ? 'ok  ' : 'FAIL'}  ${c.name.padEnd(8)}  ${c.message}`);
  if (report.warnings.length > 0) {
    lines.push('Warnings:');
    for (const w of report.warnings) lines.push(`  - ${w}`);
  }
  const failed = report.checks.filter((c) => !c.ok).map((c) => c.name);
  lines.push(failed.length === 0 ? 'All hard checks passed.' : `${failed.length} hard check${failed.length === 1 ? '' : 's'} failed: ${failed.join(', ')}. A Version can't be made until they pass.`);
  if (options.renderHint === true) lines.push(`Render: node ${CLI} render ${file} --out ${dirname(file)}`);
  return `${lines.join('\n')}\n`;
}

let tempCounter = 0;

async function writeAtomic(file: string, data: Uint8Array | string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${tempCounter++}.tmp`;
  try {
    await writeFile(temp, data);
    await rename(temp, file);
  } catch (e) {
    await rm(temp, { force: true });
    throw e;
  }
}
