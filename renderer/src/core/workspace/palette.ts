/**
 * A Palette: a short, hand-picked list of Families a Build is meant to use, saved
 * as `palettes/<name>.yaml` in the Workspace:
 *
 *   name: tudor-cottage
 *   version: "26.3"
 *   families: [cobblestone, andesite, tuff, spruce]
 *   strict: false
 */
import { nameProblem } from './names.ts';
import { checkKeys, flowList, parseMapping, sourceOf, WorkspaceFileError } from './yaml.ts';

export interface Palette {
  /** Workspace file slug or a built-in identifier like `builtin:mosswood`. */
  readonly name: string;
  /** Target version the Families were picked from ("26.3"). */
  readonly version: string;
  /** Family ids (`spruce`, `white_concrete`), in the order picked. */
  readonly families: readonly string[];
  /** true: only these Families; false: a Run may add a few bridging blocks. */
  readonly strict: boolean;
}

const KEYS = ['name', 'version', 'families', 'strict'] as const;
const FAMILY_ID = /^[a-z0-9_]+$/;
const VERSION = /^\d+(?:\.\d+)*(?:[-+][0-9A-Za-z.-]+)?$/;

/** Parses a Palette file. `file` names it in error messages. Throws a `WorkspaceFileError`. */
export function parsePalette(text: string, file: string): Palette {
  const { data, doc } = parseMapping(text, file);
  checkKeys(data, KEYS, file);
  return checkPalette(
    {
      name: data['name'],
      version: typeof data['version'] === 'number' ? (sourceOf(doc, 'version') ?? String(data['version'])) : data['version'],
      families: data['families'],
      strict: data['strict'] ?? false,
    },
    file,
  );
}

/** Checks a Palette's fields; returns it with its own copies of them. */
export function checkPalette(p: { name: unknown; version: unknown; families: unknown; strict: unknown }, file: string): Palette {
  const fail = (problem: string): never => {
    throw new WorkspaceFileError(file, problem);
  };
  if (typeof p.name !== 'string') fail('"name" is missing (the Palette\'s name, like tudor-cottage)');
  const name = p.name as string;
  const bad = nameProblem(name);
  if (bad) fail(`"name": ${bad}`);
  if (typeof p.version !== 'string' || !VERSION.test(p.version)) fail('"version" must be the Target version, like "26.3"');
  if (!Array.isArray(p.families)) fail('"families" must be a list of Family ids, like [spruce, cobblestone]');
  const families = p.families as unknown[];
  const seen = new Set<string>();
  families.forEach((f, i) => {
    if (typeof f !== 'string' || !FAMILY_ID.test(f)) fail(`"families" entry ${i + 1} (${JSON.stringify(f)}) is not a Family id like spruce or white_concrete`);
    if (seen.has(f as string)) fail(`"families" lists ${f as string} twice`);
    seen.add(f as string);
  });
  if (typeof p.strict !== 'boolean') fail('"strict" must be true or false');
  return { name, version: p.version as string, families: [...(families as string[])], strict: p.strict as boolean };
}

/** Writes a Palette in the spec's style: the Families as one inline list. */
export function serializePalette(palette: Palette): string {
  const p = checkPalette(palette, `palette ${palette.name}`);
  return [`name: ${p.name}`, `version: ${JSON.stringify(p.version)}`, `families: ${flowList(p.families)}`, `strict: ${p.strict}`, ''].join('\n');
}
