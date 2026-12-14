/**
 * The Workspace as the window's areas see it: its status, the latest read of it (a
 * `WorkspaceSnapshot`), the Family listing, and which Versions are new. One per window.
 *
 * It listens to main's change events and reads the Workspace again when they could have changed
 * the snapshot, one read at a time (events that arrive during a read are folded into the next).
 * Areas `subscribe` and re-render from the getters; each update also carries the raw events that
 * caused it, for areas that care about one (a Feedback box ignoring its own write's echo).
 */

import { builtInPalette } from '../../core/workspace/builtInPalettes.ts';
import type {
  FamilyEntry, FamilyListing, TuffkitApi, VersionRef, WorkspaceBuild, WorkspaceChange, WorkspaceEvent, WorkspacePalette, WorkspaceSetUpResult,
  WorkspaceSnapshot, WorkspaceStatus, WorkspaceVersion,
} from '../../preload/api.ts';
import { FreshVersions, type KeyValueStorage } from './freshVersions.ts';

/** The part of the preload API the store uses (tests hand in a fake). */
export type WorkspaceStoreApi = Pick<
  TuffkitApi,
  'getWorkspace' | 'readWorkspace' | 'listFamilies' | 'onWorkspaceChange' | 'setWorkspace' | 'chooseWorkspace' | 'setUpWorkspace'
>;

export interface StoreUpdate {
  /** The status may be different (a different folder, gone, set up…). */
  readonly status: boolean;
  /** `snapshot` was read again (or dropped). */
  readonly snapshot: boolean;
  /** The Family listing arrived. */
  readonly families: boolean;
  /** Which Versions are new changed. */
  readonly fresh: boolean;
  /** Main's events behind this update, oldest first; empty for updates the store made itself. */
  readonly events: readonly WorkspaceEvent[];
}

export type StoreListener = (update: StoreUpdate) => void;

/**
 * Whether an event can change the snapshot. A Feedback, notes or build-script file being rewritten
 * changes no field of it (they are flags), so those alone don't cost a read.
 */
export function needsRead(event: WorkspaceEvent): boolean {
  if (event.type === 'feedback' || event.type === 'notes' || event.type === 'build-script') return event.change !== 'changed';
  return true;
}

const NO_UPDATE: StoreUpdate = { status: false, snapshot: false, families: false, fresh: false, events: [] };

export class WorkspaceStore {
  private currentStatus: WorkspaceStatus | undefined;
  private currentSnapshot: WorkspaceSnapshot | undefined;
  private familyListing: FamilyListing | undefined;
  private familyById = new Map<string, FamilyEntry>();
  private familyLoad: Promise<FamilyListing> | undefined;
  private readonly fresh: FreshVersions;
  private readonly listeners = new Set<StoreListener>();
  private stopListening: (() => void) | undefined;

  // The read loop: what is waiting to be done, and whether a loop is running.
  private pendingEvents: WorkspaceEvent[] = [];
  private pendingArrivals: VersionRef[] = [];
  private wantStatus = false;
  private wantRead = false;
  /** Set by `setStatus` when the status differs; reported with the next update. */
  private statusChanged = false;
  /** Set when the snapshot was replaced or dropped; reported with the next update. */
  private snapshotChanged = false;
  private draining: Promise<void> | undefined;

  constructor(
    private readonly api: WorkspaceStoreApi,
    storage: KeyValueStorage,
  ) {
    this.fresh = new FreshVersions(storage);
  }

  /** Starts listening, then reads the status and (when there is a Workspace) the snapshot. */
  start(): Promise<void> {
    if (this.stopListening === undefined) this.stopListening = this.api.onWorkspaceChange((change) => this.receive(change));
    this.wantStatus = true;
    return this.kick();
  }

  stop(): void {
    this.stopListening?.();
    this.stopListening = undefined;
  }

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // --- What is known ---------------------------------------------------------------------------

  /** Undefined until the first answer from main. */
  get status(): WorkspaceStatus | undefined {
    return this.currentStatus;
  }

  /** The latest read; undefined unless the status is `ready` and a read has finished. */
  get snapshot(): WorkspaceSnapshot | undefined {
    return this.currentSnapshot;
  }

  /** There is a Workspace to work in: status `ready` and a snapshot read. */
  get usable(): boolean {
    return this.currentStatus?.state === 'ready' && this.currentSnapshot !== undefined;
  }

  /** A read is in flight or queued. */
  get busy(): boolean {
    return this.draining !== undefined;
  }

  build(name: string): WorkspaceBuild | undefined {
    return this.currentSnapshot?.builds.find((b) => b.name === name);
  }

  version(ref: VersionRef): WorkspaceVersion | undefined {
    return this.build(ref.build)?.versions.find((v) => v.number === ref.number);
  }

  palette(name: string): WorkspacePalette | undefined {
    return builtInPalette(name) ?? this.currentSnapshot?.palettes.find((p) => p.name === name);
  }

  /** Reads status and snapshot again now (e.g. after fixing something outside the app). */
  refresh(): Promise<void> {
    this.wantStatus = true;
    return this.kick();
  }

  // --- Families --------------------------------------------------------------------------------

  /** The listing once `loadFamilies` has it (it never changes while the app runs). */
  get families(): FamilyListing | undefined {
    return this.familyListing;
  }

  /** A Family by id, once the listing is loaded; undefined for ids the Target version doesn't have. */
  family(id: string): FamilyEntry | undefined {
    return this.familyById.get(id);
  }

  /** Loads the Family listing once; subscribers get an update with `families` when it arrives. A failed load is tried again on the next call. */
  loadFamilies(): Promise<FamilyListing> {
    if (this.familyListing?.ok === true) return Promise.resolve(this.familyListing);
    this.familyLoad ??= this.api
      .listFamilies()
      .catch((error: unknown): FamilyListing => ({ ok: false, message: error instanceof Error ? error.message : String(error) }))
      .then((listing) => {
        this.familyListing = listing;
        this.familyById = new Map(listing.ok ? listing.families.map((f) => [f.id, f]) : []);
        this.familyLoad = undefined;
        this.emit({ ...NO_UPDATE, families: true });
        return listing;
      });
    return this.familyLoad;
  }

  // --- New Versions ----------------------------------------------------------------------------

  isNew(ref: VersionRef): boolean {
    const dir = this.readyDir();
    return dir !== undefined && this.fresh.isNew(dir, ref);
  }

  /** The new Versions, oldest arrival first; only those of one Build when `build` is given. */
  newVersions(build?: string): VersionRef[] {
    const dir = this.readyDir();
    if (dir === undefined) return [];
    const all = this.fresh.list(dir);
    return build === undefined ? all : all.filter((r) => r.build === build);
  }

  hasNew(build?: string): boolean {
    return this.newVersions(build).length > 0;
  }

  /** The owner has looked at this Version (opened it in the Viewer, selected it in Builds). */
  markSeen(ref: VersionRef): void {
    const dir = this.readyDir();
    if (dir !== undefined && this.fresh.markSeen(dir, ref)) this.emit({ ...NO_UPDATE, fresh: true });
  }

  // --- Changing the Workspace (main remembers it; the store follows at once) --------------------

  async setWorkspace(dir: string): Promise<WorkspaceStatus> {
    const status = await this.api.setWorkspace(dir);
    await this.follow(status);
    return status;
  }

  /** The native folder dialog; undefined when canceled. */
  async chooseWorkspace(): Promise<WorkspaceStatus | undefined> {
    const status = await this.api.chooseWorkspace();
    if (status !== undefined) await this.follow(status);
    return status;
  }

  async setUp(): Promise<WorkspaceSetUpResult> {
    const result = await this.api.setUpWorkspace();
    if (result.ok) await this.follow(result.status);
    return result;
  }

  // --- Internals -------------------------------------------------------------------------------

  private readyDir(): string | undefined {
    return this.currentStatus?.state === 'ready' ? this.currentStatus.dir : undefined;
  }

  private async follow(status: WorkspaceStatus): Promise<void> {
    this.setStatus(status);
    this.wantRead = true;
    await this.kick();
  }

  private receive(change: WorkspaceChange): void {
    let read = false;
    for (const event of change.events) {
      if (event.type === 'status') {
        this.setStatus(event.status);
        read = true;
      } else if (dirOf(this.currentStatus) !== change.dir) {
        // Left over from a Workspace that is no longer the one shown.
        continue;
      } else {
        if (needsRead(event)) read = true;
        if (event.type === 'version-added') this.pendingArrivals.push({ build: event.build, number: event.version.number });
      }
      this.pendingEvents.push(event);
    }
    if (read) this.wantRead = true;
    else if (this.pendingEvents.length > 0 && this.draining === undefined) {
      // Nothing to read: hand the events on as they are.
      const events = this.pendingEvents.splice(0);
      this.emit({ ...NO_UPDATE, events });
      return;
    }
    void this.kick();
  }

  private setStatus(status: WorkspaceStatus): void {
    if (JSON.stringify(status) !== JSON.stringify(this.currentStatus)) this.statusChanged = true;
    if (dirOf(status) !== dirOf(this.currentStatus) || status.state !== 'ready') this.dropSnapshot();
    this.currentStatus = status;
  }

  private dropSnapshot(): void {
    if (this.currentSnapshot === undefined) return;
    this.currentSnapshot = undefined;
    this.snapshotChanged = true;
  }

  private kick(): Promise<void> {
    this.draining ??= this.drain().finally(() => {
      this.draining = undefined;
    });
    return this.draining;
  }

  private async drain(): Promise<void> {
    while (this.wantStatus || this.wantRead || this.pendingEvents.length > 0) {
      const askStatus = this.wantStatus;
      const read = this.wantRead || askStatus;
      this.wantStatus = false;
      this.wantRead = false;
      let freshChanged = false;
      try {
        if (askStatus) this.setStatus(await this.api.getWorkspace());
        if (read) freshChanged = await this.readSnapshot();
      } catch (error) {
        // Main went away or answered with an error: keep what is known, say so in the console.
        console.error('tuff-kit: reading the Workspace failed', error);
      }
      const events = this.pendingEvents.splice(0);
      const status = this.statusChanged;
      const snapshot = this.snapshotChanged;
      this.statusChanged = false;
      this.snapshotChanged = false;
      if (status || snapshot || freshChanged || events.length > 0) {
        this.emit({ status, snapshot, families: false, fresh: freshChanged || status, events });
      }
    }
  }

  /** Reads the snapshot when the status is ready; returns whether new Versions changed. */
  private async readSnapshot(): Promise<boolean> {
    if (this.currentStatus?.state !== 'ready') {
      this.dropSnapshot();
      return false;
    }
    const read = await this.api.readWorkspace();
    if (!read.ok) {
      this.setStatus(read.status);
      return false;
    }
    if (read.workspace.dir !== dirOf(this.currentStatus)) return false;
    this.currentSnapshot = read.workspace;
    this.snapshotChanged = true;
    const arrived = this.pendingArrivals.splice(0);
    return this.fresh.sync(read.workspace, arrived).length > 0 || arrived.length > 0;
  }

  private emit(update: StoreUpdate): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(update);
      } catch (error) {
        console.error('tuff-kit: a Workspace listener failed', error);
      }
    }
  }
}

function dirOf(status: WorkspaceStatus | undefined): string {
  return status === undefined || status.state === 'unset' ? '' : status.dir;
}
