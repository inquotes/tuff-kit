/**
 * Names inside a Workspace: Build and Palette names (which are also folder and file
 * names), Version file names, and the name stored inside a Version's Schematic.
 */

/** Folder and file names of the Workspace layout (see the spec's "Workspace and Build folder"). */
export const LAYOUT = {
  palettes: 'palettes',
  builds: 'builds',
  brief: 'brief.md',
  refs: 'refs',
  buildScript: 'build.ts',
  scratch: 'scratch',
  packageJson: 'package.json',
} as const;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_NAME = 64;

/**
 * Why `name` can't be a Build or Palette name, or undefined when it can. A name is
 * its folder (or file) slug: lowercase letters and digits in words joined by single
 * hyphens, at most 64 characters (`cottage`, `tudor-cottage`). No underscores, so
 * `<name>_v001` always splits back unambiguously; nothing that is unsafe or
 * case-sensitive as a file name on any system.
 */
export function nameProblem(name: string): string | undefined {
  if (name === '') return 'the name is empty';
  if (name.length > MAX_NAME) return `"${name}" is longer than ${MAX_NAME} characters`;
  if (!SLUG.test(name)) return `"${name}" may only hold lowercase letters, digits and single hyphens between them (like "tudor-cottage")`;
  return undefined;
}

export function isValidName(name: string): boolean {
  return nameProblem(name) === undefined;
}

/** A valid name made from free text ("Tudor Cottage!" → "tudor-cottage"), or '' when nothing usable is left. */
export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_NAME)
    .replace(/-+$/, '');
}

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------

export type VersionFileKind = 'schematic' | 'notes' | 'feedback';

const SUFFIX: Record<VersionFileKind, string> = {
  schematic: '.litematic',
  notes: '.notes.md',
  feedback: '.feedback.md',
};

function checkVersionNumber(n: number): void {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError(`A Version number is a whole number from 1 up, not ${n}`);
}

/** `cottage_v001`; numbers past 999 just grow (`cottage_v1000`). */
export function versionId(build: string, n: number): string {
  checkVersionNumber(n);
  return `${build}_v${String(n).padStart(3, '0')}`;
}

/** `cottage_v001.litematic`, `cottage_v001.notes.md`, `cottage_v001.feedback.md`. */
export function versionFileName(build: string, n: number, kind: VersionFileKind): string {
  return versionId(build, n) + SUFFIX[kind];
}

export function versionFileNames(build: string, n: number): Record<VersionFileKind, string> {
  return {
    schematic: versionFileName(build, n, 'schematic'),
    notes: versionFileName(build, n, 'notes'),
    feedback: versionFileName(build, n, 'feedback'),
  };
}

const VERSION_FILE = /^([a-z0-9]+(?:-[a-z0-9]+)*)_v(\d{3,})(\.litematic|\.notes\.md|\.feedback\.md)$/;

/**
 * Reads a Version file name back: `cottage_v002.notes.md` → cottage, 2, notes.
 * Undefined for anything else, including names not written the way `versionFileName`
 * writes them (`cottage_v2.litematic`, `cottage_v0002.litematic`).
 */
export function parseVersionFileName(fileName: string): { build: string; number: number; kind: VersionFileKind } | undefined {
  const m = VERSION_FILE.exec(fileName);
  if (!m) return undefined;
  const [, build, digits, suffix] = m;
  const number = Number(digits);
  if (number < 1 || versionId(build!, number) !== `${build}_v${digits}` || build!.length > MAX_NAME) return undefined;
  const kind = (Object.keys(SUFFIX) as VersionFileKind[]).find((k) => SUFFIX[k] === suffix)!;
  return { build: build!, number, kind };
}

/** The name stored inside a Version's Schematic, shown by Litematica in game: `tudor-cottage`, 1 → "Tudor Cottage v001". */
export function versionDisplayName(build: string, n: number): string {
  const words = build.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  return `${words.join(' ')} v${versionId(build, n).slice(build.length + 2)}`;
}

/** The number the next Run's Version gets: one past the highest ever used. The sequence never restarts. */
export function nextVersionNumber(existing: Iterable<number>): number {
  let max = 0;
  for (const n of existing) max = Math.max(max, n);
  return max + 1;
}
