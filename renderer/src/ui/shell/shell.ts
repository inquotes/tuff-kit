/**
 * The window around the areas: the rail (Palettes, Builds, Viewer, Studio and Settings at the bottom),
 * one area at a time filling the rest, navigation between them, the Workspace empty state, the
 * Settings dialog, telling the owner when a Version arrives, and the Version crumb in the
 * Viewer's toolbar. The Viewer area is the existing viewer (`App`), untouched in what it does.
 */

import type { OpenedSchematic, TuffkitApi, VersionRef, WorkspaceEvent } from '../../preload/api.ts';
import type { App } from '../app.ts';
import { mountBuilds } from '../builds/index.ts';
import { mountStudio } from '../studio/studio.ts';
import { h } from '../dom.ts';
import type { Modal } from '../modal.ts';
import { mountPalettes } from '../palettes/index.ts';
import { code, newBadge, type Toast } from '../shared/toast.ts';
import type { WorkspaceStore } from '../workspace/store.ts';
import { AREA_NAMES, type AreaContext, type AreaHandle, type AreaName, type BuildsRequest, type MountArea, type Navigation, type PalettesRequest } from './areas.ts';
import { initialArea } from './initialArea.ts';
import { openSettings } from './settingsDialog.ts';
import { VersionCrumb, versionLabel } from './versionCrumb.ts';
import { renderGate } from './workspaceGate.ts';
import './shell.css';

export interface ShellOptions {
  readonly api: TuffkitApi;
  readonly store: WorkspaceStore;
  readonly app: App;
  readonly toast: Toast;
  readonly modal: Modal;
}

/** A Workspace area: its element, the empty state, the element the area lives in, and its handle. */
interface WorkspaceArea<Request> {
  readonly element: HTMLElement;
  readonly gate: HTMLElement;
  readonly root: HTMLElement;
  readonly handle: AreaHandle<Request>;
}

/** How long a "Version arrived" toast stays. */
const ARRIVAL_TOAST_MS = 9000;

export class Shell implements Navigation {
  private current: AreaName | undefined;
  private readonly rail: HTMLElement;
  private readonly railButtons = new Map<AreaName, HTMLButtonElement>();
  private readonly settingsButton: HTMLButtonElement;
  private readonly viewerElement: HTMLElement;
  private readonly palettes: WorkspaceArea<PalettesRequest>;
  private readonly builds: WorkspaceArea<BuildsRequest>;
  private readonly studio: WorkspaceArea<VersionRef>;
  private viewerVersion: VersionRef | undefined;
  private readonly crumb: VersionCrumb;
  private readonly api: TuffkitApi;
  private readonly store: WorkspaceStore;
  private readonly app: App;
  private readonly toast: Toast;
  private readonly modal: Modal;
  private started = false;

  constructor(options: ShellOptions) {
    this.api = options.api;
    this.store = options.store;
    this.app = options.app;
    this.toast = options.toast;
    this.modal = options.modal;
    this.rail = byId('rail');
    this.settingsButton = byId('settings-button') as HTMLButtonElement;
    this.viewerElement = byId('app');
    for (const button of this.rail.querySelectorAll<HTMLButtonElement>('button[data-area]')) {
      const area = button.dataset['area'] as AreaName;
      this.railButtons.set(area, button);
      button.addEventListener('click', () => {
        if (area === 'studio' && this.current === 'viewer' && this.viewerVersion && this.store.version(this.viewerVersion)) this.openStudio(this.viewerVersion);
        else this.showArea(area);
      });
    }
    this.settingsButton.addEventListener('click', () => this.openSettings());

    const context: AreaContext = { api: this.api, store: this.store, nav: this, toast: this.toast, modal: this.modal };
    this.palettes = this.mountArea('palettes', mountPalettes, context);
    this.builds = this.mountArea('builds', mountBuilds, context);
    this.studio = this.mountArea('studio', (root, ctx) => mountStudio(root, ctx, this.app.gameFiles), context);
    this.crumb = new VersionCrumb(byId('version-crumb'), this.store, this);
    // Nothing shows until `start` has decided where to begin (or a Schematic arrives first).
    for (const area of AREA_NAMES) this.elementOf(area).hidden = true;

    this.store.subscribe((update) => {
      if (update.status || update.snapshot) this.renderGates();
      if (update.status || update.fresh) this.renderRail();
      this.tellArrivals(update.events);
    });
    // Any Schematic being opened, however it was (Open…, a drop, the command line, a Version), shows the Viewer.
    this.api.onOpenSchematic(() => this.showArea('viewer'));
    this.renderGates();
    this.renderRail();
  }

  /** Reads the Workspace and shows the area to start in. */
  async start(): Promise<void> {
    let area: AreaName = 'viewer';
    try {
      const [launch] = await Promise.all([this.api.launchInfo(), this.store.start()]);
      area = initialArea(launch, this.store.status);
    } catch (error) {
      console.error('tuff-kit: could not read the Workspace at startup', error);
    }
    this.started = true;
    // A Schematic that arrived meanwhile has already shown the Viewer.
    if (this.current === undefined) this.showArea(area);
  }

  /** `start` has chosen the first area. */
  get hasStarted(): boolean {
    return this.started;
  }

  /** The Workspace store the areas share. */
  get workspace(): WorkspaceStore {
    return this.store;
  }

  /** Nothing pending (for the UI harness). */
  get idle(): boolean {
    return this.started && !this.store.busy && this.palettes.handle.idle?.() !== false && this.builds.handle.idle?.() !== false && this.studio.handle.idle?.() !== false;
  }

  // --- Navigation ------------------------------------------------------------------------------

  get area(): AreaName {
    return this.current ?? 'viewer';
  }

  showArea(area: AreaName): void {
    if (area === this.current) return;
    const previous = this.current;
    this.current = area;
    for (const name of AREA_NAMES) this.elementOf(name).hidden = name !== area;
    // Focus left in a hidden area would take keys nowhere.
    const focused = document.activeElement;
    if (previous !== undefined && focused instanceof HTMLElement && this.elementOf(previous).contains(focused)) focused.blur();
    if (previous === 'viewer') {
      this.app.flight.stop();
      this.app.views.closeMenu();
    }
    if (previous !== undefined) this.handleOf(previous)?.hidden?.();
    this.handleOf(area)?.shown?.();
    document.body.dataset['area'] = area;
    this.renderRail();
  }

  async openVersion(ref: VersionRef): Promise<boolean> {
    let message: string;
    try {
      const result = await this.api.openVersion(ref.build, ref.number);
      if (result.ok) {
        this.showArea('viewer');
        return true;
      }
      message = result.message;
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    this.toast.show(`Can’t open ${ref.build} ${versionLabel(ref.number)}: ${message}`, { duration: 8000 });
    return false;
  }

  openStudio(ref: VersionRef): void {
    this.studio.handle.request(ref);
    this.showArea('studio');
  }

  showPalette(palette: string): void {
    this.palettes.handle.request({ kind: 'show-palette', palette });
    this.showArea('palettes');
  }

  newBuild(options: { readonly palette?: string } = {}): void {
    this.builds.handle.request(options.palette === undefined ? { kind: 'new-build' } : { kind: 'new-build', palette: options.palette });
    this.showArea('builds');
  }

  showBuild(build: string, options: { readonly version?: number; readonly focus?: 'feedback' } = {}): void {
    this.builds.handle.request({ kind: 'show-build', build, ...options });
    this.showArea('builds');
  }

  openSettings(): void {
    openSettings({ store: this.store, modal: this.modal, toast: this.toast, api:this.api });
  }

  // --- From the Viewer -------------------------------------------------------------------------

  /** The Viewer now shows this Schematic: it is a Version the owner has looked at, and the crumb follows. */
  schematicShown(opened: Extract<OpenedSchematic, { ok: true }>): void {
    this.viewerVersion = opened.version;
    this.crumb.show(opened.version);
    if (opened.version !== undefined) this.store.markSeen(opened.version);
  }

  // --- Internals -------------------------------------------------------------------------------

  private mountArea<Request>(name: Exclude<AreaName, 'viewer'>, mount: MountArea<Request>, context: AreaContext): WorkspaceArea<Request> {
    const element = byId(`area-${name}`);
    const gate = h('div', { class: 'area-gate' });
    const root = h('div', { class: 'area-root' });
    element.replaceChildren(gate, root);
    return { element, gate, root, handle: mount(root, context) };
  }

  private elementOf(area: AreaName): HTMLElement {
    return area === 'viewer' ? this.viewerElement : this[area].element;
  }

  private handleOf(area: AreaName): AreaHandle<never> | undefined {
    return area === 'viewer' ? undefined : this[area].handle;
  }

  /** Only the Viewer works without a Workspace. */
  private renderGates(): void {
    const usable = this.store.usable;
    const context = { store: this.store, toast: this.toast, openSettings: () => this.openSettings() };
    for (const [name, area] of [['palettes', this.palettes], ['builds', this.builds], ['studio', this.studio]] as const) {
      area.root.hidden = !usable;
      area.gate.hidden = usable;
      if (!usable) renderGate(area.gate, name, this.store.status, context);
    }
  }

  private renderRail(): void {
    for (const [area, button] of this.railButtons) {
      if (area === this.current) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    // New Versions wait in Builds: a dot on it while the owner is elsewhere.
    const fresh = this.store.newVersions();
    const builds = this.railButtons.get('builds');
    if (builds !== undefined) {
      const dot = builds.querySelector<HTMLElement>('.rail-dot')!;
      dot.hidden = fresh.length === 0 || this.current === 'builds';
      builds.title = fresh.length === 0 ? 'Builds' : `Builds: ${fresh.length} new Version${fresh.length === 1 ? '' : 's'}`;
    }
    // Something about the Workspace needs the owner: a dot on Settings.
    const status = this.store.status;
    const attention =
      status !== undefined && (status.state === 'missing' || status.state === 'not-a-workspace' || (status.state === 'ready' && status.buildkit.state !== 'linked'));
    this.settingsButton.querySelector<HTMLElement>('.rail-dot')!.hidden = !attention;
    this.settingsButton.title = attention ? 'Settings: the Workspace needs attention' : 'Settings';
  }

  /** A Version arrived: say so without leaving the current area, with a way to look at it. */
  private tellArrivals(events: readonly WorkspaceEvent[]): void {
    const arrived = events.filter((e): e is Extract<WorkspaceEvent, { type: 'version-added' }> => e.type === 'version-added');
    const last = arrived.at(-1);
    if (last === undefined) return;
    const ref = { build: last.build, number: last.version.number };
    const message =
      arrived.length === 1
        ? [newBadge(), code(`${last.version.id}.litematic`), ` arrived in builds/${last.build}/`]
        : [newBadge(), `${arrived.length} new Versions: `, code(arrived.map((e) => e.version.id).join(', '))];
    this.toast.show(message, {
      duration: ARRIVAL_TOAST_MS,
      actions: [
        { label: 'Open in Viewer', primary: true, run: () => void this.openVersion(ref) },
        { label: 'Show in Builds', run: () => this.showBuild(ref.build, { version: ref.number }) },
      ],
    });
  }
}

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`index.html has no #${id}`);
  return element;
}
