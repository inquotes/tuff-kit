/**
 * Wires the window together: toolbar, drag-and-drop, keyboard shortcuts, game files, the content
 * seam, the Viewer, and the side panel (Block, Layers, Regions, Warnings). Each feature lives in
 * its own module; this file only connects them.
 */

import type { OpenedSchematic, StartupInfo, TuffkitApi } from '../preload/api.ts';
import { Viewer, type ProjectionKind, type View } from '../scene/index.ts';
import { buildContent, type BuiltContent, type GameFiles } from './content/buildContent.ts';
import type { Elements } from './dom.ts';
import { FlightControls } from './flight.ts';
import { loadGameFiles } from './gameFiles.ts';
import { Inspector } from './inspect.ts';
import { Modal } from './modal.ts';
import { SaveImageDialog } from './saveImage.ts';
import { showContentInfo, showGameFilesStatus, showWarningCount } from './statusBar.ts';
import { showAbout } from './about.ts';
import { viewOf, ViewsController, type ViewEntry } from './views.ts';
import { Visibility } from './visibility.ts';
import { renderWarnings, warningLines } from './warnings.ts';
import type { Toast } from './shared/toast.ts';

const DEFAULT_VIEW_KEY = 'built-in:iso-se';

export interface AppHooks {
  /** Main has answered `ready`; called before any Schematic can be shown. */
  onStartup?(startup: StartupInfo): void;
  /** A Schematic is now on screen (the frame has been drawn). */
  onShown?(content: BuiltContent, opened: Extract<OpenedSchematic, { ok: true }>): void;
  /** Opening or showing a Schematic failed. */
  onFailed?(message: string): void;
  /**
   * Whether the Viewer area is the one showing (the shell knows). Shortcuts that act on the view
   * only work while it is, and a dropped file that isn't a Schematic is left to the area showing.
   */
  viewerShown?(): boolean;
}

export class App {
  readonly viewer: Viewer;
  readonly views: ViewsController;
  readonly visibility: Visibility;
  readonly inspector: Inspector;
  readonly flight: FlightControls;
  readonly saveImage: SaveImageDialog;
  /** The one modal dialog, shared with the other areas. */
  readonly modal: Modal;
  private projection: ProjectionKind = 'perspective';
  /** The View applied to each newly opened Schematic: the last one chosen. */
  private viewKey = DEFAULT_VIEW_KEY;
  /** Settles once `start()` has asked main; a Schematic that arrives earlier waits for it. */
  readonly gameFiles: Promise<GameFiles>;
  private sourcePath: string | undefined;
  private setGameFiles: (files: Promise<GameFiles>) => void = () => {};
  private shown: BuiltContent | undefined;
  /** Increases with every open, so a slow earlier open can't replace a later one. */
  private openCount = 0;
  private loading = 0;
  private started = false;
  private viewProblems: readonly string[] = [];

  constructor(
    private readonly api: TuffkitApi,
    private readonly el: Elements,
    private readonly toast: Toast,
    private readonly hooks: AppHooks = {},
  ) {
    this.viewer = new Viewer(el.canvas);
    this.modal = new Modal(el.modal);
    this.gameFiles = new Promise((resolve) => {
      this.setGameFiles = resolve;
    });
    // Reported by `start()` and by each open; not an unhandled rejection.
    this.gameFiles.catch(() => {});

    this.views = new ViewsController(api, el.viewsGroup, el.viewsMenuButton, el.viewsMenu, this.modal, {
      apply: (entry) => this.applyEntry(entry),
      currentView: (name) => (this.shown === undefined ? undefined : this.viewer.currentView(name)),
      problems: (problems) => {
        this.viewProblems = problems;
        this.renderWarnings();
      },
    });
    this.visibility = new Visibility(el.sectionLayers, el.sectionRegions, el.layerBadge, {
      apply: (mask) => {
        this.shown?.remesh(mask);
        this.inspector.maskChanged();
        this.viewer.requestRender();
      },
    });
    this.inspector = new Inspector(this.viewer, el.sectionBlock, () => this.visibility.mask(), {
      cutAt: (y) => this.visibility.cutAt(y),
      onSelect: (selection) => {
        if (selection !== undefined) el.detailsBlock.open = true;
      },
    });
    this.saveImage = new SaveImageDialog(api, this.modal, {
      viewer: this.viewer,
      content: () => this.shown,
      source: () => this.sourcePath,
      fileBase: () => this.shown?.info.name ?? 'render',
      fittedView: () => {
        if (this.shown === undefined) return undefined;
        const { zoom: _zoom, target: _target, ...view } = this.viewer.currentView('fit');
        return view;
      },
      saved: (path) => this.showToast(`Saved ${path}`),
    });

    this.flight = new FlightControls(this.viewer, el, {
      enterPerspective: () => {
        this.views.closeMenu();
        this.setProjection('perspective');
      },
      failed: () => this.showToast('Could not capture the mouse. Click Fly to try again.'),
    });
    this.buildToolbar();
    this.listenForFiles();
    this.listenForKeys();
    this.listenForErrors();
    this.viewer.onCameraChange(() => {
      if (this.views.activeKey !== undefined) this.views.markActive(undefined);
    });
    el.noticeClose.addEventListener('click', () => this.hideNotice());
    el.panelButton.addEventListener('click', () => el.app.classList.toggle('panel-collapsed'));
    el.statusWarnings.addEventListener('click', () => this.openWarnings());
    api.onOpenSchematic((opened) => void this.show(opened));
    api.onGameFilesProgress((received, total) => {
      const amount = total === undefined ? `${(received / 1e6).toFixed(1)} MB` : `${Math.round((100 * received) / total)}%`;
      showGameFilesStatus(el, `Downloading game files… ${amount}`, false);
    });
    showContentInfo(el, undefined);
    this.renderWarnings();
  }

  /** Nothing pending: no load, re-mesh or preview in flight (for the dev harness). */
  get idle(): boolean {
    return this.started && this.loading === 0 && this.visibility.idle && this.saveImage.pendingPreviews === 0;
  }

  get hasStarted(): boolean {
    return this.started;
  }

  get content(): BuiltContent | undefined {
    return this.shown;
  }

  /** Tells main the window is listening; returns what main knows at startup. */
  async start(): Promise<StartupInfo> {
    showGameFilesStatus(this.el, 'Looking for game files…', false);
    const startup = await this.api.ready();
    this.hooks.onStartup?.(startup);
    const gameFiles = loadGameFiles(startup);
    this.setGameFiles(gameFiles);
    this.loading++;
    gameFiles
      .then(
        (files) => showGameFilesStatus(this.el, `Minecraft ${files.targetVersion}`, false, files.jar.path),
        (error: unknown) => {
          const message = errorMessage(error);
          showGameFilesStatus(this.el, `No game files for Minecraft ${startup.targetVersion}`, true, message);
          this.showNotice(`Minecraft ${startup.targetVersion} game files are missing, so Schematics can't be shown.\n${message}`);
        },
      )
      .finally(() => this.loading--);
    await this.views.refresh();
    this.views.markActive(this.viewKey);
    this.started = true;
    return startup;
  }

  private async show(opened: OpenedSchematic): Promise<void> {
    this.flight.stop();
    const ticket = ++this.openCount;
    if (!opened.ok) {
      this.fail(`Could not open ${opened.path}: ${opened.message}`);
      return;
    }
    this.hideNotice();
    this.el.busy.hidden = false;
    this.el.busy.textContent = `Loading ${opened.name}…`;
    this.loading++;
    try {
      let gameFiles: GameFiles;
      try {
        gameFiles = await this.gameFiles;
      } catch (error) {
        throw new Error(`Minecraft game files are missing: ${errorMessage(error)}`);
      }
      // Let "Loading…" paint before the (synchronous) parse and mesh.
      await new Promise((done) => setTimeout(done, 0));
      const content = await buildContent(opened.bytes, gameFiles, opened.name);
      if (ticket !== this.openCount) {
        content.dispose();
        return;
      }
      const previous = this.shown;
      this.viewer.setContent(content.object, content.bounds);
      this.shown = content;
      this.sourcePath = opened.path;
      // Everything about the previous Schematic goes: selection, mask, markers.
      this.inspector.show(content);
      this.visibility.show(content.volume);
      if (previous !== undefined) previous.dispose();
      this.el.app.classList.add('has-content');
      this.el.flyButton.disabled = false;
      showContentInfo(this.el, content.info);
      this.renderWarnings();
      // The View last chosen or saved; the default if it is gone.
      const entry = this.views.find(this.views.activeKey ?? this.viewKey) ?? this.views.find(DEFAULT_VIEW_KEY)!;
      this.applyEntry(entry);
      const drawStart = performance.now();
      this.viewer.renderNow();
      console.info(`tuff-kit: first frame (upload + draw) ${(performance.now() - drawStart).toFixed(1)} ms`);
      this.hooks.onShown?.(content, opened);
    } catch (error) {
      if (ticket === this.openCount) this.fail(`Could not show ${opened.name}: ${errorMessage(error)}`);
    } finally {
      this.loading--;
      if (ticket === this.openCount) this.el.busy.hidden = true;
    }
  }

  private fail(message: string): void {
    this.showNotice(message);
    this.hooks.onFailed?.(message);
  }

  /** Applies a View from the list; a saved View brings its own projection. */
  applyEntry(entry: ViewEntry): void {
    this.flight.stop();
    if (entry.kind === 'saved') this.projection = entry.saved.view.projection.kind;
    this.viewKey = entry.key;
    this.viewer.applyView(viewOf(entry, this.projection));
    this.markProjection();
    this.views.markActive(entry.key);
  }

  /** Applies a View object directly (dev harness, shot driver). */
  applyView(view: View): void {
    this.flight.stop();
    this.projection = view.projection.kind;
    this.viewer.applyView(view);
    this.markProjection();
    this.views.markActive(undefined);
  }

  private setProjection(kind: ProjectionKind): void {
    if (kind === this.projection) return;
    if (kind === 'orthographic') this.flight.stop();
    this.projection = kind;
    this.viewer.setProjection(kind);
    this.markProjection();
    const active = this.views.activeKey === undefined ? undefined : this.views.find(this.views.activeKey);
    // A built-in View stays itself in either projection; a saved one has its own.
    this.views.markActive(active?.kind === 'built-in' ? active.key : undefined);
  }

  private toggleInvisible(): void {
    const show = !this.inspector.invisibleShown;
    this.inspector.setShowInvisible(show);
    this.el.invisibleButton.setAttribute('aria-pressed', String(show));
    if (show && this.shown !== undefined) {
      const total = this.inspector.invisibleTotal;
      this.showToast(total === 0 ? 'This Schematic has no invisible blocks.' : `${total.toLocaleString('en')} invisible block${total === 1 ? '' : 's'} outlined`);
    }
  }

  private buildToolbar(): void {
    this.el.openButton.addEventListener('click', () => void this.api.showOpenDialog());
    for (const button of this.el.projectionGroup.querySelectorAll<HTMLButtonElement>('button[data-projection]')) {
      button.addEventListener('click', () => this.setProjection(button.dataset['projection'] as ProjectionKind));
    }
    this.el.invisibleButton.addEventListener('click', () => this.toggleInvisible());
    this.el.saveImageButton.addEventListener('click', () => this.saveImage.open());
    this.el.aboutButton.addEventListener('click', () => void showAbout(this.api, this.modal));
    this.markProjection();
  }

  private markProjection(): void {
    for (const button of this.el.projectionGroup.querySelectorAll<HTMLButtonElement>('button')) {
      button.setAttribute('aria-pressed', String(button.dataset['projection'] === this.projection));
    }
  }

  private renderWarnings(): void {
    const info = this.shown?.info;
    const extra = { viewProblems: this.viewProblems };
    renderWarnings(this.el.sectionWarnings, info?.report, info?.warnings ?? [], extra);
    showWarningCount(this.el, warningLines(info?.warnings ?? [], extra), info !== undefined);
  }

  private openWarnings(): void {
    this.el.app.classList.remove('panel-collapsed');
    this.el.detailsWarnings.open = true;
    this.el.detailsWarnings.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  /**
   * The Viewer's shortcuts. None of them acts while typing in a text field (another area's
   * search box or Feedback), and only Ctrl+O and F1 work while another area is showing: the
   * rest act on the view, which the owner can't see then.
   */
  private listenForKeys(): void {
    window.addEventListener('keydown', (event) => {
      if (this.modal.isOpen || event.defaultPrevented) return;
      const key = event.key;
      const ctrl = event.ctrlKey || event.metaKey;
      const target = event.target as HTMLElement | null;
      if (isTextEntry(target)) return;
      const inViewer = this.hooks.viewerShown?.() ?? true;
      if (inViewer && this.flight.keyDown(event)) {
        event.preventDefault();
        return;
      }
      const run = (action: () => void): void => {
        event.preventDefault();
        action();
      };

      if (ctrl && !event.altKey) {
        const lower = key.toLowerCase();
        if (lower === 'o' && !event.shiftKey) return run(() => void this.api.showOpenDialog());
        if (!inViewer) return;
        if (lower === 's' && event.shiftKey) return run(() => void this.views.saveCurrent());
        if (lower === 's') return run(() => this.saveImage.open());
        return;
      }
      if (key === 'F1') return run(() => void showAbout(this.api, this.modal));
      if (!inViewer) return;
      if (key === 'Escape') {
        if (this.views.menuOpen) return run(() => this.views.closeMenu());
        if (this.inspector.selected !== undefined) return run(() => this.inspector.select(undefined));
        return;
      }
      // A focused list (a Version selector) keeps its own arrow and page keys.
      if (target instanceof HTMLSelectElement) return;
      // The layer keys work everywhere in the Viewer except in text fields (a focused slider is fine).
      if (key === 'PageUp' || key === 'PageDown') {
        const delta = key === 'PageUp' ? 1 : -1;
        return run(() => (event.shiftKey ? this.visibility.stepBottom(delta) : this.visibility.stepTop(delta)));
      }
      if (key === 'Home' && target?.tagName !== 'INPUT') return run(() => this.visibility.reset());
      if (event.altKey) return;
      if (key === 'f' || key === 'F') {
        if (!event.repeat) run(() => this.flight.toggle());
        return;
      }
      if (/^[1-9]$/.test(key)) {
        const entry = this.views.list[Number(key) - 1];
        if (entry !== undefined) run(() => this.applyEntry(entry));
        return;
      }
      if (key === 'p' || key === 'P') return run(() => this.setProjection(this.projection === 'perspective' ? 'orthographic' : 'perspective'));
      if (key === 'i' || key === 'I') return run(() => this.toggleInvisible());
    });
  }

  private listenForErrors(): void {
    // Anything unexpected is shown in the window, never a silent blank.
    window.addEventListener('error', (event) => this.showNotice(`Something went wrong: ${event.message}`));
    window.addEventListener('unhandledrejection', (event) => {
      const reason: unknown = event.reason;
      this.showNotice(`Something went wrong: ${reason instanceof Error ? reason.message : String(reason)}`);
    });
  }

  /**
   * Dropping files: a `.litematic` dropped anywhere opens in the Viewer. Anything else is left to
   * the area showing: an area that takes a drop (Builds takes pictures) calls `preventDefault` in
   * its own `dragover`/`drop` listeners, which run before these. In the Viewer, any other file is
   * tried as a Schematic, as before (and says why it can't be opened).
   */
  private listenForFiles(): void {
    const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes('Files') ?? false;
    const inViewer = (): boolean => this.hooks.viewerShown?.() ?? true;
    let depth = 0;
    window.addEventListener('dragenter', (event) => {
      if (!hasFiles(event)) return;
      depth++;
      this.el.app.classList.add('dragging');
    });
    window.addEventListener('dragleave', (event) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) this.el.app.classList.remove('dragging');
    });
    window.addEventListener('dragover', (event) => {
      const claimed = event.defaultPrevented;
      // Without this the drop would navigate the window to the file.
      event.preventDefault();
      if (!claimed && event.dataTransfer) event.dataTransfer.dropEffect = hasFiles(event) ? 'copy' : 'none';
    });
    window.addEventListener('drop', (event) => {
      const claimed = event.defaultPrevented;
      event.preventDefault();
      depth = 0;
      this.el.app.classList.remove('dragging');
      if (claimed) return;
      const files = [...(event.dataTransfer?.files ?? [])];
      const file = files.find((f) => isSchematicName(f.name)) ?? (inViewer() ? files[0] : undefined);
      if (file === undefined) return;
      const path = this.api.pathForFile(file);
      if (path === '') this.showNotice(`${file.name} is not a file on disk`);
      else void this.api.openPath(path);
    });
  }

  private showNotice(message: string): void {
    this.el.noticeText.textContent = message;
    this.el.notice.hidden = false;
  }

  private hideNotice(): void {
    this.el.notice.hidden = true;
  }

  private showToast(message: string): void {
    this.toast.show(message, { duration: 3500 });
  }
}

/** A field that takes typed text: shortcuts must leave its keys alone. */
function isTextEntry(target: HTMLElement | null): boolean {
  if (target === null) return false;
  if (target instanceof HTMLInputElement) return !['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file'].includes(target.type);
  return target instanceof HTMLTextAreaElement || target.isContentEditable;
}

function isSchematicName(name: string): boolean {
  return name.toLowerCase().endsWith('.litematic');
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
