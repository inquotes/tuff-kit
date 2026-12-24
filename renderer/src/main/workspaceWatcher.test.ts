import { appendFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SchematicChecks, type FileStamp } from '../node/workspace/schematicFile.ts';
import type { WorkspaceEvent, WorkspaceStatus } from '../preload/api.ts';
import { buildFileRole, diffScans, WorkspaceWatcher, type WorkspaceScan } from './workspaceWatcher.ts';
import { statusOf } from './workspaceService.ts';

const SCHEMATIC = gzipSync(Buffer.from([10, 0, 0, 0]));
const s = (size: number, mtimeMs = 1): FileStamp => ({ size, mtimeMs });

describe('diffScans', () => {
  const scan = (over: Partial<WorkspaceScan> = {}): WorkspaceScan => ({
    root: { dev: 1, ino: 1 },
    dirs: new Map(),
    palettes: new Map(),
    builds: new Map(),
    ...over,
  });

  it('lists added, changed and removed Palettes and Build files', () => {
    const prev = scan({
      palettes: new Map([['a', s(1)], ['b', s(1)]]),
      builds: new Map([['cottage', { id: { dev: 1, ino: 2 }, files: new Map([['brief.md', s(1)], ['cottage_v001.litematic', s(5)]]) }]]),
    });
    const next = scan({
      palettes: new Map([['b', s(2)], ['c', s(1)]]),
      builds: new Map([['cottage', { id: { dev: 1, ino: 2 }, files: new Map([['brief.md', s(1)], ['cottage_v001.litematic', s(5)], ['cottage_v001.feedback.md', s(3)]]) }]]),
    });
    expect(diffScans(prev, next)).toEqual([
      { kind: 'palette', name: 'a', change: 'removed', stamp: undefined },
      { kind: 'palette', name: 'b', change: 'changed', stamp: s(2) },
      { kind: 'palette', name: 'c', change: 'added', stamp: s(1) },
      { kind: 'file', build: 'cottage', file: 'cottage_v001.feedback.md', change: 'added', stamp: s(3) },
    ]);
  });

  it('counts a Build folder replaced by another as removed and added', () => {
    const prev = scan({ builds: new Map([['hut', { id: { dev: 1, ino: 2 }, files: new Map() }]]) });
    const next = scan({ builds: new Map([['hut', { id: { dev: 1, ino: 9 }, files: new Map() }], ['tower', { id: { dev: 1, ino: 3 }, files: new Map() }]]) });
    expect(diffScans(prev, next)).toEqual([
      { kind: 'build', build: 'hut', change: 'removed' },
      { kind: 'build', build: 'hut', change: 'added' },
      { kind: 'build', build: 'tower', change: 'added' },
    ]);
  });

  it('knows what each Build file is', () => {
    expect(buildFileRole('cottage', 'brief.md')).toEqual({ role: 'brief' });
    expect(buildFileRole('cottage', 'build.ts')).toEqual({ role: 'build-script' });
    expect(buildFileRole('cottage', 'cottage_v002.feedback.md')).toEqual({ role: 'feedback', number: 2 });
    expect(buildFileRole('cottage', 'hut_v002.litematic')).toBeUndefined();
    expect(buildFileRole('cottage', '.brief.md.1.0.tmp')).toBeUndefined();
  });
});

describe('WorkspaceWatcher', () => {
  let root: string;
  let ws: string;
  let watcher: WorkspaceWatcher | undefined;
  let events: WorkspaceEvent[];
  let batches: number;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'tuff-kit-watch-'));
    ws = path.join(root, 'ws');
    await mkdir(path.join(ws, 'palettes'), { recursive: true });
    await mkdir(path.join(ws, 'builds', 'cottage'), { recursive: true });
    await writeFile(path.join(ws, 'builds', 'cottage', 'brief.md'), 'x');
    await writeFile(path.join(ws, 'builds', 'cottage', 'cottage_v001.litematic'), SCHEMATIC);
    events = [];
    batches = 0;
  });
  afterEach(async () => {
    watcher?.close();
    await rm(root, { recursive: true, force: true });
  });

  async function start(pollMs = 300): Promise<WorkspaceWatcher> {
    watcher = new WorkspaceWatcher({
      dir: ws,
      checks: new SchematicChecks(),
      status: (): Promise<WorkspaceStatus> => statusOf(ws, false),
      onChange: (change) => {
        batches++;
        events.push(...change.events);
      },
      settleMs: 40,
      maxWaitMs: 200,
      pollMs,
    });
    await watcher.start();
    return watcher;
  }

  async function until(what: string, test: () => boolean, ms = 4000): Promise<void> {
    const end = Date.now() + ms;
    while (!test()) {
      if (Date.now() > end) throw new Error(`waited for ${what}; got ${JSON.stringify(events)}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('says nothing about what was there, then reports a new Palette, Brief change and Feedback', async () => {
    await start();
    expect(events).toEqual([{ type: 'status', status: expect.objectContaining({ state: 'ready' }) }]);
    events.length = 0;
    await writeFile(path.join(ws, 'palettes', 'stone.yaml'), 'name: stone\n');
    await writeFile(path.join(ws, 'builds', 'cottage', 'brief.md'), 'changed');
    await writeFile(path.join(ws, 'builds', 'cottage', 'cottage_v001.feedback.md'), 'roof too flat');
    await until('three events', () => events.length >= 3);
    expect(events).toEqual(
      expect.arrayContaining([
        { type: 'palette', name: 'stone', change: 'added', byApp: false },
        { type: 'brief', build: 'cottage', change: 'changed', byApp: false },
        { type: 'feedback', build: 'cottage', number: 1, change: 'added', byApp: false },
      ]),
    );
    expect(batches).toBeLessThanOrEqual(3);
  });

  it('marks the app\'s own writes', async () => {
    const w = await start();
    events.length = 0;
    const file = path.join(ws, 'builds', 'cottage', 'cottage_v001.feedback.md');
    await writeFile(file, 'mine');
    await w.noteOwnWrite(file);
    await until('feedback', () => events.some((e) => e.type === 'feedback'));
    expect(events).toContainEqual({ type: 'feedback', build: 'cottage', number: 1, change: 'added', byApp: true });
  });

  it('refreshes a rewritten Version once stable without announcing a new arrival', async () => {
    await start();
    events.length = 0;
    const file = path.join(ws, 'builds', 'cottage', 'cottage_v001.litematic');
    await writeFile(file, SCHEMATIC.subarray(0, 8));
    await watcher!.rescan();
    await watcher!.rescan();
    expect(events).toEqual([]);
    await appendFile(file, SCHEMATIC.subarray(8));
    await until('version-updated', () => events.some(e => e.type === 'version-updated'));
    await watcher!.rescan();
    expect(events).toEqual([{ type: 'version-updated', build: 'cottage', number: 1 }]);
  });

  it('announces a Version only once its Schematic is complete', async () => {
    await start();
    events.length = 0;
    const file = path.join(ws, 'builds', 'cottage', 'cottage_v002.litematic');
    await writeFile(file, SCHEMATIC.subarray(0, 8));
    await until('version-writing', () => events.some((e) => e.type === 'version-writing'));
    // The half-written file stays put for several rescans: still not a Version.
    await sleep(500);
    expect(events.filter((e) => e.type === 'version-added')).toEqual([]);
    expect(watcher!.versionsOf('cottage')).toEqual({ complete: [1], writing: [2] });
    await appendFile(file, SCHEMATIC.subarray(8));
    await until('version-added', () => events.some((e) => e.type === 'version-added'));
    expect(events.filter((e) => e.type.startsWith('version'))).toEqual([
      { type: 'version-writing', build: 'cottage', number: 2 },
      {
        type: 'version-added',
        build: 'cottage',
        version: { number: 2, id: 'cottage_v002', schematic: file, modified: expect.any(Number), hasNotes: false, hasFeedback: false },
      },
    ]);
  });

  it('coalesces a burst into few messages', async () => {
    await start(5000);
    events.length = 0;
    batches = 0;
    for (let i = 0; i < 30; i++) await writeFile(path.join(ws, 'palettes', `p${i}.yaml`), 'x');
    await until('30 palettes', () => events.filter((e) => e.type === 'palette').length === 30);
    expect(batches).toBeLessThan(6);
  });

  it('survives the Workspace being deleted, coming back and being replaced', async () => {
    await start(150);
    events.length = 0;
    await rm(ws, { recursive: true });
    await until('missing', () => events.some((e) => e.type === 'status' && e.status.state === 'missing'));
    await mkdir(path.join(ws, 'builds'), { recursive: true });
    await until('ready again', () => events.some((e) => e.type === 'status' && e.status.state === 'ready'));
    events.length = 0;
    // Replaced in one rename: a different folder at the same path.
    const other = path.join(root, 'other');
    await mkdir(path.join(other, 'builds', 'hut'), { recursive: true });
    await rm(ws, { recursive: true });
    await rename(other, ws);
    // A poll between rm and rename can report the old folder missing before the new one is ready.
    await until('ready after the swap', () => events.some((e) => e.type === 'status' && e.status.state === 'ready'));
    // Then it keeps watching the new folder.
    events.length = 0;
    await writeFile(path.join(ws, 'builds', 'hut', 'hut_v001.litematic'), SCHEMATIC);
    await until('hut v001', () => events.some((e) => e.type === 'version-added'));
  });

  it('reports a folder that is not a Workspace, and notices it being set up', async () => {
    await rm(path.join(ws, 'palettes'), { recursive: true });
    await rm(path.join(ws, 'builds'), { recursive: true });
    await start(150);
    expect(events).toEqual([{ type: 'status', status: { state: 'not-a-workspace', dir: ws, empty: true, canLinkBuildkit: false } }]);
    await mkdir(path.join(ws, 'palettes'));
    await until('ready', () => events.some((e) => e.type === 'status' && e.status.state === 'ready'));
  });
});
