import { describe, expect, it } from 'vitest';
import type { WorkspacePalette } from '../../preload/api.ts';
import { BUILT_IN_PALETTES } from '../../core/workspace/builtInPalettes.ts';
import { checkName, draftOf, editableDraft, followOutsideChange, isDirty, newDraft, planSave, removeFamily, toggleFamily } from './draft.ts';

const palette = (name: string, families: string[], strict = false): WorkspacePalette => ({ name, version: '26.3', families, strict });
const tudor = palette('tudor-cottage', ['spruce', 'cobblestone', 'calcite']);

describe('unsaved changes', () => {
  it('leaves built-ins untouched and asks before replacing a previous Workspace copy', () => {
    const original = draftOf(BUILT_IN_PALETTES[0]);
    const copy = toggleFamily(editableDraft(original), 'stone');
    expect(isDirty(original)).toBe(false);
    expect(isDirty(copy)).toBe(true);
    expect(copy.base).toBeUndefined();
    expect(planSave(copy, () => undefined)).toEqual({ kind: 'write', name: 'mosswood-copy', replace: false });
    expect(planSave(copy, (name) => palette(name, ['tuff'])).kind).toBe('ask-replace');
    const local = draftOf(tudor);
    expect(editableDraft(local)).toBe(local);
  });

  it('a new draft has changes once it has a Family; a name alone is not worth asking about', () => {
    expect(isDirty(newDraft())).toBe(false);
    expect(isDirty({ ...newDraft(), name: 'brick-row' })).toBe(false);
    expect(isDirty(toggleFamily(newDraft(), 'brick'))).toBe(true);
  });

  it('a saved Palette has changes when its name, strict or Families differ from the file', () => {
    const draft = draftOf(tudor);
    expect(isDirty(draft)).toBe(false);
    expect(isDirty({ ...draft, strict: true })).toBe(true);
    expect(isDirty({ ...draft, name: 'tudor-house' })).toBe(true);
    expect(isDirty(toggleFamily(draft, 'tuff'))).toBe(true);
    expect(isDirty(removeFamily(draft, 'spruce'))).toBe(true);
  });

  it('removing and adding a Family back is no change, though the order moved', () => {
    const draft = toggleFamily(toggleFamily(draftOf(tudor), 'spruce'), 'spruce');
    expect(draft.families).toEqual(['cobblestone', 'calcite', 'spruce']);
    expect(isDirty(draft)).toBe(false);
  });

  it('keeps ids the Family listing does not know', () => {
    const draft = draftOf(palette('nether-keep', ['blackstone', 'not_a_family']));
    expect(toggleFamily(draft, 'basalt').families).toEqual(['blackstone', 'not_a_family', 'basalt']);
    expect(removeFamily(draft, 'not_a_family').families).toEqual(['blackstone']);
  });
});

describe('names', () => {
  it('takes a valid name, and makes one from free text', () => {
    expect(checkName('tudor-cottage')).toEqual({ ok: true, name: 'tudor-cottage', adjusted: false });
    expect(checkName(' tudor-cottage ')).toEqual({ ok: true, name: 'tudor-cottage', adjusted: true });
    expect(checkName('Tudor Cottage!')).toEqual({ ok: true, name: 'tudor-cottage', adjusted: true });
    expect(checkName('brick_row')).toEqual({ ok: true, name: 'brick-row', adjusted: true });
  });

  it('refuses an empty name or one with nothing usable', () => {
    expect(checkName('   ').ok).toBe(false);
    expect(checkName('!!!').ok).toBe(false);
  });
});

describe('saving', () => {
  const saved = new Map([tudor, palette('nether-keep', ['blackstone'])].map((p) => [p.name, p]));
  const lookup = (name: string) => saved.get(name);

  it('overwrites its own file', () => {
    expect(planSave(toggleFamily(draftOf(tudor), 'tuff'), lookup)).toEqual({ kind: 'write', name: 'tudor-cottage', replace: true });
  });

  it('writes a new file under a new name; the old one stays', () => {
    expect(planSave({ ...draftOf(tudor), name: 'tudor-house' }, lookup)).toEqual({ kind: 'write', name: 'tudor-house', replace: false });
    expect(planSave({ ...newDraft(), name: 'Brick Row', families: ['brick'] }, lookup)).toEqual({ kind: 'write', name: 'brick-row', replace: false });
  });

  it('asks before taking the name of another saved Palette', () => {
    const plan = planSave({ ...draftOf(tudor), name: 'nether-keep' }, lookup);
    expect(plan).toMatchObject({ kind: 'ask-replace', name: 'nether-keep' });
    expect(planSave({ ...newDraft(), name: 'tudor-cottage' }, lookup)).toMatchObject({ kind: 'ask-replace' });
  });

  it('refuses a name it cannot use', () => {
    expect(planSave({ ...newDraft(), name: '' }, lookup).kind).toBe('invalid');
  });
});

describe('the file changing outside the app', () => {
  it('shows the new file when the draft had no changes', () => {
    const changed = palette('tudor-cottage', ['spruce', 'tuff'], true);
    expect(followOutsideChange(draftOf(tudor), changed)).toEqual({ kind: 'reloaded', draft: draftOf(changed) });
  });

  it('keeps the owner\'s changes when both changed, against the new file', () => {
    const changed = palette('tudor-cottage', ['spruce', 'tuff']);
    const mine = toggleFamily(draftOf(tudor), 'deepslate');
    const result = followOutsideChange(mine, changed);
    expect(result.kind).toBe('conflict');
    if (result.kind !== 'conflict') return;
    expect(result.draft.families).toEqual(mine.families);
    expect(result.draft.base).toBe(changed);
    expect(isDirty(result.draft)).toBe(true);
  });

  it('is no conflict when the file got the change the owner made', () => {
    const mine = toggleFamily(draftOf(tudor), 'tuff');
    const result = followOutsideChange(mine, palette('tudor-cottage', ['tuff', 'spruce', 'cobblestone', 'calcite']));
    expect(result.kind).toBe('reloaded');
    if (result.kind === 'reloaded') expect(isDirty(result.draft)).toBe(false);
  });

  it('keeps everything as a new Palette when the file is gone', () => {
    const result = followOutsideChange(draftOf(tudor), undefined);
    expect(result).toMatchObject({ kind: 'gone', name: 'tudor-cottage' });
    if (result.kind !== 'gone') return;
    expect(result.draft).toMatchObject({ name: 'tudor-cottage', families: tudor.families, base: undefined });
    expect(isDirty(result.draft)).toBe(true);
  });

  it('ignores a file that reads the same (the app\'s own save) and new drafts', () => {
    expect(followOutsideChange(draftOf(tudor), palette('tudor-cottage', [...tudor.families]))).toEqual({ kind: 'none' });
    expect(followOutsideChange(newDraft(), tudor)).toEqual({ kind: 'none' });
  });
});
