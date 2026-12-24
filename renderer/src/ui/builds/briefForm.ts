/**
 * The Brief form: a new Build, or the Brief of an existing one (its name is fixed: it is the
 * folder). Built once and kept while open; Workspace changes only update what depends on them
 * (the Palette list, taken names, a banner when brief.md changed outside), never the fields the
 * owner is typing in.
 */

import { validationFor, type BuildType, type ValidationPreferences } from '../../core/workspace/brief.ts';
import { BUILT_IN_PALETTES } from '../../core/workspace/builtInPalettes.ts';
import type { BuildSaveResult, TuffkitApi, WorkspaceBrief } from '../../preload/api.ts';
import { h } from '../dom.ts';
import type { Modal } from '../modal.ts';
import { paletteStrip } from '../shared/paletteStrip.ts';
import { code, type Toast } from '../shared/toast.ts';
import type { Navigation } from '../shell/areas.ts';
import type { WorkspaceStore } from '../workspace/store.ts';
import { addPictures, briefInputOf, BUILD_TYPES, checkDraft, draftChanged, draftFromBrief, emptyDraft, fileNameOf, sizeFieldProblem, type BriefDraft, type DraftCheck } from './briefDraft.ts';
import { plural } from './domHelpers.ts';

export type FormMode =
  | { readonly kind: 'new'; readonly palette?: string }
  | { readonly kind: 'edit'; readonly build: string; readonly brief: WorkspaceBrief }
  /** brief.md is missing or can't be read: the form writes a whole new one. */
  | { readonly kind: 'rewrite'; readonly build: string; readonly problem: string };

export interface BriefFormContext {
  readonly api: TuffkitApi;
  readonly store: WorkspaceStore;
  readonly nav: Navigation;
  readonly toast: Toast;
  readonly modal: Modal;
  /** The Brief was written; show the Build. */
  readonly saved: (build: string) => void;
  /** The owner canceled (after agreeing to drop changes). */
  readonly canceled: () => void;
  /** Open this form again from the file as it is now (dropping this one). */
  readonly reopen: () => void;
  /** Something changed that the area should know (busy state). */
  readonly changed: () => void;
}

type Field = 'name' | 'palette' | 'size';

export class BriefForm {
  readonly element: HTMLElement;
  private draft: BriefDraft;
  private readonly initial: BriefDraft;
  private attempted = false;
  private readonly touched = new Set<Field>();
  private saving = false;
  private saveError: string | undefined;
  private changedOutside = false;
  private gone = false;
  private reads = 0;
  private readonly previews = new Map<string, string>();
  private readonly failedPreviews = new Map<string, string>();
  private readonly dropRejected: string[] = [];

  // Fields and the parts drawn again on changes.
  private readonly nameInput = h('input', { type: 'text', class: 'f-name', placeholder: 'cottage', spellcheck: 'false', maxlength: '64', 'aria-label': 'Name', 'data-key': 'f-name' });
  private readonly nameHint = h('span', { class: 'dim mono f-path' });
  private readonly nameError = h('div', { class: 'field-error', role: 'alert' });
  private readonly typeSelect = h('select', { id: 'f-build-type', 'data-key': 'f-build-type' });
  private readonly typeHint = h('span', { class: 'dim' });
  private autoPalette: string | undefined;
  private readonly paletteRow = h('div', { class: 'f-palette' });
  private readonly paletteError = h('div', { class: 'field-error', role: 'alert' });
  private readonly sizeInputs: readonly HTMLInputElement[];
  private readonly sizeError = h('div', { class: 'field-error', role: 'alert' });
  private readonly styleLabel = h('label', { for: 'f-style' }, 'Style');
  private readonly styleInput = h('input', { id: 'f-style', type: 'text', class: 'f-style', placeholder: 'free text, e.g. tudor cottage', 'data-key': 'f-style' });
  private readonly validationLabel = h('label', { for: 'f-simulate' }, 'Validation');
  private readonly simulate = h('input', { id: 'f-simulate', type: 'checkbox', 'data-key': 'f-simulate' });
  private readonly production = h('input', { type: 'checkbox', 'data-key': 'f-production' });
  private readonly containment = h('input', { type: 'checkbox', 'data-key': 'f-containment' });
  private readonly checks = h('div', { class: 'f-checks' },
    h('label', {}, this.production, 'Measure production'),
    h('label', {}, this.containment, 'Check for unintended spawns'),
  );
  private readonly validationError = h('div', { class: 'field-error', role: 'alert' });
  private readonly target = h('textarea', { rows: '2', 'data-key': 'f-target', placeholder: 'e.g. At least 200 eggs per hour' });
  private readonly conditions = h('textarea', { rows: '2', 'data-key': 'f-conditions', placeholder: 'e.g. After a 20-minute warm-up, with no players nearby' });
  private readonly goals = h('div', { class: 'f-goals' },
    h('label', {}, 'Performance target (optional)', this.target),
    h('label', {}, 'Conditions (optional)', this.conditions),
  );
  private readonly validationRow = h('div', { class: 'f-validation' },
    h('label', {}, this.simulate, 'Simulate in a disposable world'),
    this.checks, this.validationError, this.goals,
  );
  private readonly refs = h('div', { class: 'refs' });
  private readonly refsNote = h('div', { class: 'field-error', role: 'alert' });
  private readonly idea = h('textarea', { rows: '7', placeholder: 'In your own words: what is it, what matters, what to avoid…', 'aria-label': 'The idea', 'data-key': 'f-idea' });
  private readonly banner = h('div', { class: 'f-banner', role: 'alert', hidden: true });
  private readonly submit = h('button', { type: 'button', class: 'primary', 'data-key': 'f-submit' });
  private readonly cancel = h('button', { type: 'button', 'data-key': 'f-cancel' }, 'Cancel');
  private readonly submitError = h('div', { class: 'field-error', role: 'alert' });

  constructor(
    readonly mode: FormMode,
    private readonly context: BriefFormContext,
  ) {
    const palettes = context.store.snapshot?.palettes ?? [];
    if (mode.kind === 'edit') this.initial = draftFromBrief(mode.brief);
    else {
      const requested = mode.kind === 'new' ? mode.palette : undefined;
      if (requested === undefined && palettes.length === 1) this.autoPalette = palettes[0]!.name;
      this.initial = { ...emptyDraft(requested ?? this.autoPalette), name: mode.kind === 'rewrite' ? mode.build : '' };
    }
    this.draft = this.initial;

    this.nameInput.value = this.draft.name;
    this.nameInput.disabled = mode.kind !== 'new';
    for (const [value, { label }] of Object.entries(BUILD_TYPES)) this.typeSelect.append(h('option', { value }, label));
    this.typeSelect.value = this.draft.buildType ?? 'architectural';
    this.typeSelect.addEventListener('change', () => {
      const type = this.typeSelect.value as BuildType;
      this.set({
        buildType: type === 'architectural' && this.initial.buildType !== 'architectural' ? undefined : type,
        // A sole Workspace Palette is a convenience only for Builds that require one.
        palette: this.autoPalette === undefined ? this.draft.palette : type === 'technical' ? '' : this.autoPalette,
      });
    });
    this.target.value = this.draft.validation?.target ?? '';
    this.conditions.value = this.draft.validation?.conditions ?? '';
    this.simulate.addEventListener('change', () => this.setValidation({ enabled: this.simulate.checked }));
    this.production.addEventListener('change', () => this.setValidation({ production: this.production.checked }));
    this.containment.addEventListener('change', () => this.setValidation({ containment: this.containment.checked }));
    this.target.addEventListener('input', () => this.setValidation({ target: this.target.value }));
    this.conditions.addEventListener('input', () => this.setValidation({ conditions: this.conditions.value }));
    this.styleInput.value = this.draft.style;
    this.idea.value = this.draft.body;
    this.sizeInputs = (['width', 'height', 'depth'] as const).map((key) => {
      const input = h('input', { type: 'text', inputmode: 'numeric', class: 'f-size', placeholder: 'Auto', 'aria-label': key, 'data-key': `f-${key}` });
      input.value = this.draft[key];
      input.addEventListener('input', () => this.set({ [key]: input.value }));
      input.addEventListener('blur', () => this.touch('size'));
      return input;
    });

    this.nameInput.addEventListener('input', () => this.set({ name: this.nameInput.value }));
    this.nameInput.addEventListener('blur', () => this.touch('name'));
    this.styleInput.addEventListener('input', () => this.set({ style: this.styleInput.value }));
    this.idea.addEventListener('input', () => this.set({ body: this.idea.value }));
    this.submit.addEventListener('click', () => void this.save());
    this.cancel.addEventListener('click', () => void this.cancelForm());

    const title =
      mode.kind === 'new' ? 'New Build' : mode.kind === 'edit' ? `Edit the Brief of ${mode.build}` : `Write a new Brief for ${mode.build}`;
    const [w, hgt, d] = this.sizeInputs;
    const form = h(
      'div',
      { class: 'form card' },
      h('label', {}, 'Name'),
      h('div', {}, h('div', { class: 'row' }, this.nameInput, this.nameHint), this.nameError),
      h('label', { for: 'f-build-type' }, 'Build type'),
      h('div', { class: 'row' }, this.typeSelect, this.typeHint),
      h('label', {}, 'Palette'),
      h('div', {}, this.paletteRow, this.paletteError),
      h('label', {}, 'Size limits'),
      h(
        'div',
        {},
        h('div', { class: 'row' },
          h('label', {}, 'Width (X) ', w!), h('label', {}, 'Height (Y) ', hgt!), h('label', {}, 'Depth (Z) ', d!),
        ),
        h('div', { class: 'dim' }, 'Optional. Enter a maximum in blocks or leave it blank for the agent to choose from your idea.'),
        this.sizeError,
      ),
      this.styleLabel,
      this.styleInput,
      this.validationLabel,
      this.validationRow,
      h('label', {}, 'Reference pictures'),
      h('div', {}, this.refs, this.refsNote),
      h('label', {}, 'The idea'),
      this.idea,
      h('span', {}),
      h(
        'div',
        {},
        h(
          'div',
          { class: 'row' },
          this.submit,
          this.cancel,
          h('span', { class: 'dim' }, mode.kind === 'new' ? 'Writes brief.md and copies the pictures into refs/.' : 'Rewrites brief.md; Versions are kept.'),
        ),
        this.submitError,
      ),
    );
    this.element = h('div', { class: 'brief-form' }, h('div', { class: 'h1' }, title), this.banner, form);
    this.listenForDrops(form);
    this.submit.textContent = mode.kind === 'new' ? 'Create Build' : mode.kind === 'edit' ? 'Save Brief' : 'Write brief.md';
    this.loadPreviews();
    this.refresh();
  }

  /** The Build this form writes (undefined for a new one not yet named). */
  get build(): string | undefined {
    return this.mode.kind === 'new' ? undefined : this.mode.build;
  }

  get dirty(): boolean {
    return draftChanged(this.draft, this.initial);
  }

  get busy(): boolean {
    return this.saving || this.reads > 0;
  }

  /** The Workspace changed: Palettes, taken names, whether the Build is still there. */
  update(): void {
    if (this.mode.kind !== 'new') this.gone = this.context.store.snapshot !== undefined && this.context.store.build(this.mode.build) === undefined;
    this.refresh();
  }

  /** brief.md of this Build changed outside the app while the form is open. */
  briefChangedOutside(): void {
    if (this.mode.kind === 'new') return;
    this.changedOutside = true;
    this.refresh();
  }

  /** Chooses a Palette (a `new-build` request with one, while this form is open). */
  setPalette(name: string): void {
    this.autoPalette = undefined;
    this.set({ palette: name });
  }

  focusFirst(): void {
    (this.mode.kind === 'new' ? this.nameInput : this.idea).focus();
  }

  /** Lets go of picture previews. */
  dispose(): void {
    for (const url of this.previews.values()) URL.revokeObjectURL(url);
    for (const p of this.draft.added) if (p.preview !== undefined) URL.revokeObjectURL(p.preview);
    this.previews.clear();
  }

  /** Asks before dropping unsaved changes; resolves true when the form may go. */
  async confirmLeave(): Promise<boolean> {
    if (!this.dirty) return true;
    return this.context.modal.confirm(
      'Discard the changes to this Brief?',
      this.mode.kind === 'new' ? 'The new Build hasn’t been created yet; what you entered is dropped.' : 'brief.md keeps what it had.',
      'Discard',
    );
  }

  // --- Internals -------------------------------------------------------------------------------

  private set(change: Partial<BriefDraft>): void {
    this.draft = { ...this.draft, ...change };
    this.saveError = undefined;
    this.refresh();
    this.context.changed();
  }

  private setValidation(change: Partial<ValidationPreferences>): void {
    this.set({ validation: { ...validationFor(this.draft), ...change } });
  }

  private touch(field: Field): void {
    this.touched.add(field);
    this.refresh();
  }

  private check(): DraftCheck {
    const snapshot = this.context.store.snapshot;
    return checkDraft(this.draft, {
      isNew: this.mode.kind === 'new',
      takenNames: new Set(snapshot?.builds.map((b) => b.name) ?? []),
      palettes: new Set(snapshot?.palettes.map((p) => p.name) ?? []),
      ...(this.mode.kind === 'edit' ? { originalPalette: this.mode.brief.palette } : {}),
    });
  }

  private refresh(): void {
    const check = this.check();
    const show = (field: Field): boolean => this.attempted || this.touched.has(field);
    const name = this.draft.name.trim();

    this.nameHint.textContent = `builds/${name === '' ? '…' : name}/brief.md`;
    // A taken name is said at once; other name problems once the field was left.
    const nameProblem = check.problems.name;
    const showName = nameProblem !== undefined && (show('name') || (name !== '' && nameProblem.startsWith('There is already')) || check.suggestedName !== undefined);
    this.nameError.replaceChildren();
    if (showName) {
      this.nameError.append(nameProblem);
      if (check.suggestedName !== undefined) {
        const suggested = check.suggestedName;
        const use = h('button', { type: 'button', class: 'link', 'data-key': 'f-use-name' }, `Use “${suggested}”`);
        use.addEventListener('click', () => {
          this.nameInput.value = suggested;
          this.set({ name: suggested });
          this.nameInput.focus();
        });
        this.nameError.append(' · ', use);
      }
    }

    const type = this.draft.buildType ?? 'architectural';
    this.nameInput.placeholder = type === 'architectural' ? 'cottage' : 'egg-farm';
    this.typeHint.textContent = BUILD_TYPES[type].hint;
    this.styleLabel.hidden = this.styleInput.hidden = type === 'technical';
    this.validationLabel.hidden = this.validationRow.hidden = type === 'architectural';
    const v = validationFor(this.draft);
    this.simulate.checked = v.enabled;
    this.checks.hidden = this.goals.hidden = !v.enabled;
    this.validationError.textContent = check.problems.validation ?? '';
    this.production.checked = v.production;
    this.containment.checked = v.containment;
    this.drawPalette(check);
    this.sizeError.textContent = show('size') ? (check.problems.size ?? '') : '';
    for (const input of this.sizeInputs) input.classList.toggle('bad', show('size') && sizeFieldProblem(input.value) !== undefined);
    this.drawRefs();
    this.drawBanner();

    this.submit.disabled = this.saving || this.gone;
    this.cancel.disabled = this.saving;
    this.submitError.textContent = this.saving ? '' : (this.saveError ?? (this.attempted && !check.ok ? 'Fix what is marked above first.' : ''));
    if (this.saving) this.submitError.replaceChildren(h('span', { class: 'dim' }, 'Writing…'));
  }

  private drawPalette(check: DraftCheck): void {
    const { store, nav } = this.context;
    const palettes = store.snapshot?.palettes ?? [];
    const focused = document.activeElement;
    const hadFocus = focused instanceof HTMLElement && this.paletteRow.contains(focused) ? focused.dataset['key'] : undefined;
    const goToPalettes = h('button', { type: 'button', class: 'link', 'data-key': 'f-edit-palettes' }, 'Open Palettes…');
    goToPalettes.title = 'Opens Palettes; this form stays as it is until you come back';
    goToPalettes.addEventListener('click', () => {
      if (store.palette(this.draft.palette) !== undefined) nav.showPalette(this.draft.palette);
      else nav.showArea('palettes');
    });

    const palette = store.palette(this.draft.palette);
    const select = h('select', { 'aria-label': 'Palette', 'data-key': 'f-palette' });
    if (this.draft.buildType === 'technical') select.append(h('option', { value: '' }, 'No Palette'));
    else if (this.draft.palette === '') select.append(h('option', { value: '', disabled: true }, 'Choose a Palette…'));
    if (this.draft.palette !== '' && palette === undefined) select.append(h('option', { value: this.draft.palette }, `${this.draft.palette} (missing)`));
    if (palettes.length > 0) {
      const local = h('optgroup', { label: 'Workspace' });
      for (const p of palettes) local.append(h('option', { value: p.name }, p.name));
      select.append(local);
    }
    const builtIns = h('optgroup', { label: 'Built-in' });
    for (const p of BUILT_IN_PALETTES) builtIns.append(h('option', { value: p.name }, p.title));
    select.append(builtIns);
    select.value = this.draft.palette;
    select.addEventListener('change', () => this.setPalette(select.value));

    const facts = palette === undefined ? undefined : h('span', { class: 'dim' }, `${plural(palette.families.length, 'Family', 'Families')}${palette.strict ? ', strict' : ''}`);
    this.paletteRow.replaceChildren(h('div', { class: 'row' }, select, facts, goToPalettes));
    if (palette !== undefined) this.paletteRow.append(paletteStrip(palette.families, (id) => store.family(id), { mini: true }));
    if (hadFocus !== undefined) this.paletteRow.querySelector<HTMLElement>(`[data-key="${hadFocus}"]`)?.focus();

    const problem = check.problems.palette;
    this.paletteError.textContent = problem !== undefined && (this.attempted || this.draft.palette !== '') ? problem : '';
  }

  private drawRefs(): void {
    const tiles: HTMLElement[] = [];
    for (const reference of this.draft.references) {
      const url = this.previews.get(reference);
      const failed = this.failedPreviews.get(reference);
      const tile = h('div', { class: failed === undefined ? 'ref' : 'ref missing', title: failed === undefined ? reference : `${reference}: ${failed}` }, h('span', {}, fileNameOf(reference)));
      if (url !== undefined) tile.style.backgroundImage = `url("${url}")`;
      else if (failed !== undefined) tile.prepend(h('i', {}, 'can’t show'));
      tile.append(this.removeButton(fileNameOf(reference), 'Drop from the Brief (the file stays in refs/)', () => this.set({ references: this.draft.references.filter((r) => r !== reference) })));
      tiles.push(tile);
    }
    for (const added of this.draft.added) {
      const tile = h('div', { class: 'ref added', title: `${added.path}\nCopied into refs/ when saved` }, h('span', {}, added.name));
      if (added.preview !== undefined) tile.style.backgroundImage = `url("${added.preview}")`;
      else tile.prepend(h('i', {}, 'picture'));
      tile.append(h('b', { class: 'ref-new' }, 'to add'));
      tile.append(
        this.removeButton(added.name, 'Don’t add this picture', () => {
          if (added.preview !== undefined) URL.revokeObjectURL(added.preview);
          this.set({ added: this.draft.added.filter((a) => a !== added) });
        }),
      );
      tiles.push(tile);
    }
    const add = h('button', { type: 'button', class: 'ref add', title: 'Pick pictures (or drop them on the form); they are copied into refs/', 'data-key': 'f-add-ref' }, '+ Add…');
    add.addEventListener('click', () => void this.choosePictures());
    tiles.push(add);
    const focusedKey = document.activeElement instanceof HTMLElement && this.refs.contains(document.activeElement) ? document.activeElement.dataset['key'] : undefined;
    this.refs.replaceChildren(...tiles);
    if (focusedKey !== undefined) this.refs.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusedKey)}"]`)?.focus();
    this.refsNote.textContent = this.dropRejected.length === 0 ? '' : `Not added: ${this.dropRejected.join('; ')}`;
  }

  private removeButton(name: string, title: string, run: () => void): HTMLButtonElement {
    const button = h('button', { type: 'button', title, 'aria-label': `Remove ${name}`, 'data-key': `f-del-${name}` }, '✕');
    button.addEventListener('click', run);
    return button;
  }

  private drawBanner(): void {
    const parts: (Node | string)[] = [];
    if (this.mode.kind === 'rewrite') {
      parts.push(
        h('p', {}, h('b', {}, 'brief.md can’t be read: '), this.mode.problem),
        h('p', {}, 'Fix it in a text editor and it shows here by itself, or fill in this form: saving writes a whole new brief.md and replaces what is in the file now.'),
      );
    }
    if (this.gone) parts.push(h('p', {}, h('b', {}, 'This Build’s folder is gone.'), ' Saving can’t work; Cancel to go back.'));
    else if (this.changedOutside) {
      const reload = h('button', { type: 'button', class: 'small', 'data-key': 'f-reload' }, 'Load the file’s Brief');
      reload.addEventListener('click', () => void this.reloadFromFile());
      parts.push(h('p', {}, h('b', {}, 'brief.md was changed outside the app'), ' since this form opened. Saving would replace that change. '), reload);
    }
    this.banner.hidden = parts.length === 0;
    this.banner.replaceChildren(...parts);
  }

  private async reloadFromFile(): Promise<void> {
    if (this.mode.kind === 'new') return;
    if (this.dirty && !(await this.context.modal.confirm('Load the Brief from the file?', 'What you changed in this form is dropped.', 'Load'))) return;
    const build = this.context.store.build(this.mode.build);
    if (build?.brief === undefined) {
      this.context.toast.show(`brief.md of ${this.mode.build} can’t be read now: ${build?.briefProblem ?? 'the Build is gone'}`);
      return;
    }
    // A fresh form for the Brief as it is now.
    this.dispose();
    this.context.reopen();
  }

  private async choosePictures(): Promise<void> {
    this.reads++;
    try {
      const paths = await this.context.api.chooseReferencePictures();
      if (paths.length > 0) this.addPaths(paths.map((path) => ({ path })));
    } catch (error) {
      this.context.toast.show(`Can’t pick pictures: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.reads--;
      this.context.changed();
    }
  }

  private addPaths(pictures: readonly { path: string; preview?: string }[]): void {
    const { draft, rejected } = addPictures(this.draft, pictures);
    // Previews of pictures turned away or already there aren't needed.
    for (const p of pictures) if (p.preview !== undefined && !draft.added.some((a) => a.preview === p.preview)) URL.revokeObjectURL(p.preview);
    this.dropRejected.splice(0, this.dropRejected.length, ...rejected);
    this.set({ added: draft.added });
  }

  private listenForDrops(form: HTMLElement): void {
    const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes('Files') === true;
    let depth = 0;
    form.addEventListener('dragenter', (event) => {
      if (!hasFiles(event)) return;
      depth++;
      form.classList.add('dropping');
    });
    form.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) form.classList.remove('dropping');
    });
    form.addEventListener('dragover', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'copy';
    });
    form.addEventListener('drop', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      depth = 0;
      form.classList.remove('dropping');
      const files = [...(event.dataTransfer?.files ?? [])];
      this.addPaths(
        files.map((file) => {
          const path = this.context.api.pathForFile(file);
          return file.type.startsWith('image/') ? { path, preview: URL.createObjectURL(file) } : { path };
        }),
      );
    });
  }

  private loadPreviews(): void {
    if (this.mode.kind !== 'edit') return;
    const build = this.mode.build;
    for (const reference of this.draft.references) {
      this.reads++;
      void this.context.api
        .readReference(build, reference)
        .then((read) => {
          if (read.ok) this.previews.set(reference, URL.createObjectURL(new Blob([read.bytes as Uint8Array<ArrayBuffer>], { type: read.type })));
          else this.failedPreviews.set(reference, read.message);
        })
        .catch((error: unknown) => this.failedPreviews.set(reference, error instanceof Error ? error.message : String(error)))
        .finally(() => {
          this.reads--;
          this.drawRefs();
          this.context.changed();
        });
    }
  }

  private async cancelForm(): Promise<void> {
    if (!(await this.confirmLeave())) return;
    this.context.canceled();
  }

  private async save(): Promise<void> {
    if (this.saving) return;
    this.attempted = true;
    const check = this.check();
    if (!check.ok) {
      this.refresh();
      const first = check.problems.name !== undefined && this.mode.kind === 'new' ? this.nameInput : this.sizeInputs.find((i) => sizeFieldProblem(i.value) !== undefined);
      (first ?? (check.problems.palette ? this.paletteRow.querySelector<HTMLElement>('select, button') : this.production))?.focus();
      return;
    }
    if (this.mode.kind === 'rewrite' && !(await this.context.modal.confirm('Replace brief.md?', `brief.md of ${this.mode.build} can’t be read as a Brief now (${this.mode.problem}). Saving writes a new one from this form; what the file holds now is lost.`, 'Replace brief.md'))) return;
    if (this.changedOutside && !this.gone && !(await this.context.modal.confirm('Overwrite brief.md?', 'brief.md was changed outside the app since this form opened. Saving replaces that change with this form.', 'Overwrite'))) return;

    const input = briefInputOf(this.draft);
    this.saving = true;
    this.refresh();
    this.context.changed();
    let result: BuildSaveResult;
    try {
      result = this.mode.kind === 'new' ? await this.context.api.createBuild(input) : await this.context.api.updateBrief(input);
    } catch (error) {
      result = { ok: false, reason: 'io', message: error instanceof Error ? error.message : String(error) };
    }
    this.saving = false;
    if (!result.ok) {
      if (result.reason === 'exists') {
        this.touched.add('name');
        this.saveError = undefined;
        this.refresh();
        this.nameError.textContent = result.message;
        this.nameInput.focus();
      } else {
        this.saveError = `Not saved: ${result.message}`;
        this.refresh();
      }
      this.context.changed();
      return;
    }
    const added = this.draft.added.length;
    this.context.toast.show([`${this.mode.kind === 'new' ? 'Created' : 'Saved'} `, code(`builds/${result.build}/brief.md`), added === 0 ? '' : ` and copied ${plural(added, 'picture')} into refs/`]);
    this.dispose();
    this.context.saved(result.build);
  }
}
