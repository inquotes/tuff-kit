import { describe, expect, it } from 'vitest';
import type { WorkspaceBrief } from '../../preload/api.ts';
import { addPictures, briefInputOf, checkDraft, draftChanged, draftFromBrief, emptyDraft, sizeFieldProblem, type DraftContext } from './briefDraft.ts';

const brief: WorkspaceBrief = {
  name: 'cottage',
  palette: 'tudor-cottage',
  size: { width: 9, height: 12, depth: 9 },
  style: 'tudor cottage',
  references: ['refs/front.png'],
  body: 'A small cottage.\n',
};

const newContext: DraftContext = { isNew: true, takenNames: new Set(['cottage', 'tower']), palettes: new Set(['tudor-cottage', 'nether-keep']) };
const editContext: DraftContext = { isNew: false, takenNames: new Set(['cottage']), palettes: new Set(['tudor-cottage']), originalPalette: 'tudor-cottage' };

describe('checkDraft', () => {
  it('starts without limits and lets an existing Brief return to automatic sizing', () => {
    const draft = { ...emptyDraft('nether-keep'), name: 'barn' };
    expect(draft).toMatchObject({ width: '', height: '', depth: '' });
    expect(checkDraft(draft, newContext).ok).toBe(true);
    expect(briefInputOf(draft)).not.toHaveProperty('size');
    expect(draftFromBrief(briefInputOf(draft))).toEqual(draft);
    const edited = { ...draftFromBrief(brief), width: '', height: ' ', depth: '' };
    expect(draftChanged(edited, draftFromBrief(brief))).toBe(true);
    expect(checkDraft(edited, editContext).ok).toBe(true);
    expect(briefInputOf(edited)).not.toHaveProperty('size');
  });

  it('keeps a footprint without asking for a height', () => {
    const draft = { ...emptyDraft('nether-keep'), name: 'barn', width: '19', depth: '20' };
    expect(checkDraft(draft, newContext).ok).toBe(true);
    const input = briefInputOf(draft);
    expect(input.size).toStrictEqual({ width: 19, depth: 20 });
    expect(draftFromBrief(input)).toEqual(draft);
  });

  it('wants a name, a valid one, and a free one', () => {
    expect(checkDraft(emptyDraft('nether-keep'), newContext).problems.name).toMatch(/name/);
    const bad = checkDraft({ ...emptyDraft('nether-keep'), name: 'Tudor Barn' }, newContext);
    expect(bad.problems.name).toMatch(/lowercase/);
    expect(bad.suggestedName).toBe('tudor-barn');
    expect(checkDraft({ ...emptyDraft('nether-keep'), name: 'cottage' }, newContext).problems.name).toBe('There is already a Build named cottage');
  });

  it('does not suggest a name that is taken', () => {
    expect(checkDraft({ ...emptyDraft('nether-keep'), name: 'Cottage' }, newContext).suggestedName).toBeUndefined();
  });

  it('ignores the name when editing (it is the folder)', () => {
    expect(checkDraft(draftFromBrief(brief), editContext).ok).toBe(true);
  });

  it('wants size limits that are positive whole numbers', () => {
    const check = checkDraft({ ...emptyDraft('nether-keep'), name: 'barn', width: '0', height: '2.5', depth: '' }, newContext);
    expect(check.problems.size).toBe('Width must be 1 or more; Height "2.5" is not a whole number. Size limits are whole numbers of blocks.');
    expect(sizeFieldProblem(' 12 ')).toBeUndefined();
    expect(sizeFieldProblem('-3')).toBe('"-3" is not a whole number');
    expect(sizeFieldProblem('99999')).toMatch(/at most/);
  });

  it('accepts a built-in even with no Workspace Palettes and still requires a selection', () => {
    expect(checkDraft({ ...emptyDraft(''), name: 'barn' }, newContext).problems.palette).toBe('Choose a Palette');
    expect(checkDraft({ ...emptyDraft('builtin:ember-forge'), name: 'barn' }, { ...newContext, palettes: new Set() }).ok).toBe(true);
    expect(checkDraft({ ...emptyDraft('gone'), name: 'barn' }, newContext).problems.palette).toMatch(/no Palette named gone/);
  });

  it('refuses a Palette that is gone, saying how to fix it when the Brief already named it', () => {
    const check = checkDraft(draftFromBrief({ ...brief, palette: 'gone' }), { ...editContext, originalPalette: 'gone' });
    expect(check.ok).toBe(false);
    expect(check.problems.palette).toMatch(/no Palette named gone in palettes\/ any more: choose another, or make gone again/);
  });
});

describe('Build type and validation', () => {
  const defaults = { enabled: true, production: true, containment: true };
  const initial = draftFromBrief(brief);

  it('requires a measurement only while simulation is on for a functional Build', () => {
    const validation = { enabled: true, production: false, containment: false };
    for (const buildType of ['technical', 'both'] as const) {
      expect(checkDraft({ ...initial, buildType, validation }, editContext).problems.validation).toMatch(/at least one measurement/);
      expect(checkDraft({ ...initial, buildType, validation: { ...validation, enabled: false } }, editContext).ok).toBe(true);
    }
    expect(checkDraft({ ...initial, validation }, editContext).ok).toBe(true);
  });

  it('keeps legacy fields absent and clears hidden options when saving another type', () => {
    expect(briefInputOf(initial)).toStrictEqual(brief);
    const technical = { ...initial, buildType: 'technical' as const, palette: '' };
    expect(draftChanged(technical, initial)).toBe(true);
    expect(checkDraft(technical, editContext).ok).toBe(true);
    expect(briefInputOf(technical)).toStrictEqual({ ...brief, buildType: 'technical', palette: '', style: '', validation: defaults });
    expect(checkDraft({ ...technical, palette: 'gone' }, editContext).ok).toBe(false);
    expect(checkDraft({ ...technical, buildType: 'both' }, editContext).ok).toBe(false);
    const restored = { ...initial, validation: { ...defaults, target: '200/h' } };
    expect(briefInputOf(restored)).toStrictEqual(brief);
    expect(draftChanged(restored, initial)).toBe(false);
  });

  it('keeps the Style and Palette for Both and tracks each preference independently', () => {
    const both = { ...initial, buildType: 'both' as const };
    expect(briefInputOf(both)).toStrictEqual({ ...brief, buildType: 'both', validation: defaults });
    expect(draftChanged({ ...both, validation: defaults }, both)).toBe(false);
    for (const change of [{ enabled: false }, { production: false }, { containment: false }, { target: '200/h' }, { conditions: 'Day' }]) {
      const edited = { ...both, validation: { ...defaults, ...change } };
      expect(draftChanged(edited, both)).toBe(true);
      expect(draftFromBrief(briefInputOf(edited))).toStrictEqual(edited);
    }
    const validation = { ...defaults, target: '  ', conditions: '  Day\nNo players  ' };
    expect(briefInputOf({ ...both, validation }).validation).toStrictEqual({ ...defaults, conditions: 'Day\nNo players' });
  });
});

describe('draftChanged', () => {
  const initial = draftFromBrief(brief);
  it('is false for the same contents, and for spaces around a number', () => {
    expect(draftChanged({ ...initial }, initial)).toBe(false);
    expect(draftChanged({ ...initial, width: ' 9 ' }, initial)).toBe(false);
  });
  it('is true for any field, a removed reference, or an added picture', () => {
    expect(draftChanged({ ...initial, body: 'x' }, initial)).toBe(true);
    expect(draftChanged({ ...initial, references: [] }, initial)).toBe(true);
    expect(draftChanged({ ...initial, palette: 'nether-keep' }, initial)).toBe(true);
    expect(draftChanged(addPictures(initial, [{ path: '/p/a.png' }]).draft, initial)).toBe(true);
  });
});

describe('addPictures', () => {
  it('adds pictures once and turns away other files, with why', () => {
    const first = addPictures(emptyDraft(), [{ path: '/home/me/Front View.PNG' }, { path: '/home/me/notes.txt' }, { path: '' }]);
    expect(first.draft.added.map((a) => a.name)).toEqual(['Front View.PNG']);
    expect(first.rejected).toEqual(['notes.txt is not a picture (png, jpg, jpeg, webp, gif)', 'a dropped item that is not a file on disk']);
    const again = addPictures(first.draft, [{ path: '/home/me/Front View.PNG' }, { path: 'C:\\pics\\door.jpg' }]);
    expect(again.draft.added.map((a) => a.name)).toEqual(['Front View.PNG', 'door.jpg']);
  });
});

describe('briefInputOf', () => {
  it('trims the name, style and sizes, keeps the idea as typed, and lists pictures to copy', () => {
    const draft = addPictures({ ...emptyDraft('nether-keep'), name: ' barn ', width: ' 7', height: '5 ', depth: '7', style: ' rustic ', body: '  big doors\n' }, [{ path: '/p/a.png' }]).draft;
    expect(briefInputOf(draft)).toEqual({
      name: 'barn',
      palette: 'nether-keep',
      size: { width: 7, height: 5, depth: 7 },
      style: 'rustic',
      body: '  big doors\n',
      references: [],
      addPictures: ['/p/a.png'],
    });
  });
});
