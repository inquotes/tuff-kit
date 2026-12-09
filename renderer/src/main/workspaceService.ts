/**
 * The Workspace as main serves it to the window: which folder it is (remembered in a small JSON
 * file in the app's user-data folder), reading it, writing Palettes, Briefs and Feedback, the
 * prompt line, and the watcher that reports changes. No Electron here, so tests drive it
 * directly; src/main/workspaceIpc.ts connects it to the window.
 *
 * Everything from the window is checked here: it names Builds, Palettes and Versions, never a
 * path to write (the only paths it gives are pictures to copy in, and the Workspace folder).
 */

import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  checkPalette, LAYOUT, nameProblem, parseVersionFileName, promptLine, versionFileName, WorkspaceFileError, type Brief, type PromptKind,
} from '../core/workspace/index.ts';
import {
  buildDir, initWorkspace, readBuild, readFeedback as readFeedbackFile, readPalette as readPaletteFile, readWorkspace, writeFeedback as writeFeedbackFile,
  writePalette, type BuildFolder,
} from '../node/workspace/index.ts';
import { BuildChangeError, createBuild, readNotes as readNotesFile, readReference as readReferenceFile, updateBrief, type BriefDraft } from '../node/workspace/builds.ts';
import { SchematicChecks, stampOf } from '../node/workspace/schematicFile.ts';
import { createWorkspaceFolders, linkCommand, probeFolder } from '../node/workspace/status.ts';
import type {
  BriefInput, BuildSaveResult, OpenVersionResult, PaletteInput, PaletteRead, PaletteSaveResult, PictureRead, PromptResult, TextRead, VersionRef,
  WorkspaceBuild, WorkspaceChange, WorkspaceProblem, WorkspaceRead, WorkspaceSetUpResult, WorkspaceStatus, WorkspaceVersion, WorkspaceWriteResult,
} from '../preload/api.ts';
import { WorkspaceWatcher, type WatcherOptions } from './workspaceWatcher.ts';

export interface WorkspaceServiceOptions {
  /** Where the chosen folder is remembered (`<userData>/workspace.json`). */
  readonly settingFile: string;
  /** The tuff-kit checkout when the app runs from one; undefined in a packaged app. */
  readonly checkout: string | undefined;
  /** Written into saved Palettes. */
  readonly targetVersion: string;
  readonly onChange: (change: WorkspaceChange) => void;
  readonly watch?: Pick<WatcherOptions, 'settleMs' | 'maxWaitMs' | 'pollMs' | 'watch'>;
}

/** A Schematic that has stayed incomplete this long is reported as a problem (a Run that died, a damaged file). */
const STUCK_MS = 60_000;
const MAX_FEEDBACK_CHARS = 1_000_000;

export class WorkspaceService {
  private dir: string | undefined;
  private watcher: WorkspaceWatcher | undefined;
  private readonly checks = new SchematicChecks();

  constructor(private readonly options: WorkspaceServiceOptions) {}

  /** Reads the remembered folder and starts watching it. */
  async start(): Promise<void> {
    this.dir = await loadSetting(this.options.settingFile);
    await this.restartWatcher();
  }

  close(): void {
    this.watcher?.close();
    this.watcher = undefined;
  }

  get current(): string | undefined {
    return this.dir;
  }

  async status(): Promise<WorkspaceStatus> {
    return statusOf(this.dir, this.options.checkout !== undefined);
  }

  /** Makes `dir` the Workspace (whatever is there) and remembers it. */
  async setDir(dir: string): Promise<WorkspaceStatus> {
    if (typeof dir !== 'string' || dir.trim() === '' || !path.isAbsolute(dir)) {
      throw new Error(`The Workspace must be given by its absolute path, not ${JSON.stringify(dir)}`);
    }
    this.dir = path.resolve(dir);
    await saveSetting(this.options.settingFile, this.dir);
    await this.restartWatcher();
    return this.status();
  }

  /**
   * Sets up the current folder as a Workspace, making it if it doesn't exist. From a checkout this
   * is `initWorkspace` (folders, package.json, buildkit link); packaged, the folders only.
   */
  async setUp(): Promise<WorkspaceSetUpResult> {
    const dir = this.dir;
    if (dir === undefined) return { ok: false, message: 'Choose a Workspace folder first' };
    try {
      if (this.options.checkout !== undefined) await initWorkspace(dir, { checkout: this.options.checkout });
      else await createWorkspaceFolders(dir);
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
    await this.watcher?.rescan();
    return { ok: true, status: await this.status() };
  }

  async read(): Promise<WorkspaceRead> {
    const status = await this.status();
    if (status.state !== 'ready') return { ok: false, status };
    let ws;
    try {
      ws = await readWorkspace(status.dir);
    } catch (e) {
      return { ok: false, status: { state: 'missing', dir: status.dir, message: (e as Error).message } };
    }
    const problems: WorkspaceProblem[] = ws.problems.map((p) => withBuild(status.dir, p));
    const builds: WorkspaceBuild[] = [];
    for (const b of ws.builds) builds.push(await this.buildOf(b, problems));
    return { ok: true, workspace: { dir: ws.dir, palettes: ws.palettes, builds, problems } };
  }

  async readPalette(name: unknown): Promise<PaletteRead> {
    const dir = await this.readyDir();
    if (typeof dir !== 'string') return { ok: false, message: dir.message };
    const bad = checkName(name, 'Palette');
    if (bad) return { ok: false, message: bad };
    try {
      return { ok: true, palette: await readPaletteFile(dir, name as string) };
    } catch (e) {
      return { ok: false, message: e instanceof WorkspaceFileError ? e.problem : (e as Error).message };
    }
  }

  async savePalette(input: PaletteInput, replace: boolean): Promise<PaletteSaveResult> {
    const dir = await this.readyDir();
    if (typeof dir !== 'string') return { ok: false, reason: 'no-workspace', message: dir.message };
    let palette;
    try {
      const i = (input ?? {}) as Partial<PaletteInput>;
      palette = checkPalette({ name: i.name, version: this.options.targetVersion, families: i.families, strict: i.strict ?? false }, 'Palette');
    } catch (e) {
      return { ok: false, reason: 'invalid', message: e instanceof WorkspaceFileError ? e.problem : (e as Error).message };
    }
    const file = path.join(dir, LAYOUT.palettes, `${palette.name}.yaml`);
    if (!replace && (await stampOf(file)) !== undefined) {
      return { ok: false, reason: 'exists', message: `There is already a Palette named ${palette.name}` };
    }
    try {
      await writePalette(dir, palette);
    } catch (e) {
      return { ok: false, reason: 'io', message: `Could not write ${file}: ${(e as Error).message}` };
    }
    await this.watcher?.noteOwnWrite(file);
    return { ok: true, palette, file };
  }

  createBuild(input: BriefInput): Promise<BuildSaveResult> {
    return this.saveBrief(input, createBuild);
  }

  updateBrief(input: BriefInput): Promise<BuildSaveResult> {
    return this.saveBrief(input, updateBrief);
  }

  async readReference(build: unknown, reference: unknown): Promise<PictureRead> {
    const dir = await this.buildFolder(build);
    if (typeof dir !== 'string') return { ok: false, message: dir.message };
    if (typeof reference !== 'string') return { ok: false, message: 'Not a reference' };
    try {
      return { ok: true, ...(await readReferenceFile(dir, reference)) };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }

  async readNotes(build: unknown, n: unknown): Promise<TextRead> {
    return this.readText(build, n, readNotesFile);
  }

  async readFeedback(build: unknown, n: unknown): Promise<TextRead> {
    return this.readText(build, n, readFeedbackFile);
  }

  async writeFeedback(build: unknown, n: unknown, text: unknown): Promise<WorkspaceWriteResult> {
    const dir = await this.buildFolder(build);
    if (typeof dir !== 'string') return { ok: false, message: dir.message };
    if (!isVersionNumber(n)) return { ok: false, message: `Not a Version number: ${String(n)}` };
    if (typeof text !== 'string' || text.length > MAX_FEEDBACK_CHARS) return { ok: false, message: 'Feedback must be text (at most a million characters)' };
    try {
      const file = await writeFeedbackFile(dir, n, text);
      await this.watcher?.noteOwnWrite(file);
      return { ok: true, file };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }

  /** The Schematic of a complete Version, to open in the Viewer. */
  async versionFile(build: unknown, n: unknown): Promise<{ ok: true; file: string } | Extract<OpenVersionResult, { ok: false }>> {
    const dir = await this.buildFolder(build);
    if (typeof dir !== 'string') return { ok: false, message: dir.message };
    if (!isVersionNumber(n)) return { ok: false, message: `Not a Version number: ${String(n)}` };
    const file = path.join(dir, versionFileName(build as string, n, 'schematic'));
    const state = await this.checks.state(file);
    if (state === 'missing') return { ok: false, message: `There is no Version ${path.basename(file, '.litematic')}` };
    if (state === 'incomplete') return { ok: false, message: `${path.basename(file)} is still being written (or is damaged)` };
    return { ok: true, file };
  }

  /** The prompt line. A Build with no complete Version always gets start; with one, start means revise. */
  async prompt(build: unknown, kind: unknown): Promise<PromptResult> {
    const dir = await this.buildFolder(build);
    if (typeof dir !== 'string') return { ok: false, message: dir.message };
    if (kind !== undefined && kind !== 'start' && kind !== 'revise' && kind !== 'fresh') return { ok: false, message: `Not a kind of prompt: ${String(kind)}` };
    let hasVersion = false;
    try {
      for (const v of (await readBuild(dir)).versions) {
        if ((await this.checks.state(v.schematic)) === 'complete') {
          hasVersion = true;
          break;
        }
      }
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
    const used: PromptKind = !hasVersion ? 'start' : kind === 'fresh' ? 'fresh' : 'revise';
    try {
      return { ok: true, line: promptLine(dir, used), kind: used };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }

  /** Which Version `file` is, when it is the Schematic of one in this Workspace. */
  versionOfPath(file: string): VersionRef | undefined {
    if (this.dir === undefined) return undefined;
    const rel = path.relative(path.join(this.dir, LAYOUT.builds), path.resolve(file));
    const parts = rel.split(path.sep);
    if (parts.length !== 2 || parts[0] === '..' || nameProblem(parts[0]!) !== undefined) return undefined;
    const parsed = parseVersionFileName(parts[1]!);
    if (parsed?.kind !== 'schematic' || parsed.build !== parts[0]) return undefined;
    return { build: parsed.build, number: parsed.number };
  }

  // -------------------------------------------------------------------------

  private async restartWatcher(): Promise<void> {
    this.watcher?.close();
    this.watcher = undefined;
    if (this.dir === undefined) {
      this.options.onChange({ dir: '', events: [{ type: 'status', status: { state: 'unset' } }] });
      return;
    }
    const watcher = new WorkspaceWatcher({
      ...this.options.watch,
      dir: this.dir,
      checks: this.checks,
      status: () => this.status(),
      onChange: (change) => {
        if (this.watcher === watcher) this.options.onChange(change);
      },
    });
    this.watcher = watcher;
    await watcher.start();
  }

  private async readyDir(): Promise<string | { message: string }> {
    const status = await this.status();
    if (status.state === 'ready') return status.dir;
    if (status.state === 'unset') return { message: 'No Workspace is chosen' };
    if (status.state === 'missing') return { message: `The Workspace ${status.dir} is missing: ${status.message}` };
    return { message: `${status.dir} is not set up as a Workspace yet` };
  }

  /** The folder of an existing Build, by name. */
  private async buildFolder(build: unknown): Promise<string | { message: string }> {
    const dir = await this.readyDir();
    if (typeof dir !== 'string') return dir;
    const bad = checkName(build, 'Build');
    if (bad) return { message: bad };
    const folder = buildDir(dir, build as string);
    if (!(await stat(folder).catch(() => undefined))?.isDirectory()) return { message: `There is no Build named ${build as string}` };
    return folder;
  }

  private async readText(build: unknown, n: unknown, read: (dir: string, n: number) => Promise<string | undefined>): Promise<TextRead> {
    const dir = await this.buildFolder(build);
    if (typeof dir !== 'string') return { ok: false, message: dir.message };
    if (!isVersionNumber(n)) return { ok: false, message: `Not a Version number: ${String(n)}` };
    try {
      return { ok: true, text: await read(dir, n) };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }

  private async saveBrief(input: BriefInput, save: (ws: string, draft: BriefDraft) => Promise<{ dir: string; brief: Brief }>): Promise<BuildSaveResult> {
    const ws = await this.readyDir();
    if (typeof ws !== 'string') return { ok: false, reason: 'no-workspace', message: ws.message };
    const draft = draftOf(input);
    if (typeof draft === 'string') return { ok: false, reason: 'invalid', message: draft };
    if (nameProblem(draft.palette) === undefined && (await stampOf(path.join(ws, LAYOUT.palettes, `${draft.palette}.yaml`))) === undefined) {
      return { ok: false, reason: 'invalid', message: `There is no saved Palette named ${draft.palette}` };
    }
    try {
      const { dir, brief } = await save(ws, draft);
      await this.watcher?.noteOwnWrite(path.join(dir, LAYOUT.brief));
      return { ok: true, build: brief.name, dir, brief: { ...brief, references: [...brief.references] } };
    } catch (e) {
      if (e instanceof BuildChangeError) return { ok: false, reason: e.reason, message: e.message };
      return { ok: false, reason: 'io', message: (e as Error).message };
    }
  }

  private async buildOf(b: BuildFolder, problems: WorkspaceProblem[]): Promise<WorkspaceBuild> {
    const versions: WorkspaceVersion[] = [];
    const writing: number[] = [];
    for (const v of b.versions) {
      const stamp = await stampOf(v.schematic);
      const state = stamp === undefined ? 'missing' : await this.checks.state(v.schematic, stamp);
      if (state === 'complete') {
        versions.push({ number: v.number, id: v.id, schematic: v.schematic, modified: stamp!.mtimeMs, hasNotes: v.notes !== undefined, hasFeedback: v.feedback !== undefined });
      } else if (state === 'incomplete') {
        writing.push(v.number);
        if (stamp !== undefined && Date.now() - stamp.mtimeMs > STUCK_MS) {
          problems.push({ file: v.schematic, build: b.name, message: 'not a complete Schematic: its Run may have stopped while writing it, or the file is damaged' });
        }
      }
    }
    return {
      name: b.name,
      dir: b.dir,
      created: await createdTime(b.dir),
      brief: b.brief === undefined ? undefined : { ...b.brief, references: [...b.brief.references] },
      briefProblem: b.briefProblem,
      hasBuildScript: b.hasBuildScript,
      versions,
      writing,
      nextVersion: b.nextVersion,
      defaultPromptKind: versions.length > 0 ? 'revise' : 'start',
    };
  }
}

/** The status of a folder as the window sees it. */
export async function statusOf(dir: string | undefined, canLinkBuildkit: boolean): Promise<WorkspaceStatus> {
  if (dir === undefined) return { state: 'unset' };
  const folder = await probeFolder(dir);
  if (folder.state === 'missing') return folder;
  if (folder.state === 'not-a-workspace') return { ...folder, canLinkBuildkit };
  const link = folder.buildkit;
  const buildkit = link.state === 'linked' ? link : { ...link, fix: linkCommand(folder.dir) };
  return { state: 'ready', dir: folder.dir, buildkit, canLinkBuildkit };
}

/** Checks the form's fields enough to hand them on; the Brief rules themselves are checked when it's written. */
export function draftOf(input: unknown): BriefDraft | string {
  if (typeof input !== 'object' || input === null) return 'The window sent something that is not a Brief';
  const i = input as Record<string, unknown>;
  const size = i['size'] as Record<string, unknown> | undefined;
  const strings = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');
  if (typeof i['name'] !== 'string') return 'The Brief has no name';
  if (typeof i['palette'] !== 'string') return 'The Brief names no Palette';
  if (typeof size !== 'object' || size === null) return 'The Brief has no size';
  if (typeof i['style'] !== 'string' || typeof i['body'] !== 'string') return 'The Brief\'s style and idea must be text';
  if (!strings(i['references'])) return 'references must be a list of paths';
  if (i['addPictures'] !== undefined && !strings(i['addPictures'])) return 'addPictures must be a list of paths';
  return {
    name: i['name'],
    palette: i['palette'],
    size: { width: size['width'] as number, height: size['height'] as number, depth: size['depth'] as number },
    style: i['style'],
    body: i['body'],
    references: [...(i['references'] as string[])],
    addPictures: [...((i['addPictures'] as string[] | undefined) ?? [])],
  };
}

function checkName(name: unknown, what: string): string | undefined {
  if (typeof name !== 'string') return `Not a ${what} name`;
  const bad = nameProblem(name);
  return bad === undefined ? undefined : `Not a valid ${what} name: ${bad}`;
}

function isVersionNumber(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 1;
}

function withBuild(workspaceDir: string, p: { file: string; message: string }): WorkspaceProblem {
  const rel = path.relative(path.join(workspaceDir, LAYOUT.builds), p.file).split(path.sep);
  const build = rel.length >= 1 && rel[0] !== '..' && rel[0] !== '' && nameProblem(rel[0]!) === undefined ? rel[0] : undefined;
  return build === undefined ? { file: p.file, message: p.message } : { file: p.file, message: p.message, build };
}

async function createdTime(dir: string): Promise<number> {
  const info = await stat(dir).catch(() => undefined);
  if (info === undefined) return 0;
  if (info.birthtimeMs > 0) return info.birthtimeMs;
  const brief = await stat(path.join(dir, LAYOUT.brief)).catch(() => undefined);
  return brief?.mtimeMs ?? info.mtimeMs;
}

// ---------------------------------------------------------------------------
// The remembered folder
// ---------------------------------------------------------------------------

export async function loadSetting(file: string): Promise<string | undefined> {
  try {
    const value = (JSON.parse(await readFile(file, 'utf8')) as { workspace?: unknown }).workspace;
    return typeof value === 'string' && path.isAbsolute(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export async function saveSetting(file: string, dir: string | undefined): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(dir === undefined ? {} : { workspace: dir }, null, 2)}\n`);
    await rename(temp, file);
  } catch (e) {
    await rm(temp, { force: true });
    throw e;
  }
}
