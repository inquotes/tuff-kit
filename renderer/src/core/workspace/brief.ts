/**
 * A Brief: what I hand over for one Build, saved as `builds/<name>/brief.md`. YAML
 * frontmatter, then the idea in my own words:
 *
 *   ---
 *   name: cottage
 *   palette: tudor-cottage
 *   size: 9x12x9
 *   style: tudor cottage
 *   references: [refs/front.png]
 *   ---
 *   A small two-room cottage on a stone base…
 */
import { builtInPalette } from './builtInPalettes.ts';
import { nameProblem } from './names.ts';
import { formatSize, parseSize, sizeLimitOf, type SizeLimit } from './size.ts';
import { checkKeys, flowList, parseMapping, scalar, WorkspaceFileError } from './yaml.ts';

export type BuildType = 'architectural' | 'technical' | 'both';

export interface ValidationPreferences {
  readonly enabled: boolean;
  readonly production: boolean;
  readonly containment: boolean;
  readonly target?: string;
  readonly conditions?: string;
}

export interface Brief {
  /** The Build's name, which is also its folder's name. */
  readonly name: string;
  /** A Brief without a type is architectural. */
  readonly buildType?: BuildType;
  readonly validation?: ValidationPreferences;
  /** Workspace Palette name, built-in identifier, or '' for a technical Build without a Palette. */
  readonly palette: string;
  /** Omit to let the agent choose all three dimensions from the idea. */
  readonly size?: SizeLimit;
  /** Free text until style guides exist. '' when not given. */
  readonly style: string;
  /** Reference pictures, as paths inside the Build folder under `refs/` (`refs/front.png`). */
  readonly references: readonly string[];
  /** Everything after the frontmatter, byte for byte. */
  readonly body: string;
}

/** Apply defaults without adding fields to an existing Brief. */
export function validationFor(brief: Pick<Brief, 'buildType' | 'validation'>): ValidationPreferences {
  const enabled = brief.buildType === 'technical' || brief.buildType === 'both';
  return brief.validation ?? { enabled, production: enabled, containment: enabled };
}

export function validationProblem(v: ValidationPreferences): string | undefined {
  if (v.enabled && !v.production && !v.containment) return 'Choose at least one measurement or turn off simulation.';
  return undefined;
}

const KEYS = ['name', 'buildType', 'palette', 'size', 'style', 'validation', 'references'] as const;
const OPEN = /^---[ \t]*\r?\n/;
const CLOSE = /^---[ \t]*(?:\r?\n|$)/m;

/** Why `path` can't be a reference, or undefined: a relative path under `refs/`, `/`-separated, no `..`. */
export function referenceProblem(path: string): string | undefined {
  if (!path.startsWith('refs/') || path === 'refs/') return `"${path}" is not a file under refs/`;
  if (path.includes('\\')) return `"${path}" uses \\; write paths with /`;
  if (path.split('/').some((part) => part === '' || part === '.' || part === '..')) return `"${path}" has an empty, "." or ".." part`;
  return undefined;
}

/** Parses `brief.md`. `file` names it in error messages. Throws a `WorkspaceFileError`. */
export function parseBrief(text: string, file: string): Brief {
  const open = OPEN.exec(text);
  if (!open) throw new WorkspaceFileError(file, 'a Brief must start with a "---" line, then its fields (name, palette, size…), then another "---" line');
  const rest = text.slice(open[0].length);
  const close = CLOSE.exec(rest);
  if (!close) throw new WorkspaceFileError(file, 'the fields at the top are never closed with a "---" line');
  const yaml = rest.slice(0, close.index);
  const body = rest.slice(close.index + close[0].length);

  const { data } = parseMapping(yaml, file, 1);
  checkKeys(data, KEYS, file);
  return checkBrief(
    {
      name: data['name'],
      buildType: data['buildType'],
      validation: data['validation'],
      palette: data['buildType'] === 'technical' && data['palette'] === undefined ? '' : data['palette'],
      size: typeof data['size'] === 'string' ? (parseSize(data['size']) ?? data['size']) : data['size'],
      style: data['style'] ?? '',
      references: data['references'] ?? [],
      body,
    },
    file,
  );
}

function checkValidation(value: unknown, file: string): ValidationPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new WorkspaceFileError(file, '"validation" must be a mapping');
  }
  const data = value as Record<string, unknown>;
  checkKeys(data, ['enabled', 'production', 'containment', 'target', 'conditions'], file);
  const { enabled, production, containment, target, conditions } = data;
  if (typeof enabled !== 'boolean' || typeof production !== 'boolean' || typeof containment !== 'boolean') {
    throw new WorkspaceFileError(file, '"validation" needs true or false for enabled, production and containment');
  }
  const problem = validationProblem({ enabled, production, containment });
  if (problem) throw new WorkspaceFileError(file, `"validation": ${problem}`);
  if (target !== undefined && typeof target !== 'string') throw new WorkspaceFileError(file, '"validation.target" must be text');
  if (conditions !== undefined && typeof conditions !== 'string') throw new WorkspaceFileError(file, '"validation.conditions" must be text');
  return {
    enabled, production, containment,
    ...(target === undefined ? {} : { target }),
    ...(conditions === undefined ? {} : { conditions }),
  };
}

/** Checks a Brief's fields; returns it with its own copies of them. */
export function checkBrief(
  b: { [K in keyof Brief]: unknown },
  file: string,
): Brief {
  const fail = (problem: string): never => {
    throw new WorkspaceFileError(file, problem);
  };
  if (typeof b.name !== 'string') fail('"name" is missing (the Build\'s name, which is its folder name)');
  const nameBad = nameProblem(b.name as string);
  if (nameBad) fail(`"name": ${nameBad}`);
  const { buildType } = b;
  if (buildType !== undefined && buildType !== 'architectural' && buildType !== 'technical' && buildType !== 'both') {
    throw new WorkspaceFileError(file, '"buildType" must be architectural, technical or both');
  }
  const validation = b.validation === undefined ? undefined : checkValidation(b.validation, file);
  if (typeof b.palette !== 'string') fail('"palette" is missing (the name of a saved Palette, like tudor-cottage)');
  if (buildType !== 'technical' || b.palette !== '') {
    const paletteBad = builtInPalette(b.palette as string) ? undefined : nameProblem(b.palette as string);
    if (paletteBad) fail(`"palette": ${paletteBad}`);
  }
  let size: SizeLimit | undefined;
  if (b.size !== undefined) {
    if (
      typeof b.size !== 'object' || b.size === null || Array.isArray(b.size) ||
      Object.entries(b.size).some(([key, n]) => !['width', 'height', 'depth'].includes(key) || !Number.isSafeInteger(n) || n < 1)
    ) {
      fail(`"size" must be the largest width x height x depth in blocks, like 9x12x9 or 19 x auto x 20 (found ${JSON.stringify(b.size)})`);
    }
    size = sizeLimitOf(b.size as SizeLimit);
  }
  if (typeof b.style !== 'string') fail('"style" must be text');
  if (!Array.isArray(b.references) || !b.references.every((r) => typeof r === 'string')) fail('"references" must be a list of paths, like [refs/front.png]');
  for (const r of b.references as string[]) {
    const bad = referenceProblem(r);
    if (bad) fail(`"references": ${bad}`);
  }
  if (typeof b.body !== 'string') fail('the body must be text');
  return {
    name: b.name as string,
    ...(buildType === undefined ? {} : { buildType }),
    ...(validation === undefined ? {} : { validation }),
    palette: b.palette as string,
    ...(size === undefined ? {} : { size }),
    style: b.style as string,
    references: [...(b.references as string[])],
    body: b.body as string,
  };
}

/** Writes `brief.md`: the fields in a fixed order, then the body exactly as given. */
export function serializeBrief(brief: Brief): string {
  const b = checkBrief(brief, `brief ${brief.name}`);
  const v = b.validation;
  const lines = [
    '---',
    `name: ${b.name}`,
    ...(b.buildType === undefined ? [] : [`buildType: ${b.buildType}`]),
    ...(b.palette === '' ? [] : [`palette: ${b.palette}`]),
    ...(b.size === undefined ? [] : [`size: ${formatSize(b.size)}`]),
    ...(b.buildType === 'technical' && b.style === '' ? [] : [`style: ${scalar(b.style)}`]),
    ...(v === undefined ? [] : [
      'validation:',
      `  enabled: ${v.enabled}`,
      `  production: ${v.production}`,
      `  containment: ${v.containment}`,
      ...(v.target === undefined ? [] : [`  target: ${scalar(v.target)}`]),
      ...(v.conditions === undefined ? [] : [`  conditions: ${scalar(v.conditions)}`]),
    ]),
    `references: ${flowList(b.references)}`,
    '---',
  ];
  return `${lines.join('\n')}\n${b.body}`;
}
