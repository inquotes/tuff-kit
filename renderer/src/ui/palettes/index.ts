/**
 * The Palettes area (entry point): the saved Palettes on the left; on the right the Palette being
 * edited (name, strict, Save, its strip) above the Family picker.
 *
 * One draft is edited at a time (draft.ts decides what counts as unsaved, how it saves, and what an
 * outside change to its file means). Nothing the owner did is dropped without asking: opening
 * another Palette, "+ New" or a `show-palette` request with unsaved changes asks first, and a file
 * changed or removed outside the app leaves the owner's changes in place with a notice. The area is
 * mounted once and only hidden and shown, so the draft is still there after visiting another area.
 */

import { BUILT_IN_PALETTES, builtInPalette } from '../../core/workspace/builtInPalettes.ts';
import type { WorkspaceEvent, WorkspacePalette } from '../../preload/api.ts';
import { h } from '../dom.ts';
import { paletteStrip } from '../shared/paletteStrip.ts';
import { code } from '../shared/toast.ts';
import type { AreaContext, AreaHandle, PalettesRequest } from '../shell/areas.ts';
import { checkName, draftOf, editableDraft, followOutsideChange, isDirty, newDraft, planSave, removeFamily, toggleFamily, type PaletteDraft } from './draft.ts';
import { FamilyPicker } from './picker.ts';
import './palettes.css';

/** A notice over the strip about the draft's file. */
type FileNotice = { readonly kind: 'conflict' | 'gone'; readonly name: string };

export function mountPalettes(root: HTMLElement, context: AreaContext): AreaHandle<PalettesRequest> {
  const { api, store, nav, toast, modal } = context;

  let draft: PaletteDraft = newDraft();
  /** The Workspace folder the draft belongs to. */
  let draftDir: string | undefined;
  let notice: FileNotice | undefined;
  /** False until the first Workspace read (then the first saved Palette opens). */
  let started = false;
  /** A `show-palette` that came before the Workspace was read. */
  let pendingShow: string | undefined;
  let saving = false;
  let loadingFamilies = false;
  let showing = false;

  const picker = new FamilyPicker({
    isPicked: (id) => draft.families.includes(id),
    toggle: (id) => {
      setDraft(toggleFamily(editableDraft(draft), id), [id]);
    },
    retry: () => void loadFamilies(),
  });
  const lookup = picker.lookup;

  // --- Elements --------------------------------------------------------------------------------

  const newButton = h('button', { type: 'button', class: 'small', title: 'Start a new Palette' }, '+ New');
  const listItems = h('div', { class: 'pal-items', role: 'list' });
  const list = h('aside', { class: 'pal-list', 'aria-label': 'Palettes' }, h('div', { class: 'pal-list-head' }, h('span', { class: 'cap' }, 'Palettes'), newButton), listItems);

  const nameInput = h('input', { type: 'text', class: 'pal-name', placeholder: 'palette-name', spellcheck: 'false', maxlength: '80', 'aria-label': 'Palette name', title: 'Saved as palettes/<name>.yaml in the Workspace' });
  const strictBox = h('input', { type: 'checkbox' });
  const strictLabel = h('label', { class: 'check', title: 'strict: a Run uses only these Families. Off: it may add a few bridging blocks.' }, strictBox, 'strict');
  const count = h('span', { class: 'count pal-count' });
  const saveButton = h('button', { type: 'button', class: 'primary', title: 'Save (Ctrl+S)' }, 'Save');
  const copyButton = h('button', { type: 'button', class: 'primary', title: 'Start a copy in this Workspace' }, 'Edit a copy');
  const newBuildButton = h('button', { type: 'button', class: 'small', title: 'Start a Brief that uses this Palette' }, 'New Build with it →');
  const saveState = h('span', { class: 'save-state', role: 'status' });
  const presetTitle = h('strong');
  const head = h('div', { class: 'pal-head' }, presetTitle, nameInput, strictLabel, count, saveButton, copyButton, newBuildButton, saveState);
  const noticeBar = h('div', { class: 'pal-notice', role: 'alert', hidden: true });
  const stripSlot = h('div', { class: 'pal-strip' });
  const editor = h('section', { class: 'pal-top', 'aria-label': 'Palette being edited' }, head, noticeBar, stripSlot);
  const main = h('div', { class: 'pal-main' }, editor, picker.element);
  root.append(h('div', { class: 'pal-layout' }, list, main));

  // --- Drawing ---------------------------------------------------------------------------------

  const renderList = (): void => {
    const snapshot = store.snapshot;
    const rows: HTMLElement[] = [];
    const current = draft.base?.name;
    if (draft.base === undefined) {
      const typed = checkName(draft.name);
      rows.push(
        h(
          'div',
          { class: 'pal-item draft', role: 'listitem', 'aria-current': 'true' },
          h('span', { class: 'pal-item-name' }, typed.ok ? typed.name : 'New Palette', h('span', { class: 'pal-item-meta' }, ` ${draft.families.length} · not saved`)),
          paletteStrip(draft.families, lookup, { mini: true }),
        ),
      );
    }
    const appendPalette = (palette: WorkspacePalette, title = palette.name): void => {
      const item = h(
        'button',
        { type: 'button', class: 'pal-item', role: 'listitem', 'data-palette': palette.name, 'aria-pressed': String(palette.name === current) },
        h('span', { class: 'pal-item-name' }, title, h('span', { class: 'pal-item-meta' }, ` ${palette.families.length}${palette.strict ? ' · strict' : ''}`)),
        paletteStrip(palette.families, lookup, { mini: true }),
      );
      item.addEventListener('click', () => void openPalette(palette.name));
      rows.push(item);
    };
    for (const palette of savedPalettes()) appendPalette(palette);
    // Palette files that can't be read are not in the snapshot's Palettes; say so rather than hide them.
    const dir = snapshot?.dir;
    for (const problem of snapshot?.problems ?? []) {
      if (dir === undefined || !isPaletteFile(problem.file, dir)) continue;
      const file = problem.file.slice(problem.file.lastIndexOf('/') + 1);
      rows.push(h('div', { class: 'pal-item broken', role: 'listitem', title: problem.message }, h('span', { class: 'pal-item-name' }, file), h('span', { class: 'pal-item-meta' }, `can’t be read: ${problem.message}`)));
    }
    if (rows.length > 0) rows.unshift(h('div', { class: 'cap pal-group' }, 'Workspace'));
    rows.push(h('div', { class: 'cap pal-group' }, 'Built-in'));
    for (const preset of BUILT_IN_PALETTES) appendPalette(preset, preset.title);
    listItems.replaceChildren(...rows);
  };

  /**
   * The saved Palettes as the list shows them: the Workspace's, with the draft's own file as the app
   * last wrote or read it (a save shows at once, before the watcher's read of it arrives).
   */
  const savedPalettes = (): WorkspacePalette[] => {
    const palettes = [...(store.snapshot?.palettes ?? [])];
    const base = draft.base;
    if (base === undefined || builtInPalette(base.name) || draftDir !== store.snapshot?.dir) return palettes;
    const at = palettes.findIndex((p) => p.name === base.name);
    if (at >= 0) palettes[at] = base;
    else {
      palettes.push(base);
      palettes.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    }
    return palettes;
  };

  const renderStrip = (): void => {
    const strip = paletteStrip(draft.families, lookup, {
      onRemove: (id) => setDraft(removeFamily(editableDraft(draft), id), [id]),
      emptyText: 'Click swatches below to add Families. The Palette shows here, darkest to lightest.',
    });
    const families = store.families;
    if (families === undefined || !families.ok) {
      // Every id is drawn hatched until there is a listing; say why rather than "not a Family".
      const why = families === undefined ? 'the Families are still loading' : 'the Families can’t be listed';
      for (const swatch of strip.querySelectorAll<HTMLElement>('.swatch')) swatch.title = `${swatch.dataset['family']}: ${why}`;
    }
    stripSlot.replaceChildren(strip);
  };

  const renderHead = (): void => {
    const preset = draft.base && builtInPalette(draft.base.name);
    presetTitle.hidden = copyButton.hidden = preset === undefined;
    presetTitle.textContent = preset?.title ?? '';
    nameInput.hidden = saveButton.hidden = preset !== undefined;
    if (document.activeElement !== nameInput && nameInput.value !== draft.name) nameInput.value = draft.name;
    strictBox.checked = draft.strict;
    const families = store.families;
    const unknown = families?.ok === true ? draft.families.filter((id) => lookup(id) === undefined).length : 0;
    count.replaceChildren(`${draft.families.length} ${draft.families.length === 1 ? 'Family' : 'Families'}`);
    if (unknown > 0) count.append(h('span', { class: 'pal-unknown', title: 'Ids that are not Families of this Target version (drawn hatched). They are kept until you remove them.' }, ` · ${unknown} unknown`));

    const dirty = isDirty(draft);
    newBuildButton.hidden = draft.base === undefined || dirty || saving;
    saveState.className = 'save-state';
    if (preset) {
      saveState.textContent = 'Built-in · Changes start a Workspace copy';
      return;
    }
    const typed = checkName(draft.name);
    saveButton.disabled = saving || !typed.ok;
    saveButton.title = typed.ok ? 'Save (Ctrl+S)' : typed.problem;
    if (saving) saveState.textContent = 'Saving…';
    else if (!typed.ok && draft.name.trim() !== '') {
      saveState.classList.add('bad');
      saveState.textContent = typed.problem;
    } else if (draft.base !== undefined && !dirty) saveState.textContent = `Saved: palettes/${draft.base.name}.yaml`;
    else if (!dirty && draft.base === undefined) saveState.textContent = typed.ok ? `New Palette: saves as palettes/${typed.name}.yaml` : 'New Palette: give it a name';
    else {
      saveState.classList.add('dirty');
      const parts = ['Unsaved changes'];
      if (typed.ok && draft.base !== undefined && typed.name !== draft.base.name) parts.push(`saves as palettes/${typed.name}.yaml (${draft.base.name} stays)`);
      else if (typed.ok && typed.adjusted) parts.push(`saves as palettes/${typed.name}.yaml`);
      saveState.textContent = parts.join(' · ');
    }
  };

  const renderNotice = (): void => {
    noticeBar.hidden = notice === undefined;
    if (notice === undefined) return noticeBar.replaceChildren();
    const file = code(`palettes/${notice.name}.yaml`);
    const dismiss = h('button', { type: 'button', class: 'quiet small', title: 'Hide this notice', 'aria-label': 'Hide this notice' }, '✕');
    dismiss.addEventListener('click', () => {
      notice = undefined;
      renderNotice();
    });
    if (notice.kind === 'conflict') {
      const reload = h('button', { type: 'button', class: 'small' }, 'Discard mine, show the file');
      reload.addEventListener('click', () => {
        if (draft.base !== undefined) setDraft(draftOf(draft.base));
        notice = undefined;
        renderAll();
      });
      noticeBar.replaceChildren(h('span', {}, file, ' was changed outside the app. Your changes are kept here; Save replaces the file with them.'), reload, dismiss);
    } else {
      noticeBar.replaceChildren(h('span', {}, file, ' was removed outside the app, or can’t be read now. This Palette is kept here as a new one; Save writes it again.'), dismiss);
    }
  };

  const renderAll = (): void => {
    renderList();
    renderHead();
    renderNotice();
    renderStrip();
    picker.picksChanged();
  };

  /** Replaces the draft; `changed` names the only Families that may have been added or removed. */
  const setDraft = (next: PaletteDraft, changed?: readonly string[]): void => {
    const baseChanged = next.base !== draft.base;
    draft = next;
    if (changed === undefined || baseChanged) {
      renderAll();
      return;
    }
    renderList();
    renderHead();
    renderStrip();
    picker.picksChanged(changed);
  };

  // --- Opening, new, leaving -------------------------------------------------------------------

  /** Asks what to do with unsaved changes; resolves true when it is fine to leave the draft. */
  const leaveDraft = async (): Promise<boolean> => {
    if (!isDirty(draft)) return true;
    const typed = checkName(draft.name);
    const what = draft.base !== undefined ? draft.base.name : typed.ok ? `The new Palette ${typed.name}` : 'The new Palette';
    const answer = await new Promise<'save' | 'discard' | 'cancel'>((resolve) => {
      let choice: 'save' | 'discard' | 'cancel' = 'cancel';
      modal.open({
        title: 'Unsaved changes',
        body: [h('p', {}, `${what} has changes that aren’t saved.`)],
        buttons: [
          { label: 'Cancel' },
          { label: 'Discard changes', action: () => void (choice = 'discard') },
          { label: 'Save', primary: true, action: () => void (choice = 'save') },
        ],
        onClose: () => resolve(choice),
      });
    });
    if (answer === 'cancel') return false;
    if (answer === 'discard') return true;
    return save();
  };

  const openPalette = async (name: string): Promise<void> => {
    if (draft.base?.name === name && draftDir === store.snapshot?.dir) return;
    if (!(await leaveDraft())) return;
    const palette = store.palette(name);
    if (palette === undefined) {
      toast.show(['There is no Palette named ', code(name), ' in the Workspace now']);
      return;
    }
    notice = undefined;
    draftDir = store.snapshot?.dir;
    setDraft(draftOf(palette));
  };

  const startNew = async (): Promise<void> => {
    if (!(await leaveDraft())) return;
    notice = undefined;
    draftDir = store.snapshot?.dir;
    setDraft(newDraft());
    nameInput.focus();
  };

  // --- Saving ----------------------------------------------------------------------------------

  /** Saves the draft; resolves true once it is on disk. Tells the owner why when it isn't. */
  const save = async (): Promise<boolean> => {
    if (saving || (draft.base && builtInPalette(draft.base.name))) return false;
    const plan = planSave(draft, (name) => store.palette(name));
    if (plan.kind === 'invalid') {
      toast.show(plan.problem);
      nameInput.focus();
      return false;
    }
    let replace = plan.kind === 'write' && plan.replace;
    if (plan.kind === 'ask-replace' && !(await askReplace(plan.name, plan.existing))) return false;
    if (plan.kind === 'ask-replace') replace = true;

    const name = plan.name;
    const sent = draft;
    saving = true;
    renderHead();
    try {
      let result = await api.savePalette({ name, families: [...sent.families], strict: sent.strict }, replace);
      // Made by someone else since the Workspace was last read: ask, then try once more.
      if (!result.ok && result.reason === 'exists' && !replace) {
        saving = false;
        renderHead();
        if (!(await askReplace(name, store.palette(name)))) return false;
        saving = true;
        renderHead();
        result = await api.savePalette({ name, families: [...sent.families], strict: sent.strict }, true);
      }
      if (!result.ok) {
        toast.show(['Couldn’t save ', code(`palettes/${name}.yaml`), `: ${result.message}`], { duration: 10000 });
        return false;
      }
      // The draft may have changed while saving: it keeps those changes, against what was written.
      draft = { ...draft, base: result.palette, name: draft.name.trim() === sent.name.trim() ? result.palette.name : draft.name };
      draftDir = store.snapshot?.dir;
      notice = undefined;
      toast.show(['Saved ', code(`palettes/${name}.yaml`), ` (${result.palette.families.length} ${result.palette.families.length === 1 ? 'Family' : 'Families'})`]);
      return true;
    } catch (error) {
      toast.show(['Couldn’t save ', code(`palettes/${name}.yaml`), `: ${error instanceof Error ? error.message : String(error)}`], { duration: 10000 });
      return false;
    } finally {
      saving = false;
      nameInput.value = draft.name;
      renderAll();
    }
  };

  const askReplace = (name: string, existing: WorkspacePalette | undefined): Promise<boolean> =>
    modal.confirm(
      `Replace ${name}?`,
      `There is already a Palette named ${name}${existing === undefined ? '' : ` (${existing.families.length} ${existing.families.length === 1 ? 'Family' : 'Families'}${existing.strict ? ', strict' : ''})`}. Saving replaces palettes/${name}.yaml with this one.`,
      'Replace',
    );

  // --- The Workspace changing ------------------------------------------------------------------

  const followWorkspace = (events: readonly WorkspaceEvent[]): void => {
    const snapshot = store.snapshot;
    if (snapshot === undefined) return;
    if (!started) {
      started = true;
      draftDir = snapshot.dir;
      const first = pendingShow !== undefined ? store.palette(pendingShow) : snapshot.palettes[0] ?? BUILT_IN_PALETTES[0];
      if (pendingShow !== undefined && first === undefined) toast.show(['There is no Palette named ', code(pendingShow), ' in the Workspace']);
      pendingShow = undefined;
      draft = first === undefined ? newDraft() : draftOf(first);
      return;
    }
    if (draftDir !== snapshot.dir) {
      // Another Workspace: a saved Palette of the old one means nothing here. Unsaved work stays, as a new Palette.
      draftDir = snapshot.dir;
      notice = undefined;
      if (draft.base && builtInPalette(draft.base.name)) return;
      draft = isDirty(draft) ? { ...draft, base: undefined } : draftOf(snapshot.palettes[0] ?? BUILT_IN_PALETTES[0]);
      return;
    }
    const name = draft.base?.name;
    if (name === undefined || saving) return;
    const outside = events.some((e) => e.type === 'palette' && e.name === name && !e.byApp);
    if (!outside) return;
    const result = followOutsideChange(draft, store.palette(name));
    if (result.kind === 'none') return;
    draft = result.draft;
    if (result.kind === 'reloaded') {
      notice = undefined;
      toast.show([code(`palettes/${name}.yaml`), ' changed outside the app; showing it as it is now']);
    } else notice = { kind: result.kind, name: result.kind === 'gone' ? result.name : name };
  };

  store.subscribe((update) => {
    if (update.snapshot || update.status) followWorkspace(update.events);
    if (update.families) picker.setListing(store.families);
    if (update.snapshot || update.status || update.families) renderAll();
  });

  const loadFamilies = async (): Promise<void> => {
    if (store.families?.ok === true) return;
    loadingFamilies = true;
    if (store.families !== undefined) {
      picker.setListing(undefined);
      renderStrip();
    }
    try {
      await store.loadFamilies();
    } finally {
      loadingFamilies = false;
    }
  };

  // --- Input -----------------------------------------------------------------------------------

  newButton.addEventListener('click', () => void startNew());
  nameInput.addEventListener('input', () => {
    draft = { ...draft, name: nameInput.value };
    renderHead();
    renderList();
  });
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void save();
    }
  });
  nameInput.addEventListener('blur', () => {
    // Show the name it will save as, once the owner is done typing.
    const typed = checkName(nameInput.value);
    if (typed.ok && typed.adjusted && draft.base === undefined) {
      draft = { ...draft, name: typed.name };
      nameInput.value = typed.name;
      renderHead();
    }
  });
  strictBox.addEventListener('change', () => {
    setDraft({ ...editableDraft(draft), strict: strictBox.checked }, []);
  });
  saveButton.addEventListener('click', () => void save());
  copyButton.addEventListener('click', () => {
    setDraft(editableDraft(draft));
    nameInput.select();
  });
  newBuildButton.addEventListener('click', () => {
    if (draft.base !== undefined && !isDirty(draft)) nav.newBuild({ palette: draft.base.name });
  });
  document.addEventListener('keydown', (event) => {
    if (!showing || modal.isOpen || root.hidden) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void save();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      picker.focusSearch();
    }
  });

  // The detail column follows the pointer over any swatch (grid or strip); gaps keep the last one.
  root.addEventListener('mouseover', (event) => {
    const target = event.target as Element;
    if (target.closest('.pk-detail') !== null) return;
    const swatch = target.closest<HTMLElement>('.pk-grid [data-family], .pal-strip [data-family]');
    if (swatch !== null) return picker.hover(swatch.dataset['family']);
    if (target.closest('.pk-grid, .pal-strip') !== null) return;
    picker.hover(undefined);
  });
  root.addEventListener('mouseleave', () => picker.hover(undefined));
  stripSlot.addEventListener('click', (event) => {
    const swatch = (event.target as Element).closest<HTMLElement>('[data-family]');
    if (swatch !== null && (event.target as Element).closest('.remove') === null) picker.focus(swatch.dataset['family']!);
  });

  if (store.snapshot !== undefined) followWorkspace([]);
  picker.setListing(store.families);
  renderAll();

  return {
    request(request) {
      if (!started) {
        pendingShow = request.palette;
        return;
      }
      void openPalette(request.palette);
    },
    shown() {
      showing = true;
      void loadFamilies();
    },
    hidden() {
      showing = false;
    },
    idle: () => !saving && !loadingFamilies,
  };
}

/** `file` is a Palette file of the Workspace in `dir` (`<dir>/palettes/<name>.yaml`). */
function isPaletteFile(file: string, dir: string): boolean {
  const folder = `${dir.replace(/[\\/]+$/, '')}/palettes/`;
  const normal = file.replaceAll('\\', '/');
  return normal.startsWith(folder.replaceAll('\\', '/')) && normal.endsWith('.yaml');
}
