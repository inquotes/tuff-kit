/**
 * The API the preload script exposes on `window.tuffkit`, and the messages main and
 * the window exchange. Types only: imported by main, preload and the UI.
 */

import type { ClientJar } from '../core/types';
import type { SkinRequest, SkinResponse } from '../core/builtin/headSkin';
import type { View } from '../scene/view';

/** Where the window finds the client jar's bytes, or why there are none. */
export type GameFilesStatus =
  | { readonly ok: true; readonly jar: ClientJar; /** `fetch` this for the jar's bytes. */ readonly url: string }
  | { readonly ok: false; readonly message: string };

/** A dev screenshot request (`pnpm shot`): Render one View once the Schematic is shown, then hand back the PNG. */
export interface ShotRequest {
  /** Name of a built-in View; `undefined` means the default View. */
  readonly view: string | undefined;
  /** Exact output size in pixels; `undefined` lets the View's aspect (or a default) decide. */
  readonly width: number | undefined;
  readonly height: number | undefined;
  readonly transparent: boolean;
}

export interface StartupInfo {
  readonly targetVersion: string;
  readonly gameFiles: GameFilesStatus;
  /** Set only when the app was started by the screenshot harness. */
  readonly shot: ShotRequest | null;
  /** True when a dev script drives the window (`pnpm ui-shot`): the window exposes `window.tuffkitDebug`. */
  readonly harness?: boolean;
}

/** A View saved as a file. */
export interface SavedViewEntry {
  readonly view: View;
  /** File name inside the views folder (`courtyard.json`); identifies the View for rename and delete. */
  readonly file: string;
  /** Bundled with the app: can be applied but not renamed or deleted. */
  readonly readOnly: boolean;
}

export interface ViewListing {
  /** The folder saved Views go to. */
  readonly dir: string;
  readonly views: readonly SavedViewEntry[];
  /** Files that could not be read, one line each. */
  readonly problems: readonly string[];
}

export type ViewSaveResult =
  | { readonly ok: true; readonly file: string }
  | { readonly ok: false; readonly reason: 'exists' | 'invalid' | 'io'; readonly message: string };

export type SaveImageResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly canceled: true }
  | { readonly ok: false; readonly canceled: false; readonly message: string };

/** What the About box shows. */
export interface AppInfo {
  readonly name: string;
  readonly version: string;
  readonly targetVersion: string;
  /** Where the client jar was found, if it was. */
  readonly jar: ClientJar | undefined;
  /** Why there is no jar. */
  readonly jarProblem: string | undefined;
  /** The third-party notices, as bundled at build time. */
  readonly notices: string;
  readonly viewsDir: string;
}

/** The result of opening a Schematic, whichever way it was opened. */
export type OpenedSchematic =
  | { readonly ok: true; readonly path: string; readonly name: string; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly path: string; readonly message: string };

export interface TuffkitApi {
  /** Call once the window is listening; resolves when the client jar has been looked for. */
  ready(): Promise<StartupInfo>;
  /** Shows the Open dialog; a chosen file arrives through `onOpenSchematic`. */
  showOpenDialog(): Promise<void>;
  /** Opens a file by path; the result arrives through `onOpenSchematic`. */
  openPath(path: string): Promise<void>;
  /** The file-system path of a dropped `File`. Empty when it has none. */
  pathForFile(file: File): string;
  /** Returns a function that stops listening. */
  onOpenSchematic(listener: (schematic: OpenedSchematic) => void): () => void;
  /** Download progress while main fetches the client jar. */
  onGameFilesProgress(listener: (received: number, total: number | undefined) => void): () => void;
  /** Screenshot harness only: hands the finished PNG to main, which writes it and quits. */
  submitShot(png: Uint8Array): Promise<void>;
  /** Screenshot harness only: main prints the message and quits with an error. */
  failShot(message: string): Promise<void>;
  /** A player-head skin, from main's disk cache or Mojang; undefined when there is none or it fails. */
  fetchSkin(request: SkinRequest): Promise<SkinResponse | undefined>;
  /** The saved Views (and bundled defaults) in the views folder. */
  listViews(): Promise<ViewListing>;
  /** Saves a View as a file named after it; `replace` overwrites one with the same file name. */
  saveView(view: View, replace: boolean): Promise<ViewSaveResult>;
  renameView(file: string, name: string, replace: boolean): Promise<ViewSaveResult>;
  deleteView(file: string): Promise<{ ok: boolean; message?: string }>;
  /** Asks where to save (native dialog) and writes the PNG there. */
  saveImage(png: Uint8Array, suggestedName: string): Promise<SaveImageResult>;
  appInfo(): Promise<AppInfo>;
}

/** IPC channel names, shared by main and preload. */
export const Channel = {
  ready: 'tuffkit:ready',
  showOpenDialog: 'tuffkit:show-open-dialog',
  openPath: 'tuffkit:open-path',
  openSchematic: 'tuffkit:open-schematic',
  gameFilesProgress: 'tuffkit:game-files-progress',
  submitShot: 'tuffkit:submit-shot',
  failShot: 'tuffkit:fail-shot',
  fetchSkin: 'tuffkit:fetch-skin',
  listViews: 'tuffkit:list-views',
  saveView: 'tuffkit:save-view',
  renameView: 'tuffkit:rename-view',
  deleteView: 'tuffkit:delete-view',
  saveImage: 'tuffkit:save-image',
  appInfo: 'tuffkit:app-info',
} as const;
