/**
 * The API the preload script exposes on `window.tuffkit`, and the messages main and
 * the window exchange. Types only: imported by main, preload and the UI.
 */

import type { ClientJar } from '../core/types.ts';
import type { VersionValidation } from '../core/validation.ts';
import type { PhotoExport, SavedPhoto } from '../core/photo.ts';
import type { SkinRequest, SkinResponse } from '../core/builtin/headSkin.ts';
import type { View } from '../scene/view.ts';
import type { Shape } from '../core/catalog/types.ts';
import type { Brief } from '../core/workspace/brief.ts';
import type { GalleryEdits, GalleryState } from '../node/publication/gallery.ts';
import type { Draft } from '../node/publication/source.ts';
import type { Review } from '../node/publication/review.ts';
import type { DefaultCredit } from '../node/publication/guidance.ts';

export interface AISettings {configured:boolean; automatic:boolean}
export type AISettingsAction = {kind:'status'|'remove'} | {kind:'save';key:string} | {kind:'automatic';enabled:boolean};

export type PublicationAction =
  | { kind:'ai'|'planAI'|'discardAI'|'applyAI'|'interiors'; token:string }
  | { kind: 'prepare'; switchFrom?: number; chooseJar?: boolean }
  | { kind: 'shoot'; token: string; scene: import('../node/publication/prepare.ts').Scene }
  | { kind: 'status' | 'review' | 'prompt' | 'folder' | 'gallery' | 'export' }
  | { kind: 'photos'; edits: GalleryEdits }
  | { kind: 'suggestMaterials'; token: string }
  | { kind: 'correct'; field: 'writing'|'materials'; token: string; value: unknown }
  | { kind: 'approve'; token: string; checked: string[] };

export interface PublicationResult {
  clientNeeded?: string;
  canceled?: boolean;
  ai?: AISettings;
  proposal?: Omit<import('../node/publication/editor.ts').Proposal,'art'> & {views?:Record<string,{image:string;alt:string}>};
  draft?: Draft;
  review?: Review;
  gallery?: GalleryState;
  images?: Record<string,string>;
  message?: string;
}

/** Where the window finds the client jar's bytes, or why there are none. */
export type GameFilesStatus =
  | { readonly ok: true; readonly jar: ClientJar; /** `fetch` this for the jar's bytes. */ readonly url: string }
  | { readonly ok: false; readonly message: string };

/**
 * A headless Render request (`pnpm shot`, `tuff-kit render`): once the Schematic is shown, Render
 * each View in order or encode one Studio orbit.
 */
export interface ShotRequest {
  /** JSON selection and View for a transparent illustration. */
  readonly cutaway?: string;
  readonly orbit?: import('../core/orbit.ts').Orbit | undefined;
  readonly studio?: { jobs: SavedPhoto[]; library: { name: string; bytes: Uint8Array }[] } | undefined;
  readonly meadow?: boolean;
  /** Names of built-in or saved Views, one per Render; `undefined` means the default View. */
  readonly views: readonly (string | undefined)[];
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

/** What the window asks first, to choose the area it starts in. Answered at once (unlike `ready`). */
export interface LaunchInfo {
  /** A Schematic was given on the command line and is being opened. */
  readonly opensSchematic: boolean;
  /** A harness drives the window (`--shot`, `--render`, `pnpm ui-shot`). */
  readonly scripted: boolean;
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
  | {
      readonly ok: true;
      readonly path: string;
      readonly name: string;
      readonly bytes: Uint8Array;
      /** Set when the file is a Version of a Build in the current Workspace, however it was opened. */
      readonly version?: VersionRef;
    }
  | { readonly ok: false; readonly path: string; readonly message: string };

// ---------------------------------------------------------------------------
// Workspace (terms as in /GLOSSARY.md; files as in the spec's "Workspace and Build folder")
// ---------------------------------------------------------------------------

/** Names a Version: Build name and number (`cottage`, 2 is `cottage_v002`). */
export interface VersionRef {
  readonly build: string;
  readonly number: number;
}
export type TerrainAction =
  | { kind: 'read'; name: string }
  | { kind: 'save'; name: string; bytes: Uint8Array }
  | { kind: 'import'; name: string; ground: number }
  | { kind: 'world'; name: string; x: number; y: number; z: number };

export interface WorkspaceVersionRef extends VersionRef {
  readonly workspace: string;
}
export type StudioRef = WorkspaceVersionRef;

export type BuildkitLink =
  | { readonly state: 'linked'; readonly target: string }
  /**
   * Build scripts in this Workspace can't import buildkit yet. `fix` is the command that links
   * it, run in the tuff-kit checkout; `setUpWorkspace` runs it when the app runs from a checkout.
   */
  | { readonly state: 'missing'; readonly fix: string }
  | { readonly state: 'broken'; readonly target: string; readonly fix: string };

export type WorkspaceStatus =
  /** No Workspace chosen yet. */
  | { readonly state: 'unset' }
  /** The chosen folder is gone (or is a file, or can't be read); it is still remembered and watched for. */
  | { readonly state: 'missing'; readonly dir: string; readonly message: string }
  /** The folder exists but holds no Workspace: offer `setUpWorkspace`. `empty`: nothing at all in it. */
  | { readonly state: 'not-a-workspace'; readonly dir: string; readonly empty: boolean; readonly canLinkBuildkit: boolean }
  | { readonly state: 'ready'; readonly dir: string; readonly buildkit: BuildkitLink; readonly canLinkBuildkit: boolean };

export type WorkspaceSetUpResult =
  | { readonly ok: true; readonly status: WorkspaceStatus }
  | { readonly ok: false; readonly message: string };

export type PromptKind = 'start' | 'revise' | 'fresh';

export interface WorkspaceVersion {
  readonly number: number;
  /** `cottage_v001`. */
  readonly id: string;
  /** Absolute path of the Schematic (for showing; open it with `openVersion`). */
  readonly schematic: string;
  /** When the Schematic was written, ms since 1970 (the Run's hand-back time). */
  readonly modified: number;
  readonly hasNotes: boolean;
  readonly hasFeedback: boolean;
}

export type WorkspaceBrief = Brief;

export interface WorkspaceBuild {
  readonly name: string;
  /** Absolute path of the Build folder. */
  readonly dir: string;
  /** When the Build folder was made, ms since 1970 (its brief.md's time where the system keeps no birth time). */
  readonly created: number;
  /** Undefined when brief.md is missing or malformed; `briefProblem` says why. */
  readonly brief: WorkspaceBrief | undefined;
  readonly briefProblem: string | undefined;
  readonly hasBuildScript: boolean;
  /** Complete Versions, oldest first. A Schematic still being written is never here. */
  readonly versions: readonly WorkspaceVersion[];
  /** Numbers of Versions whose Schematic is still being written (or never finished: see `problems`). */
  readonly writing: readonly number[];
  readonly nextVersion: number;
  /** What Copy prompt gives when no kind is asked for: start until there is a Version, then revise. */
  readonly defaultPromptKind: 'start' | 'revise';
}

export interface WorkspacePalette {
  readonly name: string;
  readonly version: string;
  /** Family ids in the order picked. */
  readonly families: readonly string[];
  readonly strict: boolean;
}

export interface WorkspaceProblem {
  /** Absolute path of the file or folder. */
  readonly file: string;
  readonly message: string;
  /** The Build it belongs to, when it does (a malformed Brief shows here and as the Build's `briefProblem`). */
  readonly build?: string;
}

export interface WorkspaceSnapshot {
  readonly dir: string;
  /** Palettes that could be read, by name. */
  readonly palettes: readonly WorkspacePalette[];
  /** Builds by name. */
  readonly builds: readonly WorkspaceBuild[];
  readonly problems: readonly WorkspaceProblem[];
}

export type WorkspaceRead =
  | { readonly ok: true; readonly workspace: WorkspaceSnapshot }
  /** No Workspace to read: the status says why. */
  | { readonly ok: false; readonly status: WorkspaceStatus };

export interface PaletteInput {
  /** Also the file name; see `nameProblem` in src/core/workspace (the UI can check names itself). */
  readonly name: string;
  readonly families: readonly string[];
  readonly strict: boolean;
}

export type PaletteSaveResult =
  | { readonly ok: true; readonly palette: WorkspacePalette; /** Absolute path of `palettes/<name>.yaml`. */ readonly file: string }
  | { readonly ok: false; readonly reason: 'exists' | 'invalid' | 'no-workspace' | 'io'; readonly message: string };

export type PaletteRead =
  | { readonly ok: true; readonly palette: WorkspacePalette }
  | { readonly ok: false; readonly message: string };

/** What the Brief form hands over: the Brief's fields, plus pictures to copy into `refs/`. */
export interface BriefInput extends WorkspaceBrief {
  /** References to keep, as the Brief writes them (`refs/front.png`). Dropped ones stay on disk. */
  readonly references: readonly string[];
  /** Pictures to copy in and add: absolute paths from `chooseReferencePictures` or a dropped file's `pathForFile`. */
  readonly addPictures?: readonly string[];
}

export type BuildSaveResult =
  | { readonly ok: true; readonly build: string; readonly dir: string; readonly brief: WorkspaceBrief }
  | {
      readonly ok: false;
      /** exists: createBuild with a taken name. missing: updateBrief of a Build that isn't there. */
      readonly reason: 'exists' | 'missing' | 'invalid' | 'no-workspace' | 'io';
      readonly message: string;
    };

export type TextRead =
  /** `text` is undefined when the file doesn't exist (yet). */
  | { readonly ok: true; readonly text: string | undefined }
  | { readonly ok: false; readonly message: string };

export type WorkspaceWriteResult =
  | { readonly ok: true; /** Absolute path written. */ readonly file: string }
  | { readonly ok: false; readonly message: string };

export type PictureRead =
  | { readonly ok: true; readonly bytes: Uint8Array; /** Media type, `image/png`. */ readonly type: string }
  | { readonly ok: false; readonly message: string };

export type PromptResult =
  | { readonly ok: true; readonly line: string; /** The kind given: a Build with no Version always gets start. */ readonly kind: PromptKind }
  | { readonly ok: false; readonly message: string };

export type OpenVersionResult = { readonly ok: true } | { readonly ok: false; readonly message: string };

/** One block of a Family, for the picker. */
export interface FamilyMember {
  /** `minecraft:spruce_stairs`. */
  readonly id: string;
  /** `Spruce Stairs`. */
  readonly name: string;
  /** `#rrggbb`. */
  readonly color: string;
  readonly shape: Shape;
  /** CIELAB L*, 0–100. */
  readonly value: number;
}

/** A Family as the picker needs it (the catalog's look numbers, its shapes, its members). */
export interface FamilyEntry {
  /** As written in Palettes: `dark_oak`. */
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly value: number;
  readonly hue: number;
  readonly chroma: number;
  readonly valueRange: readonly [number, number];
  /** Shapes it has, in the catalog's order. */
  readonly shapes: readonly Shape[];
  /** Darkest first. */
  readonly members: readonly FamilyMember[];
}

export type FamilyListing =
  | {
      readonly ok: true;
      /** Target version the catalog is for. */
      readonly version: string;
      /** By id. */
      readonly families: readonly FamilyEntry[];
      /** Family ids sorted by hue (greys last, dark to light), as `familiesByHue` does. */
      readonly byHue: readonly string[];
      /** Family ids sorted dark to light. */
      readonly byValue: readonly string[];
    }
  | { readonly ok: false; readonly message: string };

export type FileChange = 'added' | 'changed' | 'removed';

/**
 * One thing that changed in the Workspace. `byApp` is true when the change is this app's own
 * write (so a Feedback box that saves as you type can ignore its echo).
 */
export type WorkspaceEvent =
  /** Status changed (chosen, gone, back, replaced, set up): read everything again. */
  | { readonly type: 'status'; readonly status: WorkspaceStatus }
  | { readonly type: 'palette'; readonly name: string; readonly change: FileChange; readonly byApp: boolean }
  /** A Build folder appeared or went; read the Workspace again for an added one. */
  | { readonly type: 'build'; readonly build: string; readonly change: 'added' | 'removed' }
  | { readonly type: 'brief'; readonly build: string; readonly change: FileChange; readonly byApp: boolean }
  | { readonly type: 'build-script'; readonly build: string; readonly change: FileChange }
  /** A Version's Schematic was seen but isn't complete yet (a Run is writing it). Once per Version. */
  | { readonly type: 'version-writing'; readonly build: string; readonly number: number }
  /** A new Version arrived: its Schematic is complete. Open it with `openVersion(build, version.number)`. */
  | { readonly type: 'version-added'; readonly build: string; readonly version: WorkspaceVersion }
  | { readonly type: 'version-updated'; readonly build: string; readonly number: number }
  | { readonly type: 'version-removed'; readonly build: string; readonly number: number }
  | { readonly type: 'notes'; readonly build: string; readonly number: number; readonly change: FileChange }
  | { readonly type: 'feedback'; readonly build: string; readonly number: number; readonly change: FileChange; readonly byApp: boolean };

/** Changes that happened close together, in one message. */
export interface WorkspaceChange {
  /** The Workspace they happened in. */
  readonly dir: string;
  readonly events: readonly WorkspaceEvent[];
}

export interface TuffkitApi {
  terrainCache(id: string, entry?: { key: string; bytes: Uint8Array }): Promise<{ key: string; bytes: Uint8Array }[]>;
  /** Call once the window is listening; resolves when the client jar has been looked for. */
  ready(): Promise<StartupInfo>;
  /** How the app was started; answers at once. */
  launchInfo(): Promise<LaunchInfo>;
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
  /** Headless exports only. Main writes each requested PNG or MP4 and quits after the last file. */
  submitShot(index: number, bytes: Uint8Array): Promise<void>;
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
  saveImage(png: Uint8Array, suggestedName: string, source?: string): Promise<SaveImageResult>;
  publication(ref: VersionRef, action: PublicationAction): Promise<PublicationResult>;
  releaseSettings(action:AISettingsAction):Promise<AISettings>;
  /** Omit the argument to read this profile's default. Pass null to clear it. */
  releaseCredit(value?:DefaultCredit|null):Promise<DefaultCredit|undefined>;
  studioLoad(ref: StudioRef): Promise<{
    bytes: Uint8Array; name: string; photos: SavedPhoto[]; warnings: string[]; landscapes: string[];
    orbitLocation?: SavedPhoto['settings']['landscape'];
    gameFiles?: {targetVersion:string; jarBytes:Uint8Array; jar:ClientJar; clientHash:string};
  }>;
  studioTerrain(ref: StudioRef, action: TerrainAction): Promise<{ name: string; bytes: Uint8Array } | undefined>;
  studioSave(ref: StudioRef, photo: SavedPhoto, replace: boolean): Promise<void>;
  studioExport(ref: StudioRef, output: PhotoExport, png: Uint8Array): Promise<string>;
  studioOrbit(ref: StudioRef, orbit: import('../core/orbit.ts').Orbit, mp4: Uint8Array): Promise<string>;
  studioFolder(ref: StudioRef): Promise<void>;
  appInfo(): Promise<AppInfo>;

  // --- Workspace setting ---
  getWorkspace(): Promise<WorkspaceStatus>;
  /** Shows the native folder dialog and makes the chosen folder the Workspace. Undefined when canceled. */
  chooseWorkspace(): Promise<WorkspaceStatus | undefined>;
  /** Makes `dir` (an absolute path, e.g. typed or dropped) the Workspace, whatever is there; remembered between launches. */
  setWorkspace(dir: string): Promise<WorkspaceStatus>;
  /**
   * Sets up the current folder as a Workspace (`palettes/`, `builds/`) or brings it up to date.
   * Run from a checkout, also writes package.json and links buildkit; a packaged app can't (see `canLinkBuildkit`).
   */
  setUpWorkspace(): Promise<WorkspaceSetUpResult>;
  /** Changes in the Workspace, a few at a time. Returns a function that stops listening. */
  onWorkspaceChange(listener: (change: WorkspaceChange) => void): () => void;

  // --- Reading ---
  /** Palettes, Builds (Brief, Versions in order, notes and Feedback flags) and problems. Never throws over a bad file. */
  readWorkspace(): Promise<WorkspaceRead>;
  /** Every Family of the Target version for the picker; loaded once, then cached. */
  listFamilies(): Promise<FamilyListing>;

  // --- Palettes ---
  readPalette(name: string): Promise<PaletteRead>;
  /** Writes `palettes/<name>.yaml` for the Target version; `replace` overwrites a Palette of that name. */
  savePalette(palette: PaletteInput, replace: boolean): Promise<PaletteSaveResult>;

  // --- Builds ---
  /** Makes `builds/<name>/` with brief.md and the pictures copied into refs/. Refuses a taken name. */
  createBuild(brief: BriefInput): Promise<BuildSaveResult>;
  /** Rewrites an existing Build's brief.md (its name can't change); Versions are kept. */
  updateBrief(brief: BriefInput): Promise<BuildSaveResult>;
  /** Native dialog for reference pictures; absolute paths to pass as `addPictures`. Empty when canceled. */
  chooseReferencePictures(): Promise<string[]>;
  /** A reference picture's bytes (`refs/front.png`), e.g. for a thumbnail via a Blob URL. */
  readReference(build: string, reference: string): Promise<PictureRead>;

  // --- Versions ---
  readNotes(build: string, version: number): Promise<TextRead>;
  readFeedback(build: string, version: number): Promise<TextRead>;
  /** Writes `<build>_vNNN.feedback.md`; the Version must exist. */
  writeFeedback(build: string, version: number, text: string): Promise<WorkspaceWriteResult>;
  /** Opens a complete Version in the Viewer; it arrives through `onOpenSchematic` like any opened file. */
  openVersion(build: string, version: number): Promise<OpenVersionResult>;
  readValidation(ref: WorkspaceVersionRef): Promise<VersionValidation>;
  /** Undefined when the owner cancels a file picker. */
  retestVersion(ref: WorkspaceVersionRef): Promise<VersionValidation | undefined>;
  openValidationEvidence(ref: WorkspaceVersionRef, started: string): Promise<void>;

  // --- Copy prompt ---
  /** The prompt line for a Build; `kind` defaults to the Build's `defaultPromptKind`. */
  getPrompt(build: string, kind?: PromptKind): Promise<PromptResult>;
  /** The same line, also put on the clipboard. */
  copyPrompt(build: string, kind?: PromptKind): Promise<PromptResult>;

  // --- Thumbnails ---
  /** A small Render of a complete Version (PNG), made in the background and cached; may take seconds the first time. */
  readThumbnail(build: string, version: number): Promise<PictureRead>;
}

/** IPC channel names, shared by main and preload. */
export const Channel = {
  ready: 'tuffkit:ready',
  launchInfo: 'tuffkit:launch-info',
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
  studioLoad: 'tuffkit:studio-load',
  publication: 'tuffkit:publication',
  releaseSettings: 'tuffkit:release-settings',
  releaseCredit: 'tuffkit:release-credit',
  terrainCache: 'tuffkit:terrain-cache',
  studioTerrain: 'tuffkit:studio-terrain',
  studioSave: 'tuffkit:studio-save',
  studioExport: 'tuffkit:studio-export',
  studioOrbit: 'tuffkit:studio-orbit',
  studioFolder: 'tuffkit:studio-folder',
  appInfo: 'tuffkit:app-info',
  getWorkspace: 'tuffkit:get-workspace',
  chooseWorkspace: 'tuffkit:choose-workspace',
  setWorkspace: 'tuffkit:set-workspace',
  setUpWorkspace: 'tuffkit:set-up-workspace',
  workspaceChange: 'tuffkit:workspace-change',
  readWorkspace: 'tuffkit:read-workspace',
  listFamilies: 'tuffkit:list-families',
  readPalette: 'tuffkit:read-palette',
  savePalette: 'tuffkit:save-palette',
  createBuild: 'tuffkit:create-build',
  updateBrief: 'tuffkit:update-brief',
  chooseReferencePictures: 'tuffkit:choose-reference-pictures',
  readReference: 'tuffkit:read-reference',
  readNotes: 'tuffkit:read-notes',
  readFeedback: 'tuffkit:read-feedback',
  writeFeedback: 'tuffkit:write-feedback',
  openVersion: 'tuffkit:open-version',
  validation: 'tuffkit:validation',
  getPrompt: 'tuffkit:get-prompt',
  copyPrompt: 'tuffkit:copy-prompt',
  readThumbnail: 'tuffkit:read-thumbnail',
} as const;
