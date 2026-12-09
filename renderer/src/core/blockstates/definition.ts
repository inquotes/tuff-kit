import type { ModelPlacement } from '../types.ts';
import { namespaced } from '../models/ids.ts';
import { isNumber, isObject, type JsonObject } from '../models/json.ts';
import { parseCondition, type Condition } from './conditions.ts';

export interface WeightedPlacement {
  readonly placement: ModelPlacement;
  /** Positive integer; relative to the other alternatives of the same part. */
  readonly weight: number;
}

/** One model slot of a block: draw exactly one of these alternatives (usually there is only one). */
export type PlacementPart = readonly [WeightedPlacement, ...WeightedPlacement[]];

export interface VariantEntry {
  readonly key: string;
  /** The key's `prop=value` pairs; empty for `""`. */
  readonly requires: readonly (readonly [property: string, value: string])[];
  readonly part: PlacementPart;
}

export interface MultipartCase {
  /** Undefined when the case has no `when`: it always applies. */
  readonly when: Condition | undefined;
  readonly part: PlacementPart;
}

/** A parsed blockstate file. Entries that fail to parse are dropped and listed in `problems`. */
export type BlockStateDefinition =
  | { readonly kind: 'variants'; readonly variants: readonly VariantEntry[]; readonly problems: readonly string[] }
  | { readonly kind: 'multipart'; readonly cases: readonly MultipartCase[]; readonly problems: readonly string[] };

export type DefinitionParse = { readonly ok: true; readonly definition: BlockStateDefinition } | { readonly ok: false; readonly error: string };

export function parseDefinition(json: JsonObject): DefinitionParse {
  const problems: string[] = [];
  const variants = json['variants'];
  const multipart = json['multipart'];
  // The game reads `variants` when present and `multipart` otherwise (no vanilla file has both).
  if (variants !== undefined) {
    if (!isObject(variants)) return { ok: false, error: '"variants" is not an object' };
    if (multipart !== undefined) problems.push('has both "variants" and "multipart"; using "variants"');
    const entries: VariantEntry[] = [];
    for (const [key, value] of Object.entries(variants)) {
      const requires = parseVariantKey(key);
      const part = parsePart(value, problems, `variant "${key}"`);
      if (requires === undefined) problems.push(`variant key "${key}" is malformed`);
      else if (part !== undefined) entries.push({ key, requires, part });
    }
    return { ok: true, definition: { kind: 'variants', variants: entries, problems } };
  }
  if (multipart !== undefined) {
    if (!Array.isArray(multipart)) return { ok: false, error: '"multipart" is not a list' };
    const cases: MultipartCase[] = [];
    multipart.forEach((item, index) => {
      const where = `multipart case ${index}`;
      if (!isObject(item)) {
        problems.push(`${where} is not an object`);
        return;
      }
      let when: Condition | undefined;
      if (item['when'] !== undefined) {
        const parsed = parseCondition(item['when']);
        if (!parsed.ok) {
          problems.push(`${where}: ${parsed.error}`);
          return;
        }
        when = parsed.test;
      }
      const part = parsePart(item['apply'], problems, where);
      if (part !== undefined) cases.push({ when, part });
    });
    return { ok: true, definition: { kind: 'multipart', cases, problems } };
  }
  return { ok: false, error: 'has neither "variants" nor "multipart"' };
}

/** `"facing=east,half=top"` → pairs; `""` → none. Undefined if malformed. */
export function parseVariantKey(key: string): [string, string][] | undefined {
  if (key === '') return [];
  const pairs: [string, string][] = [];
  for (const piece of key.split(',')) {
    const eq = piece.indexOf('=');
    if (eq <= 0) return undefined;
    pairs.push([piece.slice(0, eq), piece.slice(eq + 1)]);
  }
  return pairs;
}

function parsePart(raw: unknown, problems: string[], where: string): PlacementPart | undefined {
  const list = Array.isArray(raw) ? raw : [raw];
  const alternatives: WeightedPlacement[] = [];
  for (const item of list) {
    const parsed = parseWeightedPlacement(item, problems, where);
    if (parsed !== undefined) alternatives.push(parsed);
  }
  const [first, ...rest] = alternatives;
  if (first === undefined) {
    problems.push(`${where} has no usable model`);
    return undefined;
  }
  return [first, ...rest];
}

function parseWeightedPlacement(raw: unknown, problems: string[], where: string): WeightedPlacement | undefined {
  if (!isObject(raw) || typeof raw['model'] !== 'string') {
    problems.push(`${where} has an entry without a "model"`);
    return undefined;
  }
  const rotation = (axis: 'x' | 'y' | 'z'): number => {
    const value = raw[axis];
    if (value === undefined) return 0;
    if (isNumber(value) && value % 90 === 0) return value;
    problems.push(`${where}: rotation ${axis}=${JSON.stringify(value)} is not a multiple of 90; using 0`);
    return 0;
  };
  let weight = 1;
  const w = raw['weight'];
  if (w !== undefined) {
    if (isNumber(w) && Number.isInteger(w) && w >= 1) weight = w;
    else problems.push(`${where}: weight ${JSON.stringify(w)} is not a positive integer; using 1`);
  }
  return {
    placement: {
      model: namespaced(raw['model']),
      x: rotation('x'),
      y: rotation('y'),
      z: rotation('z'),
      uvlock: raw['uvlock'] === true,
    },
    weight,
  };
}
