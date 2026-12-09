/**
 * Views in the window: one list of the built-in Views and the saved View files. The toolbar's
 * direction buttons and number keys are its built-in entries; the Views menu lists the saved
 * ones, with Save View…, rename and delete.
 */

import type { SavedViewEntry, TuffkitApi, ViewListing } from '../preload/api.ts';
import { checkViewName, DEFAULT_PERSPECTIVE, ORTHOGRAPHIC, PRESET_NAMES, presetView, type PresetName, type ProjectionKind, type View } from '../scene/index.ts';
import { h } from './dom.ts';
import type { Modal } from './modal.ts';

const PRESET_LABELS: Record<PresetName, { label: string; title: string }> = {
  front: { label: 'Front', title: 'Front (from the south)' },
  back: { label: 'Back', title: 'Back (from the north)' },
  left: { label: 'Left', title: 'Left (from the west)' },
  right: { label: 'Right', title: 'Right (from the east)' },
  top: { label: 'Top', title: 'Top (north up)' },
  'iso-sw': { label: 'SW', title: 'Isometric from the south-west corner' },
  'iso-se': { label: 'SE', title: 'Isometric from the south-east corner' },
  'iso-nw': { label: 'NW', title: 'Isometric from the north-west corner' },
  'iso-ne': { label: 'NE', title: 'Isometric from the north-east corner' },
};

/** One entry of the View list. */
export type ViewEntry =
  | { readonly kind: 'built-in'; readonly key: string; readonly preset: PresetName; readonly label: string; readonly title: string }
  | { readonly kind: 'saved'; readonly key: string; readonly saved: SavedViewEntry; readonly label: string; readonly title: string };

/** The View an entry stands for; built-in Views follow the projection toggle. */
export function viewOf(entry: ViewEntry, projection: ProjectionKind): View {
  if (entry.kind === 'saved') return entry.saved.view;
  return presetView(entry.preset, projection === 'perspective' ? DEFAULT_PERSPECTIVE : ORTHOGRAPHIC);
}

export interface ViewsHost {
  apply(entry: ViewEntry): void;
  /** The current camera as a View with this name; undefined when nothing is shown. */
  currentView(name: string): View | undefined;
  /** Called with the unreadable files after each refresh. */
  problems(problems: readonly string[]): void;
}

export class ViewsController {
  private listing: ViewListing = { dir: '', views: [], problems: [] };
  private entries: ViewEntry[] = [];
  private active: string | undefined;

  constructor(
    private readonly api: TuffkitApi,
    private readonly toolbarGroup: HTMLElement,
    private readonly menuButton: HTMLButtonElement,
    private readonly menu: HTMLElement,
    private readonly modal: Modal,
    private readonly host: ViewsHost,
  ) {
    this.rebuild();
    menuButton.addEventListener('click', () => this.toggleMenu());
    document.addEventListener('pointerdown', (event) => {
      if (!this.menu.hidden && !this.menu.contains(event.target as Node) && event.target !== menuButton) this.closeMenu();
    });
  }

  get list(): readonly ViewEntry[] {
    return this.entries;
  }

  get activeKey(): string | undefined {
    return this.active;
  }

  get menuOpen(): boolean {
    return !this.menu.hidden;
  }

  find(key: string): ViewEntry | undefined {
    return this.entries.find((e) => e.key === key);
  }

  /** Re-reads the views folder. */
  async refresh(): Promise<void> {
    try {
      this.listing = await this.api.listViews();
    } catch (error) {
      this.listing = { dir: '', views: [], problems: [`Could not read the views folder: ${error instanceof Error ? error.message : String(error)}`] };
    }
    this.rebuild();
    this.host.problems(this.listing.problems);
  }

  /** Marks the entry the camera shows (undefined once the user moves the camera). */
  markActive(key: string | undefined): void {
    this.active = key;
    for (const button of this.toolbarGroup.querySelectorAll<HTMLButtonElement>('button')) {
      button.setAttribute('aria-pressed', String(button.dataset['view'] === key));
    }
    for (const button of this.menu.querySelectorAll<HTMLButtonElement>('button[data-view]')) {
      button.setAttribute('aria-pressed', String(button.dataset['view'] === key));
    }
    const saved = key === undefined ? undefined : this.find(key);
    this.menuButton.textContent = saved?.kind === 'saved' ? `${saved.label} ▾` : 'Views ▾';
  }

  closeMenu(): void {
    this.menu.hidden = true;
    this.menuButton.setAttribute('aria-expanded', 'false');
  }

  /** Save View…: asks for a name, writes the file, refreshes the list. */
  async saveCurrent(): Promise<void> {
    this.closeMenu();
    if (this.host.currentView('check') === undefined) {
      this.modal.message('Save View', 'Open a Schematic first: a View is saved from what you see of a build.');
      return;
    }
    const name = await this.modal.prompt('Save View', 'Name', this.suggestName(), 'Save', (value) => checkViewName(value));
    if (name === undefined) return;
    const view = this.host.currentView(name)!;
    let result = await this.api.saveView(view, false);
    if (!result.ok && result.reason === 'exists') {
      if (!(await this.modal.confirm('Replace View?', `${result.message} Replace it with what you see now?`, 'Replace'))) return;
      result = await this.api.saveView(view, true);
    }
    if (!result.ok) {
      this.modal.message('Could not save the View', result.message);
      return;
    }
    await this.refresh();
    this.markActive(`saved:${result.file.toLowerCase()}`);
  }

  private async rename(entry: Extract<ViewEntry, { kind: 'saved' }>): Promise<void> {
    this.closeMenu();
    const name = await this.modal.prompt('Rename View', 'New name', entry.saved.view.name, 'Rename', (value) => checkViewName(value));
    if (name === undefined || name === entry.saved.view.name) return;
    let result = await this.api.renameView(entry.saved.file, name, false);
    if (!result.ok && result.reason === 'exists') {
      if (!(await this.modal.confirm('Replace View?', `${result.message} Replace it?`, 'Replace'))) return;
      result = await this.api.renameView(entry.saved.file, name, true);
    }
    if (!result.ok) {
      this.modal.message('Could not rename the View', result.message);
      return;
    }
    const wasActive = this.active === entry.key;
    await this.refresh();
    if (wasActive) this.markActive(`saved:${result.file.toLowerCase()}`);
  }

  private async remove(entry: Extract<ViewEntry, { kind: 'saved' }>): Promise<void> {
    this.closeMenu();
    if (!(await this.modal.confirm('Delete View?', `Delete the View "${entry.label}" (${entry.saved.file})?`, 'Delete'))) return;
    const result = await this.api.deleteView(entry.saved.file);
    if (!result.ok) {
      this.modal.message('Could not delete the View', result.message ?? '');
      return;
    }
    if (this.active === entry.key) this.active = undefined;
    await this.refresh();
  }

  private suggestName(): string {
    const taken = new Set(this.listing.views.map((v) => v.view.name.toLowerCase()));
    for (let i = 1; ; i++) {
      const name = `View ${i}`;
      if (!taken.has(name.toLowerCase())) return name;
    }
  }

  private toggleMenu(): void {
    if (this.menu.hidden) {
      this.renderMenu();
      this.menu.hidden = false;
      this.menuButton.setAttribute('aria-expanded', 'true');
      // Pick up files added or edited on disk since the last look.
      void this.refresh().then(() => this.renderMenu());
    } else this.closeMenu();
  }

  private rebuild(): void {
    const builtIn: ViewEntry[] = PRESET_NAMES.map((preset, i) => ({
      kind: 'built-in',
      key: `built-in:${preset}`,
      preset,
      label: PRESET_LABELS[preset].label,
      title: `${PRESET_LABELS[preset].title} (${i + 1})`,
    }));
    const saved: ViewEntry[] = this.listing.views.map((s) => ({
      kind: 'saved',
      key: `saved:${s.file.toLowerCase()}`,
      saved: s,
      label: s.view.name,
      title: `${s.view.name} — ${s.file}${s.readOnly ? ' (bundled)' : ''}`,
    }));
    this.entries = [...builtIn, ...saved];

    this.toolbarGroup.replaceChildren(
      ...this.entries
        .filter((e) => e.kind === 'built-in')
        .map((entry) => {
          const button = h('button', { type: 'button', 'data-view': entry.key, title: entry.title }, entry.label);
          button.addEventListener('click', () => this.host.apply(entry));
          return button;
        }),
    );
    this.renderMenu();
    this.markActive(this.active !== undefined && this.find(this.active) !== undefined ? this.active : undefined);
  }

  private renderMenu(): void {
    const saved = this.entries.filter((e): e is Extract<ViewEntry, { kind: 'saved' }> => e.kind === 'saved');
    const rows = saved.map((entry) => {
      const apply = h('button', { type: 'button', class: 'menu-item', 'data-view': entry.key, title: entry.title, role: 'menuitem' }, entry.label);
      apply.addEventListener('click', () => {
        this.closeMenu();
        this.host.apply(entry);
      });
      const row = h('div', { class: 'menu-row' }, apply);
      if (!entry.saved.readOnly) {
        const rename = h('button', { type: 'button', class: 'quiet icon', title: `Rename "${entry.label}"`, 'aria-label': `Rename ${entry.label}` }, '✎');
        const remove = h('button', { type: 'button', class: 'quiet icon', title: `Delete "${entry.label}"`, 'aria-label': `Delete ${entry.label}` }, '✕');
        rename.addEventListener('click', () => void this.rename(entry));
        remove.addEventListener('click', () => void this.remove(entry));
        row.append(rename, remove);
      } else row.append(h('span', { class: 'menu-tag', title: 'Bundled with the app' }, 'bundled'));
      return row;
    });
    const save = h('button', { type: 'button', class: 'menu-item strong', role: 'menuitem', title: 'Save what you see now as a View (Ctrl+Shift+S)' }, 'Save View…');
    save.addEventListener('click', () => void this.saveCurrent());
    this.menu.replaceChildren(
      h('div', { class: 'menu-heading' }, 'Saved Views'),
      ...(rows.length > 0 ? rows : [h('p', { class: 'menu-empty' }, 'None yet. Save one to use it on any Schematic.')]),
      h('hr'),
      save,
      this.listing.dir === '' ? '' : h('p', { class: 'menu-path', title: this.listing.dir }, this.listing.dir),
    );
    if (this.active !== undefined) this.markActive(this.active);
  }
}
