/**
 * Wires the window together: toolbar, drag-and-drop, keyboard shortcuts, game files, the content
 * seam, the Viewer, and the side panel (Block, Layers, Regions, Warnings). Each feature lives in
 * its own module; this file only connects them.
 */

import type { OpenedSchematic, StartupInfo, TuffkitApi } from '../preload/api.ts';
import { Viewer, type ProjectionKind, type View } from '../scene/index.ts';
import { buildContent, type BuiltContent, type GameFiles } from './content/buildContent.ts';
import { h, type Elements } from './dom.ts';
import { loadGameFiles } from './gameFiles.ts';
import { Inspector } from './inspect.ts';
import { Modal } from './modal.ts';
import { SaveImageDialog } from './saveImage.ts';
import { showContentInfo, showGameFilesStatus, showWarningCount } from './statusBar.ts';
import { showAbout } from './about.ts';
import { viewOf, ViewsController, type ViewEntry } from './views.ts';
import { Visibility } from './visibility.ts';
import { renderWarnings, warningLines } from './warnings.ts';

const DEFAULT_VIEW_KEY = 'built-in:iso-se';

export interface AppHooks {
  /** Main has answered `ready`; called before any Schematic can be shown. */
  onStartup?(startup: StartupInfo): void;
  /** A Schematic is now on screen (the frame has been drawn). */
  onShown?(content: BuiltContent): void;
  /** Opening or showing a Schematic failed. */
  onFailed?(message: string): void;
}

export class App {
  readonly viewer: Viewer;
  readonly views: ViewsController;
  readonly visibility: Visibility;
  readonly inspector: Inspector;
  readonly saveImage: SaveImageDialog;
  private readonly modal: Modal;
  private projection: ProjectionKind = 'perspective';
  /** The View applied to each newly opened Schematic: the last one chosen. */
  private viewKey = DEFAULT_VIEW_KEY;
  /** Settles once `start()` has asked main; a Schematic that arrives earlier waits for it. */
  private readonly gameFiles: Promise<GameFiles>;
  private setGameFiles: (files: Promise<GameFiles>) => void = () => {};
  private shown: BuiltContent | undefined;
  /** Increases with every open, so a slow earlier open can't replace a later one. */
  private openCount = 0;
  private loading = 0;
  private started = false;
  private viewProblems: readonly string[] = [];
  private toastTimer: number | undefined;
  private readonly toast = h('div', { class: 'toast', role: 'status', hidden: true });

  constructor(
    private readonly api: TuffkitApi,
    private readonly el: Elements,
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
      fileBase: () => this.shown?.info.name ?? 'render',
      fittedView: () => {
        if (this.shown === undefined) return undefined;
        const { zoom: _zoom, target: _target, ...view } = this.viewer.currentView('fit');
        return view;
      },
      saved: (path) => this.showToast(`Saved ${path}`),
    });
    el.viewport.append(this.toast);

    this.buildToolbar();
    this.listenForFiles();
    this.listenForKeys();
    this.listenForErrors();
    this.viewer.onCameraChange(() => this.views.markActive(undefined));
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
      // Everything about the previous Schematic goes: selection, mask, markers.
      this.inspector.show(content);
      this.visibility.show(content.volume);
      if (previous !== undefined) previous.dispose();
      this.el.app.classList.add('has-content');
      showContentInfo(this.el, content.info);
      this.renderWarnings();
      // The View last chosen or saved; the default if it is gone.
      const entry = this.views.find(this.views.activeKey ?? this.viewKey) ?? this.views.find(DEFAULT_VIEW_KEY)!;
      this.applyEntry(entry);
      const drawStart = performance.now();
      this.viewer.renderNow();
      console.info(`tuff-kit: first frame (upload + draw) ${(performance.now() - drawStart).toFixed(1)} ms`);
      this.hooks.onShown?.(content);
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
    if (entry.kind === 'saved') this.projection = entry.saved.view.projection.kind;
    this.viewKey = entry.key;
    this.viewer.applyView(viewOf(entry, this.projection));
    this.markProjection();
    this.views.markActive(entry.key);
  }

  /** Applies a View object directly (dev harness, shot driver). */
  applyView(view: View): void {
    this.projection = view.projection.kind;
    this.viewer.applyView(view);
    this.markProjection();
    this.views.markActive(undefined);
  }

  private setProjection(kind: ProjectionKind): void {
    if (kind === this.projection) return;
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

  private listenForKeys(): void {
    window.addEventListener('keydown', (event) => {
      if (this.modal.isOpen || event.defaultPrevented) return;
      const key = event.key;
      const ctrl = event.ctrlKey || event.metaKey;
      const target = event.target as HTMLElement | null;
      const typing = target instanceof HTMLInputElement ? !['checkbox', 'radio', 'range', 'button'].includes(target.type) : target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
      const run = (action: () => void): void => {
        event.preventDefault();
        action();
      };

      if (ctrl && !event.altKey) {
        const lower = key.toLowerCase();
        if (lower === 'o' && !event.shiftKey) return run(() => void this.api.showOpenDialog());
        if (lower === 's' && event.shiftKey) return run(() => void this.views.saveCurrent());
        if (lower === 's') return run(() => this.saveImage.open());
        return;
      }
      if (key === 'Escape') {
        if (this.views.menuOpen) return run(() => this.views.closeMenu());
        if (this.inspector.selected !== undefined) return run(() => this.inspector.select(undefined));
        return;
      }
      if (key === 'F1') return run(() => void showAbout(this.api, this.modal));
      // The layer keys work everywhere except in text fields.
      if (key === 'PageUp' || key === 'PageDown') {
        if (typing) return;
        const delta = key === 'PageUp' ? 1 : -1;
        return run(() => (event.shiftKey ? this.visibility.stepBottom(delta) : this.visibility.stepTop(delta)));
      }
      if (key === 'Home' && !typing && target?.tagName !== 'INPUT') return run(() => this.visibility.reset());
      if (typing || event.altKey) return;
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

  private listenForFiles(): void {
    const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes('Files') ?? false;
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
      // Without this the drop would navigate the window to the file.
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = hasFiles(event) ? 'copy' : 'none';
    });
    window.addEventListener('drop', (event) => {
      event.preventDefault();
      depth = 0;
      this.el.app.classList.remove('dragging');
      const file = event.dataTransfer?.files[0];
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
    this.toast.textContent = message;
    this.toast.hidden = false;
    if (this.toastTimer !== undefined) clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toast.hidden = true;
    }, 3500);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
