/**
 * The Workspace on disk: reading its Palettes and Builds, writing Palettes, Briefs
 * and Feedback, and creating a new Workspace. Formats are in src/core/workspace.
 *
 * Writes go through a temporary file and a rename, because the app watches these
 * folders and a Run may read them at any moment.
 */
import { lstat, mkdir, readdir, readFile, readlink, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  builtInPalette, LAYOUT, nameProblem, nextVersionNumber, parseBrief, parsePalette, parseVersionFileName, serializeBrief, serializePalette,
  versionFileName, versionId, WorkspaceFileError, type Brief, type Palette,
} from '../../core/workspace/index.ts';

export interface WorkspaceProblem {
  readonly file: string;
  readonly message: string;
}

export interface VersionEntry {
  readonly number: number;
  /** `cottage_v001`. */
  readonly id: string;
  /** Absolute paths of the Version's files that exist. */
  readonly schematic: string;
  readonly notes: string | undefined;
  readonly feedback: string | undefined;
}

export interface BuildFolder {
  readonly name: string;
  /** Absolute path of the Build folder. */
  readonly dir: string;
  /** Undefined when brief.md is missing or can't be read; `briefProblem` says why. */
  readonly brief: Brief | undefined;
  readonly briefProblem: string | undefined;
  readonly hasBuildScript: boolean;
  /** Versions that have a Schematic, oldest first. */
  readonly versions: readonly VersionEntry[];
  /** One past the highest Version number any file in the folder uses (notes or Feedback left behind included). */
  readonly nextVersion: number;
}

export interface Workspace {
  readonly dir: string;
  /** Palettes that could be read, by name. */
  readonly palettes: readonly Palette[];
  /** Builds by name. */
  readonly builds: readonly BuildFolder[];
  /** Files and folders that were skipped or are incomplete, for the app to show. */
  readonly problems: readonly WorkspaceProblem[];
}

const byName = <T extends { name: string }>(a: T, b: T) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

export function paletteFile(workspaceDir: string, name: string): string {
  checkName(name, 'Palette');
  return path.join(workspaceDir, LAYOUT.palettes, `${name}.yaml`);
}

export function buildDir(workspaceDir: string, name: string): string {
  checkName(name, 'Build');
  return path.join(workspaceDir, LAYOUT.builds, name);
}

function checkName(name: string, what: string): void {
  const bad = nameProblem(name);
  if (bad) throw new Error(`Not a valid ${what} name: ${bad}`);
}

/** The Build's name is its folder's name. */
function buildNameOf(dir: string): string {
  return path.basename(path.resolve(dir));
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function readWorkspace(workspaceDir: string): Promise<Workspace> {
  const dir = path.resolve(workspaceDir);
  const problems: WorkspaceProblem[] = [];
  const palettes: Palette[] = [];
  for (const entry of await listDir(path.join(dir, LAYOUT.palettes))) {
    if (!entry.isFile() || !entry.name.endsWith('.yaml')) continue;
    const file = path.join(dir, LAYOUT.palettes, entry.name);
    try {
      palettes.push(await readPaletteFile(file));
    } catch (e) {
      problems.push(problemOf(e, file));
    }
  }
  const builds: BuildFolder[] = [];
  for (const entry of await listDir(path.join(dir, LAYOUT.builds))) {
    if (!entry.isDirectory()) continue;
    const folder = path.join(dir, LAYOUT.builds, entry.name);
    const bad = nameProblem(entry.name);
    if (bad) {
      problems.push({ file: folder, message: `skipped: not a Build name (${bad})` });
      continue;
    }
    const build = await readBuild(folder);
    if (build.briefProblem) problems.push({ file: path.join(folder, LAYOUT.brief), message: build.briefProblem });
    builds.push(build);
  }
  return { dir, palettes: palettes.sort(byName), builds: builds.sort(byName), problems };
}

export async function readBuild(dir: string): Promise<BuildFolder> {
  const abs = path.resolve(dir);
  const name = buildNameOf(abs);
  checkName(name, 'Build');

  let brief: Brief | undefined;
  let briefProblem: string | undefined;
  try {
    brief = await readBrief(abs);
  } catch (e) {
    briefProblem = problemOf(e, path.join(abs, LAYOUT.brief)).message;
  }

  const files = new Map<number, { schematic?: string; notes?: string; feedback?: string }>();
  let hasBuildScript = false;
  for (const entry of await listDir(abs)) {
    if (!entry.isFile()) continue;
    if (entry.name === LAYOUT.buildScript) hasBuildScript = true;
    const parsed = parseVersionFileName(entry.name);
    if (!parsed || parsed.build !== name) continue;
    const slot = files.get(parsed.number) ?? {};
    slot[parsed.kind] = path.join(abs, entry.name);
    files.set(parsed.number, slot);
  }
  const versions: VersionEntry[] = [...files.entries()]
    .filter(([, f]) => f.schematic !== undefined)
    .sort(([a], [b]) => a - b)
    .map(([number, f]) => ({ number, id: versionId(name, number), schematic: f.schematic!, notes: f.notes, feedback: f.feedback }));
  return { name, dir: abs, brief, briefProblem, hasBuildScript, versions, nextVersion: nextVersionNumber(files.keys()) };
}

/** The number the next Version of the Build in `dir` gets. */
export async function nextVersion(dir: string): Promise<number> {
  return (await readBuild(dir)).nextVersion;
}

// ---------------------------------------------------------------------------
// Palettes
// ---------------------------------------------------------------------------

async function readPaletteFile(file: string): Promise<Palette> {
  const palette = parsePalette(await readText(file), file);
  const expected = path.basename(file, '.yaml');
  if (palette.name !== expected) throw new WorkspaceFileError(file, `"name" is ${palette.name}, but the file is named ${expected}.yaml; they must match`);
  return palette;
}

export async function readPalette(workspaceDir: string, name: string): Promise<Palette> {
  return builtInPalette(name) ?? readPaletteFile(paletteFile(workspaceDir, name));
}

/** Saves `palettes/<name>.yaml`, replacing any Palette of that name. Returns the file's path. */
export async function writePalette(workspaceDir: string, palette: Palette): Promise<string> {
  const file = paletteFile(workspaceDir, palette.name);
  await writeAtomic(file, serializePalette(palette));
  return file;
}

// ---------------------------------------------------------------------------
// Briefs
// ---------------------------------------------------------------------------

/** Reads `brief.md` from a Build folder. Its `name` must be the folder's name. */
export async function readBrief(dir: string): Promise<Brief> {
  const file = path.join(dir, LAYOUT.brief);
  const brief = parseBrief(await readText(file), file);
  const folder = buildNameOf(dir);
  if (brief.name !== folder) throw new WorkspaceFileError(file, `"name" is ${brief.name}, but the Build folder is ${folder}; they must match`);
  return brief;
}

/**
 * Saves a Brief as `builds/<brief.name>/brief.md`, creating the Build folder and its
 * `refs/` folder when they don't exist yet. Returns the Build folder's path.
 */
export async function writeBrief(workspaceDir: string, brief: Brief): Promise<string> {
  const dir = buildDir(workspaceDir, brief.name);
  await mkdir(path.join(dir, LAYOUT.refs), { recursive: true });
  await writeAtomic(path.join(dir, LAYOUT.brief), serializeBrief(brief));
  return dir;
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

/** The Feedback on Version `n` of the Build in `dir`, or undefined when there is none yet. */
export async function readFeedback(dir: string, n: number): Promise<string | undefined> {
  const file = path.join(dir, versionFileName(buildNameOf(dir), n, 'feedback'));
  try {
    return await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

/** Saves the Feedback on Version `n`, which must exist. Returns the file's path. */
export async function writeFeedback(dir: string, n: number, text: string): Promise<string> {
  const name = buildNameOf(dir);
  const schematic = path.join(dir, versionFileName(name, n, 'schematic'));
  if (!(await isFile(schematic))) throw new Error(`There is no Version ${versionId(name, n)} to give Feedback on (${schematic} is missing)`);
  const file = path.join(dir, versionFileName(name, n, 'feedback'));
  await writeAtomic(file, text);
  return file;
}

// ---------------------------------------------------------------------------
// Creating a Workspace
// ---------------------------------------------------------------------------

export interface InitOptions {
  /** The local tuff-kit checkout; `buildkit` is its `buildkit/` folder. */
  readonly checkout: string;
}

/**
 * Creates a Workspace in `dir` (or brings an existing one up to date): `palettes/`,
 * `builds/`, a `package.json` that declares `buildkit` as `link:<checkout>/buildkit`
 * and is an ES module package, and the `node_modules/buildkit` symlink itself, so
 * `node build.ts` in any Build folder can `import … from 'buildkit'` without an
 * install step. Running `pnpm install` later makes the same link. An existing
 * package.json keeps its other fields.
 */
export async function initWorkspace(dir: string, options: InitOptions): Promise<void> {
  const root = path.resolve(dir);
  const buildkit = path.resolve(options.checkout, 'buildkit');
  const manifest = await readJsonIfAny(path.join(buildkit, 'package.json'));
  if (manifest?.['name'] !== 'buildkit') throw new Error(`${options.checkout} is not a tuff-kit checkout: ${buildkit}/package.json is missing or is not the buildkit package`);

  await mkdir(path.join(root, LAYOUT.palettes), { recursive: true });
  await mkdir(path.join(root, LAYOUT.builds), { recursive: true });

  const pkgFile = path.join(root, LAYOUT.packageJson);
  const pkg = (await readJsonIfAny(pkgFile)) ?? { name: 'tuff-kit-workspace', private: true };
  const dependencies = typeof pkg['dependencies'] === 'object' && pkg['dependencies'] !== null ? (pkg['dependencies'] as Record<string, unknown>) : {};
  const next = { ...pkg, type: 'module', dependencies: { ...dependencies, buildkit: `link:${buildkit}` } };
  await writeAtomic(pkgFile, `${JSON.stringify(next, null, 2)}\n`);

  await linkBuildkit(root, buildkit);
}

/** Points `<workspace>/node_modules/buildkit` at the buildkit folder, replacing an older link. */
async function linkBuildkit(root: string, buildkit: string): Promise<void> {
  const link = path.join(root, 'node_modules', 'buildkit');
  await mkdir(path.dirname(link), { recursive: true });
  const existing = await lstat(link).catch(() => undefined);
  if (existing?.isSymbolicLink()) {
    const target = path.resolve(path.dirname(link), await readlink(link));
    if (target === buildkit) return;
    await rm(link);
  } else if (existing) {
    throw new Error(`${link} exists and is not a link; remove it so the Workspace can link buildkit`);
  }
  // A junction on Windows needs no special rights; the type is ignored elsewhere.
  await symlink(buildkit, link, 'junction');
}

// ---------------------------------------------------------------------------

async function listDir(dir: string) {
  try {
    return (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
}

async function readText(file: string): Promise<string> {
  try {
    return await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new WorkspaceFileError(file, 'the file does not exist');
    throw e;
  }
}

async function readJsonIfAny(file: string): Promise<Record<string, unknown> | undefined> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
  try {
    const json: unknown = JSON.parse(text);
    if (typeof json === 'object' && json !== null && !Array.isArray(json)) return json as Record<string, unknown>;
  } catch {
    // reported below
  }
  throw new Error(`${file} is not a JSON object`);
}

async function isFile(file: string): Promise<boolean> {
  return (await stat(file).catch(() => undefined))?.isFile() ?? false;
}

function problemOf(e: unknown, file: string): WorkspaceProblem {
  if (e instanceof WorkspaceFileError) return { file: e.file, message: e.problem };
  return { file, message: (e as Error).message };
}

let tempCounter = 0;

async function writeAtomic(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${tempCounter++}.tmp`);
  try {
    await writeFile(temp, text, 'utf8');
    await rename(temp, file);
  } catch (e) {
    await rm(temp, { force: true });
    throw e;
  }
}
