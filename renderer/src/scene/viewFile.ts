/**
 * Views saved as JSON files: naming, writing and reading them. Pure (no Node, no DOM), so main
 * (which owns the files) and tests share it, and headless Renders can read the same files.
 *
 *   {
 *     "format": "tuff-kit-view", "version": 1,
 *     "name": "Courtyard",
 *     "yaw": 152.3, "pitch": 28.1,
 *     "projection": { "kind": "perspective", "fov": 40 },
 *     "framing": { "kind": "fit-sphere", "margin": 0.04 },
 *     "aspect": null,
 *     "zoom": 1.6,
 *     "target": [0.1, -0.2, 0]
 *   }
 *
 * Only `yaw`, `pitch` and `projection` are required; the rest default to the built-in Views'.
 */

import { BUILT_IN_VIEWS, type View, type ViewFraming, type ViewProjection } from './view.ts';

export const VIEW_FILE_FORMAT = 'tuff-kit-view';
export const VIEW_FILE_VERSION = 1;
export const VIEW_FILE_EXTENSION = '.json';
const DEFAULT_FRAMING: ViewFraming = { kind: 'fit-sphere', margin: 0.04 };
const MAX_NAME_LENGTH = 80;

/** The file name for a View's name: lower case, words joined by hyphens, `.json`. Undefined when nothing usable is left. */
export function viewFileName(name: string): string | undefined {
  const stem = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
  return stem === '' ? undefined : `${stem}${VIEW_FILE_EXTENSION}`;
}

/** Why a name can't be used for a saved View, or undefined when it can. */
export function checkViewName(name: string): string | undefined {
  const trimmed = name.trim();
  if (trimmed === '') return 'Give the View a name.';
  if (trimmed.length > MAX_NAME_LENGTH) return `Keep the name under ${MAX_NAME_LENGTH} characters.`;
  if (viewFileName(trimmed) === undefined) return 'Use at least one letter or digit in the name.';
  const file = viewFileName(trimmed);
  if (BUILT_IN_VIEWS.some((v) => viewFileName(v.name) === file)) return `"${trimmed}" is the name of a built-in View.`;
  return undefined;
}

/** A View as file contents (numbers rounded to what matters on screen). */
export function serializeView(view: View): string {
  const round = (v: number, digits: number): number => {
    const f = 10 ** digits;
    const r = Math.round(v * f) / f;
    return Object.is(r, -0) ? 0 : r;
  };
  const projection: ViewProjection = view.projection.kind === 'perspective' ? { kind: 'perspective', fov: round(view.projection.fov, 2) } : { kind: 'orthographic' };
  const file: Record<string, unknown> = {
    format: VIEW_FILE_FORMAT,
    version: VIEW_FILE_VERSION,
    name: view.name,
    yaw: round(view.yaw, 2),
    pitch: round(view.pitch, 2),
    projection,
    framing: { kind: view.framing.kind, margin: round(view.framing.margin, 4) },
    aspect: view.aspect === null ? null : round(view.aspect, 5),
  };
  if (view.zoom !== undefined && Math.abs(view.zoom - 1) > 1e-4) file['zoom'] = round(view.zoom, 4);
  if (view.target !== undefined && view.target.some((c) => Math.abs(c) > 1e-4)) file['target'] = view.target.map((c) => round(c, 4));
  return `${JSON.stringify(file, null, 2)}\n`;
}

export type ParsedViewFile = { readonly ok: true; readonly view: View } | { readonly ok: false; readonly message: string };

/** Reads a View file; a malformed one comes back as a message naming the file and the problem. */
export function parseViewFile(text: string, fileName: string): ParsedViewFile {
  const fail = (problem: string): ParsedViewFile => ({ ok: false, message: `${fileName}: ${problem}` });
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return fail(`not valid JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return fail('not a JSON object');
  const o = data as Record<string, unknown>;
  if (o['format'] !== undefined && o['format'] !== VIEW_FILE_FORMAT) return fail(`"format" is ${JSON.stringify(o['format'])}, not "${VIEW_FILE_FORMAT}"`);
  if (typeof o['version'] === 'number' && o['version'] > VIEW_FILE_VERSION) return fail(`made by a newer tuff-kit (version ${o['version']})`);

  const finite = (key: string): number | undefined => {
    const v = o[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  };
  const yaw = finite('yaw');
  const pitch = finite('pitch');
  if (yaw === undefined) return fail('"yaw" must be a number');
  if (pitch === undefined || pitch < -90 || pitch > 90) return fail('"pitch" must be a number from -90 to 90');

  const p = o['projection'];
  let projection: ViewProjection;
  if (p === 'orthographic' || (isObject(p) && p['kind'] === 'orthographic')) projection = { kind: 'orthographic' };
  else if (isObject(p) && p['kind'] === 'perspective') {
    const fov = p['fov'];
    if (typeof fov !== 'number' || !(fov > 0 && fov < 180)) return fail('"projection.fov" must be a number of degrees between 0 and 180');
    projection = { kind: 'perspective', fov };
  } else return fail('"projection" must be {"kind": "perspective", "fov": …} or {"kind": "orthographic"}');

  let framing = DEFAULT_FRAMING;
  const f = o['framing'];
  if (f !== undefined) {
    if (!isObject(f) || f['kind'] !== 'fit-sphere' || typeof f['margin'] !== 'number' || !(f['margin'] > -1)) {
      return fail('"framing" must be {"kind": "fit-sphere", "margin": …}');
    }
    framing = { kind: 'fit-sphere', margin: f['margin'] };
  }

  const a = o['aspect'];
  if (a !== undefined && a !== null && !(typeof a === 'number' && a > 0 && Number.isFinite(a))) return fail('"aspect" must be a positive number or null');

  const zoom = o['zoom'];
  if (zoom !== undefined && !(typeof zoom === 'number' && zoom > 0 && Number.isFinite(zoom))) return fail('"zoom" must be a positive number');

  const t = o['target'];
  if (t !== undefined && !(Array.isArray(t) && t.length === 3 && t.every((c) => typeof c === 'number' && Number.isFinite(c)))) {
    return fail('"target" must be three numbers');
  }

  const n = o['name'];
  const name = typeof n === 'string' && n.trim() !== '' ? n.trim() : fileName.replace(/\.json$/i, '');

  const view: View = {
    name,
    yaw,
    pitch,
    projection,
    framing,
    aspect: typeof a === 'number' ? a : null,
    ...(typeof zoom === 'number' ? { zoom } : {}),
    ...(t !== undefined ? { target: t as [number, number, number] } : {}),
  };
  return { ok: true, view };
}

/** Finds a View by name or file stem, ignoring case: `"Courtyard"`, `"courtyard"`, `"courtyard.json"`. */
export function findViewByName<T extends { readonly view: View }>(entries: readonly T[], query: string): T | undefined {
  const q = query.trim().toLowerCase();
  const file = viewFileName(q.replace(/\.json$/, ''));
  return entries.find((e) => e.view.name.toLowerCase() === q) ?? entries.find((e) => file !== undefined && viewFileName(e.view.name) === file);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
