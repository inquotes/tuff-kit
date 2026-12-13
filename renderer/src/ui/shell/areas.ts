/**
 * The seam between the shell and the areas it shows (Palettes, Builds, Viewer, Studio). Types only.
 *
 * An area is mounted once, into its own element, with an `AreaContext`, and stays mounted: it is
 * hidden and shown, never torn down, so whatever the owner was doing there is still there on return.
 * An area never imports another area. To send the owner somewhere else it calls `nav`; a request
 * that belongs to another area (`showBuild`, `showPalette`, `newBuild`) reaches that area as a plain
 * typed request (`BuildsRequest`, `PalettesRequest`) through its `request` method.
 */

import type { TuffkitApi, VersionRef } from '../../preload/api.ts';
import type { Modal } from '../modal.ts';
import type { Toast } from '../shared/toast.ts';
import type { WorkspaceStore } from '../workspace/store.ts';

export type AreaName = 'palettes' | 'builds' | 'viewer' | 'studio';

export const AREA_NAMES: readonly AreaName[] = ['palettes', 'builds', 'viewer', 'studio'];

/** What Palettes is asked to do. */
export type PalettesRequest =
  /** Show this Palette (open it for editing). */
  { readonly kind: 'show-palette'; readonly palette: string };

/** What Builds is asked to do. */
export type BuildsRequest =
  /**
   * Show this Build; with `version`, select that Version (which marks it seen). `focus: 'feedback'`
   * puts the cursor in that Version's Feedback box ("Feedback →" in the Viewer).
   */
  | { readonly kind: 'show-build'; readonly build: string; readonly version?: number; readonly focus?: 'feedback' }
  /** Start a new Build (an empty Brief form), with this Palette chosen when given. */
  | { readonly kind: 'new-build'; readonly palette?: string };

export interface Navigation {
  /** The area showing now. */
  readonly area: AreaName;
  showArea(area: AreaName): void;
  /**
   * Opens a Version in the Viewer and shows the Viewer (it is then marked seen). Resolves false,
   * after telling the owner why in a toast, when it can't be opened (gone, still being written).
   */
  openVersion(ref: VersionRef): Promise<boolean>;
  openStudio(ref: VersionRef): void;
  /** Shows Palettes with this Palette open. */
  showPalette(palette: string): void;
  /** Shows Builds with a new Brief, using this Palette when given. */
  newBuild(options?: { readonly palette?: string }): void;
  /** Shows a Build (and one of its Versions) in Builds. */
  showBuild(build: string, options?: { readonly version?: number; readonly focus?: 'feedback' }): void;
  /** Opens the Settings dialog (the Workspace folder). */
  openSettings(): void;
}

/** Everything an area gets from the shell. */
export interface AreaContext {
  /** The preload API (`window.tuffkit`): reads and writes go through it. */
  readonly api: TuffkitApi;
  /** The Workspace as last read, the Family listing, and which Versions are new. */
  readonly store: WorkspaceStore;
  readonly nav: Navigation;
  readonly toast: Toast;
  /** The one modal dialog (confirm, prompt, message, or any body with `open`). */
  readonly modal: Modal;
}

/** What an area hands back when mounted. Every member but `request` is optional. */
export interface AreaHandle<Request = never> {
  /** A navigation request for this area. The shell shows the area right after calling it. */
  request(request: Request): void;
  /** The area is now showing (after `request`, when there was one). */
  shown?(): void;
  /** The area was hidden (another area is showing). */
  hidden?(): void;
  /** False while the area has work in flight (reads, saves); the UI harness waits for true. */
  idle?(): boolean;
}

/**
 * An area's entry point: builds the area inside `root` (an empty element that fills the window
 * right of the rail, and is only visible while the Workspace is usable) and returns its handle.
 */
export type MountArea<Request> = (root: HTMLElement, context: AreaContext) => AreaHandle<Request>;
