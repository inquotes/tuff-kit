import { describe, expect, it, vi } from 'vitest';
import type { FamilyListing, WorkspaceChange, WorkspaceEvent, WorkspaceRead, WorkspaceSnapshot, WorkspaceStatus, WorkspaceVersion } from '../../preload/api.ts';
import { memoryStorage, snapshot } from './testing.ts';
import { needsRead, WorkspaceStore, type StoreUpdate, type WorkspaceStoreApi } from './store.ts';

const ready = (dir: string): WorkspaceStatus => ({ state: 'ready', dir, buildkit: { state: 'linked', target: '/tk/buildkit' }, canLinkBuildkit: true });

/** A stand-in for main: a status, a Workspace on "disk", and a way to send change events. */
function fakeMain(initial: { status: WorkspaceStatus; disk?: WorkspaceSnapshot }) {
  let status = initial.status;
  let disk = initial.disk;
  let listener: ((change: WorkspaceChange) => void) | undefined;
  const reads = { count: 0 };
  let gate: Promise<void> | undefined;
  const api: WorkspaceStoreApi = {
    getWorkspace: async () => status,
    readWorkspace: async (): Promise<WorkspaceRead> => {
      reads.count++;
      if (gate !== undefined) await gate;
      if (status.state !== 'ready' || disk === undefined) return { ok: false, status };
      return { ok: true, workspace: disk };
    },
    listFamilies: vi.fn(async (): Promise<FamilyListing> => ({
      ok: true,
      version: '26.3',
      families: [{ id: 'spruce', name: 'Spruce', color: '#6b4f2e', value: 35, hue: 60, chroma: 20, valueRange: [30, 40], shapes: [], members: [] }],
      byHue: ['spruce'],
      byValue: ['spruce'],
    })),
    onWorkspaceChange: (l) => {
      listener = l;
      return () => (listener = undefined);
    },
    setWorkspace: async (dir) => {
      status = dir === '/other' ? { state: 'not-a-workspace', dir, empty: true, canLinkBuildkit: true } : ready(dir);
      return status;
    },
    chooseWorkspace: async () => undefined,
    setUpWorkspace: async () => {
      const dir = status.state === 'unset' ? '/ws' : status.dir;
      status = ready(dir);
      disk = snapshot(dir, {});
      return { ok: true, status };
    },
  };
  return {
    api,
    reads,
    setDisk: (next: WorkspaceSnapshot | undefined) => (disk = next),
    setStatus: (next: WorkspaceStatus) => (status = next),
    send: (dir: string, ...events: WorkspaceEvent[]) => listener?.({ dir, events }),
    /** Holds reads until the returned function is called. */
    holdReads: () => {
      let release!: () => void;
      gate = new Promise((r) => (release = r));
      return () => {
        gate = undefined;
        release();
      };
    },
  };
}

function versionOf(build: string, number: number): WorkspaceVersion {
  return snapshot('/ws', { [build]: [number] }).builds[0]!.versions[0]!;
}

async function settled(store: WorkspaceStore): Promise<void> {
  for (let i = 0; i < 20 && store.busy; i++) await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
}

describe('needsRead', () => {
  it('skips rewrites of files that are only flags in the snapshot', () => {
    expect(needsRead({ type: 'feedback', build: 'c', number: 1, change: 'changed', byApp: true })).toBe(false);
    expect(needsRead({ type: 'feedback', build: 'c', number: 1, change: 'added', byApp: true })).toBe(true);
    expect(needsRead({ type: 'notes', build: 'c', number: 1, change: 'changed' })).toBe(false);
    expect(needsRead({ type: 'brief', build: 'c', change: 'changed', byApp: false })).toBe(true);
    expect(needsRead({ type: 'version-writing', build: 'c', number: 2 })).toBe(true);
  });
});

describe('WorkspaceStore', () => {
  it('reads the status and the snapshot when it starts', async () => {
    const main = fakeMain({ status: ready('/ws'), disk: snapshot('/ws', { cottage: [1] }) });
    const store = new WorkspaceStore(main.api, memoryStorage());
    const updates: StoreUpdate[] = [];
    store.subscribe((u) => updates.push(u));
    await store.start();
    expect(store.status?.state).toBe('ready');
    expect(store.usable).toBe(true);
    expect(store.build('cottage')?.versions.map((v) => v.number)).toEqual([1]);
    expect(store.version({ build: 'cottage', number: 1 })?.id).toBe('cottage_v001');
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ status: true, snapshot: true });
    expect(store.hasNew()).toBe(false);
  });

  it('has no snapshot without a ready Workspace', async () => {
    const main = fakeMain({ status: { state: 'unset' } });
    const store = new WorkspaceStore(main.api, memoryStorage());
    await store.start();
    expect(store.status).toEqual({ state: 'unset' });
    expect(store.snapshot).toBeUndefined();
    expect(store.usable).toBe(false);
    expect(main.reads.count).toBe(0);
  });

  it('marks an arriving Version new, hands on the event, and forgets it once seen', async () => {
    const main = fakeMain({ status: ready('/ws'), disk: snapshot('/ws', { cottage: [1] }) });
    const store = new WorkspaceStore(main.api, memoryStorage());
    await store.start();
    const updates: StoreUpdate[] = [];
    store.subscribe((u) => updates.push(u));

    main.setDisk(snapshot('/ws', { cottage: [1, 2] }));
    main.send('/ws', { type: 'version-added', build: 'cottage', version: versionOf('cottage', 2) });
    await settled(store);
    expect(store.build('cottage')?.versions).toHaveLength(2);
    expect(store.isNew({ build: 'cottage', number: 2 })).toBe(true);
    expect(store.hasNew('cottage')).toBe(true);
    expect(store.hasNew('hut')).toBe(false);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ snapshot: true, fresh: true });
    expect(updates[0]!.events.map((e) => e.type)).toEqual(['version-added']);

    store.markSeen({ build: 'cottage', number: 2 });
    expect(store.hasNew()).toBe(false);
    expect(updates.at(-1)).toMatchObject({ fresh: true, snapshot: false, events: [] });
    // Seeing it again is not a change.
    const count = updates.length;
    store.markSeen({ build: 'cottage', number: 2 });
    expect(updates).toHaveLength(count);
  });

  it('keeps new Versions across a restart', async () => {
    const storage = memoryStorage();
    const main = fakeMain({ status: ready('/ws'), disk: snapshot('/ws', { cottage: [1] }) });
    const first = new WorkspaceStore(main.api, storage);
    await first.start();
    main.setDisk(snapshot('/ws', { cottage: [1, 2] }));
    main.send('/ws', { type: 'version-added', build: 'cottage', version: versionOf('cottage', 2) });
    await settled(first);
    first.stop();

    const second = new WorkspaceStore(main.api, storage);
    await second.start();
    expect(second.newVersions()).toEqual([{ build: 'cottage', number: 2 }]);
  });

  it('passes on events that need no read without reading', async () => {
    const main = fakeMain({ status: ready('/ws'), disk: snapshot('/ws', { cottage: [1] }) });
    const store = new WorkspaceStore(main.api, memoryStorage());
    await store.start();
    const reads = main.reads.count;
    const updates: StoreUpdate[] = [];
    store.subscribe((u) => updates.push(u));
    main.send('/ws', { type: 'feedback', build: 'cottage', number: 1, change: 'changed', byApp: true });
    await settled(store);
    expect(main.reads.count).toBe(reads);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ snapshot: false, status: false });
    expect(updates[0]!.events[0]).toMatchObject({ type: 'feedback', byApp: true });
  });

  it('folds events that arrive during a read into one more read', async () => {
    const main = fakeMain({ status: ready('/ws'), disk: snapshot('/ws', { cottage: [1] }) });
    const store = new WorkspaceStore(main.api, memoryStorage());
    await store.start();
    const reads = main.reads.count;
    const updates: StoreUpdate[] = [];
    store.subscribe((u) => updates.push(u));

    const release = main.holdReads();
    main.send('/ws', { type: 'brief', build: 'cottage', change: 'changed', byApp: false });
    await new Promise((r) => setTimeout(r, 0));
    main.setDisk(snapshot('/ws', { cottage: [1], hut: [] }));
    main.send('/ws', { type: 'build', build: 'hut', change: 'added' });
    main.send('/ws', { type: 'palette', name: 'stone', change: 'added', byApp: false });
    release();
    await settled(store);
    expect(main.reads.count).toBe(reads + 2);
    expect(store.build('hut')).toBeDefined();
    expect(updates.flatMap((u) => u.events.map((e) => e.type))).toEqual(['brief', 'build', 'palette']);
  });

  it('follows a status change to another folder and drops the old snapshot', async () => {
    const main = fakeMain({ status: ready('/ws'), disk: snapshot('/ws', { cottage: [1] }) });
    const store = new WorkspaceStore(main.api, memoryStorage());
    await store.start();
    const status = await store.setWorkspace('/other');
    expect(status.state).toBe('not-a-workspace');
    expect(store.status?.state).toBe('not-a-workspace');
    expect(store.snapshot).toBeUndefined();
    expect(store.usable).toBe(false);

    // Late events from the old folder are ignored.
    const updates: StoreUpdate[] = [];
    store.subscribe((u) => updates.push(u));
    main.send('/ws', { type: 'build', build: 'x', change: 'added' });
    await settled(store);
    expect(updates).toEqual([]);

    // Setting it up makes it usable, and its (empty) Builds are read.
    const result = await store.setUp();
    expect(result.ok).toBe(true);
    expect(store.usable).toBe(true);
    expect(store.snapshot?.dir).toBe('/other');
  });

  it('takes a status event from main as the new status', async () => {
    const main = fakeMain({ status: ready('/ws'), disk: snapshot('/ws', {}) });
    const store = new WorkspaceStore(main.api, memoryStorage());
    await store.start();
    const updates: StoreUpdate[] = [];
    store.subscribe((u) => updates.push(u));
    const gone: WorkspaceStatus = { state: 'missing', dir: '/ws', message: 'The folder does not exist' };
    main.setStatus(gone);
    main.send('/ws', { type: 'status', status: gone });
    await settled(store);
    expect(store.status).toEqual(gone);
    expect(store.snapshot).toBeUndefined();
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ status: true, snapshot: true });
  });

  it('loads the Family listing once and looks Families up by id', async () => {
    const main = fakeMain({ status: { state: 'unset' } });
    const store = new WorkspaceStore(main.api, memoryStorage());
    const updates: StoreUpdate[] = [];
    store.subscribe((u) => updates.push(u));
    expect(store.family('spruce')).toBeUndefined();
    const [a, b] = await Promise.all([store.loadFamilies(), store.loadFamilies()]);
    expect(a).toBe(b);
    await store.loadFamilies();
    expect(main.api.listFamilies).toHaveBeenCalledTimes(1);
    expect(store.family('spruce')?.name).toBe('Spruce');
    expect(store.family('nope')).toBeUndefined();
    expect(updates.filter((u) => u.families)).toHaveLength(1);
  });

  it('tries a failed Family listing again', async () => {
    const main = fakeMain({ status: { state: 'unset' } });
    const list = main.api.listFamilies as ReturnType<typeof vi.fn>;
    list.mockResolvedValueOnce({ ok: false, message: 'no game files' });
    const store = new WorkspaceStore(main.api, memoryStorage());
    expect((await store.loadFamilies()).ok).toBe(false);
    expect((await store.loadFamilies()).ok).toBe(true);
    expect(list).toHaveBeenCalledTimes(2);
  });
});
