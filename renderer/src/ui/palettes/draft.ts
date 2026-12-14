/**
 * The Palette being edited (a draft), and the decisions about it that don't need the screen:
 * whether it has unsaved changes, what name it saves under, whether saving needs the owner to
 * agree to replace another Palette, and what to do when its file changes outside the app. Pure.
 */

import { builtInPalette } from '../../core/workspace/builtInPalettes.ts';
import { nameProblem, slugify } from '../../core/workspace/names.ts';
import type { WorkspacePalette } from '../../preload/api.ts';

export interface PaletteDraft {
  /** As typed; see `checkName` for what it saves as. */
  readonly name: string;
  /** Family ids in the order picked. Ids the Family listing doesn't know stay until removed. */
  readonly families: readonly string[];
  readonly strict: boolean;
  /** The original built-in or saved Palette, undefined for a new one. */
  readonly base: WorkspacePalette | undefined;
}

export function newDraft(): PaletteDraft {
  return { name: '', families: [], strict: false, base: undefined };
}

export function draftOf(palette: WorkspacePalette): PaletteDraft {
  return { name: palette.name, families: [...palette.families], strict: palette.strict, base: palette };
}

/** Editing a built-in starts an unsaved Workspace copy. */
export function editableDraft(draft: PaletteDraft): PaletteDraft {
  const preset = draft.base && builtInPalette(draft.base.name);
  return preset ? { ...draft, name: `${slugify(preset.title)}-copy`, base: undefined } : draft;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

/** The draft holds the same Palette as `palette` (the order Families were picked in doesn't count). */
export function sameContent(draft: Pick<PaletteDraft, 'name' | 'families' | 'strict'>, palette: WorkspacePalette): boolean {
  return draft.name.trim() === palette.name && draft.strict === palette.strict && sameSet(draft.families, palette.families);
}

/**
 * Whether leaving the draft would lose something: a saved Palette that differs from its file, or a
 * new one with at least one Family (a name alone isn't worth asking about).
 */
export function isDirty(draft: PaletteDraft): boolean {
  if (draft.base === undefined) return draft.families.length > 0;
  return !sameContent(draft, draft.base);
}

/** Adds the Family when it isn't in the draft, removes it when it is. */
export function toggleFamily(draft: PaletteDraft, id: string): PaletteDraft {
  return draft.families.includes(id) ? removeFamily(draft, id) : { ...draft, families: [...draft.families, id] };
}

export function removeFamily(draft: PaletteDraft, id: string): PaletteDraft {
  return { ...draft, families: draft.families.filter((f) => f !== id) };
}

export type NameCheck =
  /** `name` is what it saves as; `adjusted` when that isn't what was typed ("Tudor Cottage" → tudor-cottage). */
  | { readonly ok: true; readonly name: string; readonly adjusted: boolean }
  | { readonly ok: false; readonly problem: string };

/**
 * The name a typed one saves under. A valid name is taken as it is (trimmed); otherwise it is made
 * into one the way Build names are (lowercase words joined by hyphens), when anything is left.
 */
export function checkName(typed: string): NameCheck {
  const trimmed = typed.trim();
  if (trimmed === '') return { ok: false, problem: 'Give the Palette a name, like tudor-cottage' };
  if (nameProblem(trimmed) === undefined) return { ok: true, name: trimmed, adjusted: trimmed !== typed };
  const slug = slugify(trimmed);
  if (slug !== '' && nameProblem(slug) === undefined) return { ok: true, name: slug, adjusted: true };
  return { ok: false, problem: `A Palette name is lowercase letters and digits in words joined by hyphens, like tudor-cottage` };
}

export type SavePlan =
  | { readonly kind: 'invalid'; readonly problem: string }
  /** Write it; `replace` when the file is this draft's own (or a Palette the owner agreed to replace). */
  | { readonly kind: 'write'; readonly name: string; readonly replace: boolean }
  /** Another saved Palette already has the name: ask before replacing it. */
  | { readonly kind: 'ask-replace'; readonly name: string; readonly existing: WorkspacePalette };

/**
 * How to save the draft. Saving under the name it was opened as overwrites its own file; under a
 * new name it writes a new file and the old one stays; a name another Palette has needs a yes.
 */
export function planSave(draft: PaletteDraft, savedPalette: (name: string) => WorkspacePalette | undefined): SavePlan {
  const checked = checkName(draft.name);
  if (!checked.ok) return { kind: 'invalid', problem: checked.problem };
  const name = checked.name;
  if (draft.base?.name === name) return { kind: 'write', name, replace: true };
  const existing = savedPalette(name);
  if (existing !== undefined) return { kind: 'ask-replace', name, existing };
  return { kind: 'write', name, replace: false };
}

export type OutsideChange =
  /** Nothing to do (a new draft, or the file is as the draft last knew it). */
  | { readonly kind: 'none' }
  /** The draft had no changes of its own (or the same ones): it now shows the file. */
  | { readonly kind: 'reloaded'; readonly draft: PaletteDraft }
  /** The file changed and so did the draft: the draft keeps its changes; its base is the new file. */
  | { readonly kind: 'conflict'; readonly draft: PaletteDraft }
  /** The file is gone (removed, or can't be read now): the draft keeps everything as a new Palette. */
  | { readonly kind: 'gone'; readonly draft: PaletteDraft; readonly name: string };

function samePalette(a: WorkspacePalette, b: WorkspacePalette): boolean {
  return a.name === b.name && a.strict === b.strict && a.families.length === b.families.length && a.families.every((f, i) => f === b.families[i]);
}

/**
 * What a change to the draft's file made outside the app means for the draft. `onDisk` is the
 * Palette as the Workspace now has it, undefined when it is gone or can't be read.
 */
export function followOutsideChange(draft: PaletteDraft, onDisk: WorkspacePalette | undefined): OutsideChange {
  const base = draft.base;
  if (base === undefined) return { kind: 'none' };
  if (onDisk === undefined) return { kind: 'gone', draft: { ...draft, base: undefined }, name: base.name };
  if (samePalette(onDisk, base)) return { kind: 'none' };
  if (!isDirty(draft)) return { kind: 'reloaded', draft: draftOf(onDisk) };
  // The owner made the same change the file got: nothing is lost either way.
  if (sameContent(draft, onDisk)) return { kind: 'reloaded', draft: { ...draft, name: onDisk.name, base: onDisk } };
  return { kind: 'conflict', draft: { ...draft, base: onDisk } };
}
