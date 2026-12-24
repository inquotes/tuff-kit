/**
 * The Brief form's contents while the owner edits them, pure: checking them, telling whether they
 * changed, and turning them into the `BriefInput` that `createBuild` / `updateBrief` take.
 */

import type { BriefInput, WorkspaceBrief } from '../../preload/api.ts';
import { validationFor, validationProblem, type BuildType, type ValidationPreferences } from '../../core/workspace/brief.ts';
import { builtInPalette } from '../../core/workspace/builtInPalettes.ts';
import { nameProblem, slugify } from '../../core/workspace/names.ts';
import { sizeLimitOf } from '../../core/workspace/size.ts';

export const BUILD_TYPES = {
  architectural: { label: 'Architectural', hint: 'Design the appearance and layout.' },
  technical: { label: 'Technical', hint: 'Function only, without decoration.' },
  both: { label: 'Both', hint: 'Design the mechanism and its architecture together.' },
} satisfies Record<BuildType, { label: string; hint: string }>;

/** A picture picked or dropped, to be copied into `refs/` on save. */
export interface AddedPicture {
  /** Absolute path. */
  readonly path: string;
  /** Its file name, for showing. */
  readonly name: string;
  /** A Blob URL for a preview when the window has the bytes (a dropped file); otherwise none. */
  readonly preview?: string;
}

export interface BriefDraft {
  readonly name: string;
  readonly buildType?: BuildType;
  /** Kept while switching types, even when the validation controls are hidden. */
  readonly validation?: ValidationPreferences;
  readonly palette: string;
  /** As typed, so a half-typed number can be shown and checked. */
  readonly width: string;
  readonly height: string;
  readonly depth: string;
  readonly style: string;
  readonly body: string;
  /** References already in the Brief that are kept (`refs/front.png`). */
  readonly references: readonly string[];
  readonly added: readonly AddedPicture[];
}

export const PICTURE_EXTENSIONS: readonly string[] = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
const MAX_SIZE = 4096;

export function emptyDraft(palette = ''): BriefDraft {
  return {
    name: '',
    palette,
    width: '',
    height: '',
    depth: '',
    style: '',
    body: '',
    references: [],
    added: [],
  };
}

export function draftFromBrief(brief: WorkspaceBrief): BriefDraft {
  return {
    name: brief.name,
    ...(brief.buildType === undefined ? {} : { buildType: brief.buildType }),
    ...(brief.validation === undefined ? {} : { validation: brief.validation }),
    palette: brief.palette,
    width: String(brief.size?.width ?? ''),
    height: String(brief.size?.height ?? ''),
    depth: String(brief.size?.depth ?? ''),
    style: brief.style,
    body: brief.body,
    references: [...brief.references],
    added: [],
  };
}

export interface DraftContext {
  /** A new Build (the name must be free) or the Brief of an existing one (the name is fixed). */
  readonly isNew: boolean;
  /** Names of the Builds in the Workspace. */
  readonly takenNames: ReadonlySet<string>;
  /** Names of the Palettes in the Workspace. */
  readonly palettes: ReadonlySet<string>;
  /** The Palette the Brief named when the form opened (editing only). */
  readonly originalPalette?: string;
}

export interface DraftCheck {
  /** Field → what is wrong; saving is refused while any is set. */
  readonly problems: { readonly name?: string; readonly palette?: string; readonly size?: string; readonly validation?: string };
  /** A valid name close to what was typed, when the typed one isn't valid. */
  readonly suggestedName?: string;
  readonly ok: boolean;
}

/** Why a size field's text isn't a size limit, or undefined. */
export function sizeFieldProblem(text: string): string | undefined {
  const t = text.trim();
  if (t === '') return undefined;
  if (!/^\d+$/.test(t)) return `"${t}" is not a whole number`;
  const n = Number(t);
  if (n < 1) return 'must be 1 or more';
  if (n > MAX_SIZE) return `must be at most ${MAX_SIZE}`;
  return undefined;
}

export function checkDraft(draft: BriefDraft, context: DraftContext): DraftCheck {
  const problems: { name?: string; palette?: string; size?: string; validation?: string } = {};
  let suggestedName: string | undefined;

  if (context.isNew) {
    const name = draft.name.trim();
    if (name === '') problems.name = 'Give the Build a name';
    else {
      const bad = nameProblem(name);
      if (bad !== undefined) {
        problems.name = 'Use lowercase letters, digits and single hyphens (it is also the folder’s name)';
        const slug = slugify(name);
        if (slug !== '' && slug !== name && !context.takenNames.has(slug)) suggestedName = slug;
      } else if (context.takenNames.has(name)) problems.name = `There is already a Build named ${name}`;
    }
  }

  if (draft.palette === '') {
    if (draft.buildType !== 'technical') problems.palette = 'Choose a Palette';
  } else if (!builtInPalette(draft.palette) && !context.palettes.has(draft.palette)) {
    // The app writes only Briefs whose Palette exists (main refuses others too): choose one, or make it again in Palettes.
    problems.palette =
      !context.isNew && draft.palette === context.originalPalette
        ? `There is no Palette named ${draft.palette} in palettes/ any more: choose another, or make ${draft.palette} again in Palettes`
        : `There is no Palette named ${draft.palette} in palettes/`;
  }

  const sizeProblems = (
    [
      ['Width', draft.width],
      ['Height', draft.height],
      ['Depth', draft.depth],
    ] as const
  )
    .map(([label, text]) => {
      const bad = sizeFieldProblem(text);
      return bad === undefined ? undefined : `${label} ${bad}`;
    })
    .filter((p): p is string => p !== undefined);
  if (sizeProblems.length > 0) problems.size = `${sizeProblems.join('; ')}. Size limits are whole numbers of blocks.`;
  if (draft.buildType === 'technical' || draft.buildType === 'both') {
    const problem = validationProblem(validationFor(draft));
    if (problem) problems.validation = problem;
  }

  const ok = Object.keys(problems).length === 0;
  return { problems, ok, ...(suggestedName === undefined ? {} : { suggestedName }) };
}

/** Whether the draft differs from what the form started with. */
export function draftChanged(draft: BriefDraft, initial: BriefDraft): boolean {
  if (draft.added.length > 0) return true;
  const type = draft.buildType ?? 'architectural';
  if (type !== (initial.buildType ?? 'architectural')) return true;
  if (type !== 'technical' && draft.style !== initial.style) return true;
  if (type !== 'architectural') {
    const a = validationFor(draft);
    const b = validationFor(initial);
    const checks = ['enabled', 'production', 'containment', 'target', 'conditions'] as const;
    if (checks.some((key) => (a[key] ?? '') !== (b[key] ?? ''))) return true;
  }
  const fields = ['name', 'palette', 'body'] as const;
  if (fields.some((f) => draft[f] !== initial[f])) return true;
  const sizes = ['width', 'height', 'depth'] as const;
  if (sizes.some((f) => draft[f].trim() !== initial[f].trim())) return true;
  return draft.references.length !== initial.references.length || draft.references.some((r, i) => r !== initial.references[i]);
}

/** What `createBuild` / `updateBrief` take. Check the draft first: this assumes it is valid. */
export function briefInputOf(draft: BriefDraft): BriefInput {
  const limit = (text: string) => text.trim() === '' ? undefined : Number(text);
  const size = sizeLimitOf({ width: limit(draft.width), height: limit(draft.height), depth: limit(draft.depth) });
  const { enabled, production, containment, target, conditions } = validationFor(draft);
  const validation = {
    enabled, production, containment,
    ...(target?.trim() ? { target: target.trim() } : {}),
    ...(conditions?.trim() ? { conditions: conditions.trim() } : {}),
  };
  return {
    name: draft.name.trim(),
    ...(draft.buildType === undefined ? {} : { buildType: draft.buildType }),
    ...(draft.buildType === 'technical' || draft.buildType === 'both' ? { validation } : {}),
    palette: draft.palette,
    ...(size === undefined ? {} : { size }),
    style: draft.buildType === 'technical' ? '' : draft.style.trim(),
    body: draft.body,
    references: [...draft.references],
    ...(draft.added.length === 0 ? {} : { addPictures: draft.added.map((p) => p.path) }),
  };
}

/** The file name of a path, either separator. */
export function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** Why a file can't be a reference picture (by its name), or undefined. */
export function pictureProblem(path: string): string | undefined {
  const name = fileNameOf(path);
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (!PICTURE_EXTENSIONS.includes(ext)) return `${name} is not a picture (${PICTURE_EXTENSIONS.join(', ')})`;
  return undefined;
}

/** Adds pictures (paths) not already added; returns the new draft and what was turned away, with why. */
export function addPictures(
  draft: BriefDraft,
  pictures: readonly { readonly path: string; readonly preview?: string }[],
): { draft: BriefDraft; rejected: string[] } {
  const rejected: string[] = [];
  const added = [...draft.added];
  for (const picture of pictures) {
    if (picture.path === '') {
      rejected.push('a dropped item that is not a file on disk');
      continue;
    }
    const bad = pictureProblem(picture.path);
    if (bad !== undefined) rejected.push(bad);
    else if (!added.some((a) => a.path === picture.path)) {
      added.push({ path: picture.path, name: fileNameOf(picture.path), ...(picture.preview === undefined ? {} : { preview: picture.preview }) });
    }
  }
  return { draft: { ...draft, added }, rejected };
}
