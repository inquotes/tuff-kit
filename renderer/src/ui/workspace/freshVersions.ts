/**
 * Which Versions the owner hasn't looked at yet ("new"), per Workspace, kept across restarts.
 *
 * A Version is new from when it arrives until it is opened in the Viewer or selected in Builds.
 * "Arrives" means it shows up in a read of a Workspace this app has seen before, or a
 * `version-added` event names it; so a Version handed back while the app was closed is new at the
 * next launch. The first time a Workspace is seen, everything already in it is simply known.
 *
 * Per Workspace folder this keeps two lists of Version keys (`cottage/3`): every Version listed so
 * far (`known`) and the ones still new (`fresh`). Pure: storage is handed in, so tests drive it.
 */

import type { VersionRef, WorkspaceSnapshot } from '../../preload/api.ts';

/** Somewhere small to keep a value between launches (the window's localStorage in the app). */
export interface KeyValueStorage {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

interface WorkspaceRecord {
  known: string[];
  fresh: string[];
}

type Records = Record<string, WorkspaceRecord>;

export const FRESH_STORAGE_KEY = 'workspace.newVersions';

export function versionKey(ref: VersionRef): string {
  return `${ref.build}/${ref.number}`;
}

function refOf(key: string): VersionRef {
  const slash = key.lastIndexOf('/');
  return { build: key.slice(0, slash), number: Number(key.slice(slash + 1)) };
}

function isRecords(value: unknown): value is Records {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.values(value).every(
    (r: unknown) =>
      typeof r === 'object' &&
      r !== null &&
      Array.isArray((r as WorkspaceRecord).known) &&
      Array.isArray((r as WorkspaceRecord).fresh) &&
      (r as WorkspaceRecord).known.every((k) => typeof k === 'string') &&
      (r as WorkspaceRecord).fresh.every((k) => typeof k === 'string'),
  );
}

export class FreshVersions {
  private readonly records: Records;

  constructor(private readonly storage: KeyValueStorage) {
    const stored = storage.get(FRESH_STORAGE_KEY);
    this.records = isRecords(stored) ? stored : {};
  }

  /**
   * Brings a Workspace's record up to date with a fresh read of it. `arrived` are Versions named by
   * `version-added` events since the last read (new even when a Version of that name was known,
   * e.g. a Run that wrote over one). Returns the Versions that became new.
   */
  sync(snapshot: WorkspaceSnapshot, arrived: readonly VersionRef[] = []): VersionRef[] {
    const listed = new Set<string>();
    for (const build of snapshot.builds) for (const v of build.versions) listed.add(versionKey({ build: build.name, number: v.number }));
    const record = this.records[snapshot.dir];
    if (record === undefined) {
      // First sight of this Workspace: what is there is not news.
      this.records[snapshot.dir] = { known: [...listed], fresh: [] };
      this.save();
      return [];
    }
    const known = new Set(record.known);
    const fresh = new Set(record.fresh);
    const became: string[] = [];
    const mark = (key: string): void => {
      if (!fresh.has(key)) became.push(key);
      fresh.add(key);
    };
    for (const key of listed) if (!known.has(key)) mark(key);
    for (const ref of arrived) {
      const key = versionKey(ref);
      if (listed.has(key)) mark(key);
    }
    // A Version that is gone is forgotten: if one of that name comes back, it has arrived again.
    const next: WorkspaceRecord = { known: [...listed], fresh: [...fresh].filter((k) => listed.has(k)) };
    const changed = became.length > 0 || next.known.length !== record.known.length || next.fresh.length !== record.fresh.length || next.known.some((k) => !known.has(k));
    this.records[snapshot.dir] = next;
    if (changed) this.save();
    return became.map(refOf);
  }

  isNew(dir: string, ref: VersionRef): boolean {
    return this.records[dir]?.fresh.includes(versionKey(ref)) ?? false;
  }

  /** The new Versions of a Workspace, in the order they arrived. */
  list(dir: string): VersionRef[] {
    return (this.records[dir]?.fresh ?? []).map(refOf);
  }

  /** The owner has looked at it. Returns true when it was new. */
  markSeen(dir: string, ref: VersionRef): boolean {
    const record = this.records[dir];
    const key = versionKey(ref);
    if (record === undefined || !record.fresh.includes(key)) return false;
    record.fresh = record.fresh.filter((k) => k !== key);
    this.save();
    return true;
  }

  private save(): void {
    this.storage.set(FRESH_STORAGE_KEY, this.records);
  }
}
