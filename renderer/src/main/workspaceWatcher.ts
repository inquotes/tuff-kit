/**
 * Watches the Workspace and reports what changed, a few events at a time.
 *
 * How: plain (non-recursive) `fs.watch` on the few folders that matter, the Workspace root,
 * `palettes/`, `builds/` and each `builds/<name>/`, used only as a hint that something changed.
 * Every hint, and a slow poll besides, leads to a rescan of those folders (names, sizes and
 * modification times), and the events come from comparing that scan with the last one. So a
 * missed, doubled or garbled watch event can't produce a wrong event, only a later one, and the
 * same code covers a folder that is deleted, replaced or comes back. Not watched: `refs/`,
 * `scratch/` (a Run's churn) and `node_modules/`.
 *
 * A Version only counts once its Schematic is complete: the file must look the same in two
 * scans in a row and hold a whole gzip member (see src/node/workspace/schematicFile.ts). Until
 * then it is reported once as `version-writing`.
 */

import { watch, type FSWatcher } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { LAYOUT, nameProblem, parseVersionFileName, versionId } from '../core/workspace/index.ts';
import { sameStamp, SchematicChecks, type FileStamp } from '../node/workspace/schematicFile.ts';
import type { FileChange, WorkspaceChange, WorkspaceEvent, WorkspaceStatus, WorkspaceVersion } from '../preload/api.ts';

/** Identifies a folder: a folder deleted and made again is a different one. */
export interface DirId {
  readonly dev: number;
  readonly ino: number;
}

export interface BuildScan {
  readonly id: DirId;
  /** The files the app cares about (brief.md, build.ts, this Build's Version files) by name. */
  readonly files: ReadonlyMap<string, FileStamp>;
}

export interface WorkspaceScan {
  readonly root: DirId;
  /** Folders to watch, by absolute path. */
  readonly dirs: ReadonlyMap<string, DirId>;
  /** `palettes/<name>.yaml` by name. */
  readonly palettes: ReadonlyMap<string, FileStamp>;
  readonly builds: ReadonlyMap<string, BuildScan>;
}

export type ScanChange =
  | { readonly kind: 'palette'; readonly name: string; readonly change: FileChange; readonly stamp: FileStamp | undefined }
  | { readonly kind: 'build'; readonly build: string; readonly change: 'added' | 'removed' }
  | { readonly kind: 'file'; readonly build: string; readonly file: string; readonly change: FileChange; readonly stamp: FileStamp | undefined };

/** What a file in a Build folder is to the app. */
export type BuildFileRole =
  | { readonly role: 'brief' }
  | { readonly role: 'build-script' }
  | { readonly role: 'schematic' | 'notes' | 'feedback'; readonly number: number };

export function buildFileRole(build: string, file: string): BuildFileRole | undefined {
  if (file === LAYOUT.brief) return { role: 'brief' };
  if (file === LAYOUT.buildScript) return { role: 'build-script' };
  const parsed = parseVersionFileName(file);
  if (parsed === undefined || parsed.build !== build) return undefined;
  return { role: parsed.kind, number: parsed.number };
}

/** Reads the folders the watcher cares about. Undefined when the root is gone or isn't a folder. */
export async function scanWorkspace(dir: string): Promise<WorkspaceScan | undefined> {
  const root = await dirId(dir);
  if (root === undefined) return undefined;
  const dirs = new Map<string, DirId>([[dir, root]]);

  const palettes = new Map<string, FileStamp>();
  const palettesDir = path.join(dir, LAYOUT.palettes);
  const palettesId = await dirId(palettesDir);
  if (palettesId !== undefined) {
    dirs.set(palettesDir, palettesId);
    for (const name of await names(palettesDir)) {
      if (!name.endsWith('.yaml') || name.startsWith('.')) continue;
      const stamp = await fileStamp(path.join(palettesDir, name));
      if (stamp !== undefined) palettes.set(name.slice(0, -'.yaml'.length), stamp);
    }
  }

  const builds = new Map<string, BuildScan>();
  const buildsDir = path.join(dir, LAYOUT.builds);
  const buildsId = await dirId(buildsDir);
  if (buildsId !== undefined) {
    dirs.set(buildsDir, buildsId);
    for (const name of await names(buildsDir)) {
      if (nameProblem(name) !== undefined) continue;
      const folder = path.join(buildsDir, name);
      const id = await dirId(folder);
      if (id === undefined) continue;
      dirs.set(folder, id);
      const files = new Map<string, FileStamp>();
      for (const file of await names(folder)) {
        if (buildFileRole(name, file) === undefined) continue;
        const stamp = await fileStamp(path.join(folder, file));
        if (stamp !== undefined) files.set(file, stamp);
      }
      builds.set(name, { id, files });
    }
  }
  return { root, dirs, palettes, builds };
}

/** What changed between two scans of the same root. A Build folder replaced by another counts as removed and added. */
export function diffScans(prev: WorkspaceScan, next: WorkspaceScan): ScanChange[] {
  const out: ScanChange[] = [];
  for (const [name, change, stamp] of diffMaps(prev.palettes, next.palettes)) out.push({ kind: 'palette', name, change, stamp });
  for (const [build, was] of prev.builds) {
    const now = next.builds.get(build);
    if (now === undefined || !sameDir(was.id, now.id)) out.push({ kind: 'build', build, change: 'removed' });
  }
  for (const [build, now] of next.builds) {
    const was = prev.builds.get(build);
    if (was === undefined || !sameDir(was.id, now.id)) {
      out.push({ kind: 'build', build, change: 'added' });
      continue;
    }
    for (const [file, change, stamp] of diffMaps(was.files, now.files)) out.push({ kind: 'file', build, file, change, stamp });
  }
  return out;
}

function diffMaps(prev: ReadonlyMap<string, FileStamp>, next: ReadonlyMap<string, FileStamp>): [string, FileChange, FileStamp | undefined][] {
  const out: [string, FileChange, FileStamp | undefined][] = [];
  for (const key of prev.keys()) if (!next.has(key)) out.push([key, 'removed', undefined]);
  for (const [key, stamp] of next) {
    const was = prev.get(key);
    if (was === undefined) out.push([key, 'added', stamp]);
    else if (!sameStamp(was, stamp)) out.push([key, 'changed', stamp]);
  }
  return out;
}

export interface WatcherOptions {
  readonly dir: string;
  readonly status: () => Promise<WorkspaceStatus>;
  readonly onChange: (change: WorkspaceChange) => void;
  readonly checks: SchematicChecks;
  /** Quiet time after a watch event before rescanning (bursts become one rescan). */
  readonly settleMs?: number;
  /** A rescan happens at the latest this long after the first event of a burst. */
  readonly maxWaitMs?: number;
  /** Rescan this often regardless, to catch what the watch events miss. */
  readonly pollMs?: number;
  /** Replaces `fs.watch` (tests). */
  readonly watch?: (dir: string, onEvent: () => void) => { close(): void; on?(event: 'error', listener: () => void): unknown };
}

interface VersionTrack {
  /** Versions announced complete (or complete when first seen), by number. */
  readonly complete: Set<number>;
  /** Schematic files awaiting completion, including replacements of an announced Version. */
  readonly writing: Set<number>;
}

export class WorkspaceWatcher {
  readonly dir: string;
  private readonly options: Required<Omit<WatcherOptions, 'watch'>> & Pick<WatcherOptions, 'watch'>;
  private scan: WorkspaceScan | undefined;
  private lastStatus: string | undefined;
  private readonly versions = new Map<string, VersionTrack>();
  private readonly watchers = new Map<string, { readonly handle: { close(): void }; readonly id: DirId }>();
  private readonly ownWrites = new Map<string, FileStamp>();
  private timer: NodeJS.Timeout | undefined;
  private burstStart = 0;
  private poll: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private again = false;
  private closed = false;

  constructor(options: WatcherOptions) {
    this.dir = path.resolve(options.dir);
    this.options = { settleMs: 250, maxWaitMs: 1000, pollMs: 2000, ...options, dir: this.dir };
  }

  /** Takes the first scan (no events for what is already there) and starts watching. */
  async start(): Promise<void> {
    await this.rescan();
    this.poll = setInterval(() => this.schedule(0), this.options.pollMs);
    this.poll.unref();
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
    clearInterval(this.poll);
    for (const w of this.watchers.values()) w.handle.close();
    this.watchers.clear();
  }

  /** Call after the app writes a file in the Workspace, so its change event says `byApp`. */
  async noteOwnWrite(file: string): Promise<void> {
    const info = await stat(file).catch(() => undefined);
    if (info?.isFile()) this.ownWrites.set(path.resolve(file), { size: info.size, mtimeMs: info.mtimeMs });
    this.schedule(this.options.settleMs);
  }

  /** Scans now (after any scan under way) and delivers what changed. */
  rescan(): Promise<void> {
    if (this.running !== undefined) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.scanOnce();
        } while (this.again && !this.closed);
      } finally {
        this.running = undefined;
      }
    })();
    return this.running;
  }

  private schedule(delayMs: number): void {
    if (this.closed) return;
    const now = Date.now();
    if (this.timer === undefined) this.burstStart = now;
    else if (now - this.burstStart >= this.options.maxWaitMs) return; // Overdue already: let it fire.
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.rescan();
    }, delayMs);
    this.timer.unref();
  }

  private async scanOnce(): Promise<void> {
    const status = await this.options.status();
    if (this.closed) return;
    const events: WorkspaceEvent[] = [];
    const statusKey = JSON.stringify(status);

    if (status.state !== 'ready') {
      this.scan = undefined;
      this.versions.clear();
      // A folder that exists but isn't a Workspace yet is watched, to notice it being set up.
      this.syncWatchers(status.state === 'not-a-workspace' ? await rootOnly(this.dir) : new Map());
      if (statusKey !== this.lastStatus) events.push({ type: 'status', status });
      this.lastStatus = statusKey;
      this.deliver(events);
      return;
    }

    const next = await scanWorkspace(this.dir);
    if (this.closed) return;
    if (next === undefined) {
      // Gone between the status check and the scan: the next scan reports it.
      this.schedule(this.options.settleMs);
      return;
    }
    const replaced = this.scan !== undefined && !sameDir(this.scan.root, next.root);
    if (this.scan === undefined || replaced) {
      // A fresh start: whatever is there now is not news, beyond "read everything again".
      this.versions.clear();
      await this.trackVersions(next, undefined, []);
      events.push({ type: 'status', status });
    } else {
      if (statusKey !== this.lastStatus) events.push({ type: 'status', status });
      events.push(...this.fileEvents(diffScans(this.scan, next)));
      await this.trackVersions(next, this.scan, events);
    }
    this.lastStatus = statusKey;
    this.scan = next;
    this.syncWatchers(next.dirs);
    if ([...this.versions.values()].some((t) => t.writing.size > 0)) this.schedule(this.options.settleMs);
    this.deliver(events);
  }

  private fileEvents(changes: readonly ScanChange[]): WorkspaceEvent[] {
    const events: WorkspaceEvent[] = [];
    for (const c of changes) {
      if (c.kind === 'palette') {
        const file = path.join(this.dir, LAYOUT.palettes, `${c.name}.yaml`);
        events.push({ type: 'palette', name: c.name, change: c.change, byApp: this.byApp(file, c.stamp) });
      } else if (c.kind === 'build') {
        events.push({ type: 'build', build: c.build, change: c.change });
        if (c.change === 'removed') this.versions.delete(c.build);
      } else {
        const role = buildFileRole(c.build, c.file);
        const file = path.join(this.dir, LAYOUT.builds, c.build, c.file);
        if (role === undefined || role.role === 'schematic') continue;
        if (role.role === 'brief') events.push({ type: 'brief', build: c.build, change: c.change, byApp: this.byApp(file, c.stamp) });
        else if (role.role === 'build-script') events.push({ type: 'build-script', build: c.build, change: c.change });
        else if (role.role === 'notes') events.push({ type: 'notes', build: c.build, number: role.number, change: c.change });
        else events.push({ type: 'feedback', build: c.build, number: role.number, change: c.change, byApp: this.byApp(file, c.stamp) });
      }
    }
    return events;
  }

  /**
   * Works out which Versions are complete. With `prev` undefined (a first scan, or a new Build
   * folder) what is complete is taken as known without events; otherwise a Schematic is complete
   * once it looks the same as in `prev` and holds a whole gzip member, and only then announced.
   */
  private async trackVersions(next: WorkspaceScan, prev: WorkspaceScan | undefined, events: WorkspaceEvent[]): Promise<void> {
    for (const build of this.versions.keys()) if (!next.builds.has(build)) this.versions.delete(build);
    for (const [build, scan] of next.builds) {
      const before = prev?.builds.get(build);
      const fresh = before === undefined || !sameDir(before.id, scan.id);
      let track = this.versions.get(build);
      if (fresh || track === undefined) {
        track = { complete: new Set(), writing: new Set() };
        this.versions.set(build, track);
      }
      const present = new Set<number>();
      for (const [file, stamp] of scan.files) {
        const role = buildFileRole(build, file);
        if (role?.role !== 'schematic') continue;
        present.add(role.number);
        const stable = fresh || sameStamp(before?.files.get(file), stamp);
        const replacing = track.complete.has(role.number);
        if (replacing && stable && !track.writing.has(role.number)) continue;
        const full = path.join(this.dir, LAYOUT.builds, build, file);
        const complete = stable && (await this.options.checks.state(full, stamp)) === 'complete';
        // Keep showing the last complete Version during an in-place rewrite. Only refresh
        // once the replacement is ready, without counting it as another arrival.
        if (replacing) {
          if (!stable) track.writing.add(role.number);
          else {
            track.writing.delete(role.number);
            if (complete) events.push({ type: 'version-updated', build, number: role.number });
          }
          continue;
        }
        if (complete) {
          track.complete.add(role.number);
          track.writing.delete(role.number);
          if (!fresh) events.push({ type: 'version-added', build, version: versionOf(this.dir, build, role.number, stamp, scan.files) });
        } else if (!track.writing.has(role.number)) {
          track.writing.add(role.number);
          if (!fresh) events.push({ type: 'version-writing', build, number: role.number });
        }
      }
      for (const n of [...track.complete, ...track.writing]) {
        if (present.has(n)) continue;
        if (track.complete.delete(n) && !fresh) events.push({ type: 'version-removed', build, number: n });
        track.writing.delete(n);
      }
    }
  }

  private byApp(file: string, stamp: FileStamp | undefined): boolean {
    const own = this.ownWrites.get(file);
    if (own === undefined) return false;
    this.ownWrites.delete(file);
    return sameStamp(own, stamp);
  }

  private syncWatchers(dirs: ReadonlyMap<string, DirId>): void {
    for (const [dir, w] of this.watchers) {
      const id = dirs.get(dir);
      if (id === undefined || !sameDir(id, w.id)) {
        w.handle.close();
        this.watchers.delete(dir);
      }
    }
    for (const [dir, id] of dirs) {
      if (this.watchers.has(dir) || this.closed) continue;
      const onEvent = () => this.schedule(this.options.settleMs);
      try {
        const w = this.options.watch ? this.options.watch(dir, onEvent) : nodeWatch(dir, onEvent);
        // A watch that fails (the folder went, or the system ran out of watches) is dropped; the poll still sees changes.
        w.on?.('error', () => {
          w.close();
          if (this.watchers.get(dir)?.handle === w) this.watchers.delete(dir);
          this.schedule(this.options.settleMs);
        });
        this.watchers.set(dir, { handle: w, id });
      } catch {
        // As above: polling covers it.
      }
    }
  }

  private deliver(events: WorkspaceEvent[]): void {
    if (events.length > 0 && !this.closed) this.options.onChange({ dir: this.dir, events });
  }

  /** Version numbers of a Build that are complete and still being written, as this watcher last saw them. */
  versionsOf(build: string): { complete: readonly number[]; writing: readonly number[] } | undefined {
    const t = this.versions.get(build);
    return t === undefined ? undefined : { complete: [...t.complete].sort((a, b) => a - b), writing: [...t.writing].sort((a, b) => a - b) };
  }
}

function nodeWatch(dir: string, onEvent: () => void): FSWatcher {
  return watch(dir, { persistent: false }, onEvent);
}

export function versionOf(workspaceDir: string, build: string, n: number, stamp: FileStamp, files: ReadonlyMap<string, FileStamp>): WorkspaceVersion {
  const id = versionId(build, n);
  return {
    number: n,
    id,
    schematic: path.join(workspaceDir, LAYOUT.builds, build, `${id}.litematic`),
    modified: stamp.mtimeMs,
    hasNotes: files.has(`${id}.notes.md`),
    hasFeedback: files.has(`${id}.feedback.md`),
  };
}

async function rootOnly(dir: string): Promise<Map<string, DirId>> {
  const id = await dirId(dir);
  return id === undefined ? new Map() : new Map([[dir, id]]);
}

async function dirId(dir: string): Promise<DirId | undefined> {
  const info = await stat(dir).catch(() => undefined);
  return info?.isDirectory() ? { dev: info.dev, ino: info.ino } : undefined;
}

async function fileStamp(file: string): Promise<FileStamp | undefined> {
  const info = await stat(file).catch(() => undefined);
  return info?.isFile() ? { size: info.size, mtimeMs: info.mtimeMs } : undefined;
}

async function names(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort();
  } catch {
    return [];
  }
}

function sameDir(a: DirId, b: DirId): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}
