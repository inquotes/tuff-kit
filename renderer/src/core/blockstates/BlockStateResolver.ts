import type { AssetSource, BlockState } from '../types.ts';
import { blockstatePath, namespaced } from '../models/ids.ts';
import { readJsonObject } from '../models/json.ts';
import { MISSING_MODEL } from '../models/missing.ts';
import { parseDefinition, type BlockStateDefinition, type PlacementPart, type VariantEntry } from './definition.ts';

export type BlockStateResolution =
  /** An Unknown block: the Target version has no blockstate file for this name. */
  | { readonly kind: 'unknown'; readonly name: string }
  | {
      readonly kind: 'block';
      /** Whether the parts come from `multipart` (it changes how `pickWeighted` draws). */
      readonly multipart: boolean;
      /** Every part is drawn; within a part, one alternative is picked per position. May be empty. */
      readonly parts: readonly PlacementPart[];
      /** Why the result is a fallback or incomplete; empty when the state resolved cleanly. */
      readonly problems: readonly string[];
    };

const MISSING_PART: PlacementPart = [
  { placement: { model: MISSING_MODEL, x: 0, y: 0, z: 0, uvlock: false }, weight: 1 },
];

type DefinitionLoad =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'broken'; readonly error: string }
  | { readonly kind: 'ok'; readonly definition: BlockStateDefinition };

/** Picks the model placements for block states from the blockstate files, caching per distinct state. */
export class BlockStateResolver {
  private readonly definitions = new Map<string, DefinitionLoad>();
  private readonly states = new Map<string, BlockStateResolution>();
  private readonly source: AssetSource;

  constructor(source: AssetSource) {
    this.source = source;
  }

  resolve(state: BlockState): BlockStateResolution {
    const key = stateKey(state);
    let resolution = this.states.get(key);
    if (resolution === undefined) {
      resolution = this.compute(state);
      this.states.set(key, resolution);
    }
    return resolution;
  }

  /** The parsed blockstate file for a block name, or undefined for an Unknown block. */
  definition(name: string): BlockStateDefinition | { readonly error: string } | undefined {
    const load = this.load(namespaced(name));
    if (load.kind === 'unknown') return undefined;
    return load.kind === 'ok' ? load.definition : { error: load.error };
  }

  private compute(state: BlockState): BlockStateResolution {
    const name = namespaced(state.name);
    const load = this.load(name);
    if (load.kind === 'unknown') return { kind: 'unknown', name };
    if (load.kind === 'broken') {
      return { kind: 'block', multipart: false, parts: [MISSING_PART], problems: [`${name}: ${load.error}`] };
    }
    const { definition } = load;
    const problems = definition.problems.map((p) => `${name}: ${p}`);
    const props = state.properties;

    if (definition.kind === 'multipart') {
      const parts = definition.cases.filter((c) => c.when === undefined || c.when(props)).map((c) => c.part);
      return { kind: 'block', multipart: true, parts, problems };
    }

    const match = findVariant(definition.variants, props);
    if (match !== undefined) return { kind: 'block', multipart: false, parts: [match.part], problems };

    const nearest = nearestVariant(definition.variants, props);
    if (nearest === undefined) {
      problems.push(`${name}: no usable variants`);
      return { kind: 'block', multipart: false, parts: [MISSING_PART], problems };
    }
    problems.push(`${stateKey(state)} matches no variant; drawing the closest, "${nearest.key}"`);
    return { kind: 'block', multipart: false, parts: [nearest.part], problems };
  }

  private load(name: string): DefinitionLoad {
    let load = this.definitions.get(name);
    if (load === undefined) {
      const read = readJsonObject(this.source, blockstatePath(name));
      if (!read.ok) load = read.missing ? { kind: 'unknown' } : { kind: 'broken', error: read.error };
      else {
        const parsed = parseDefinition(read.value);
        load = parsed.ok ? { kind: 'ok', definition: parsed.definition } : { kind: 'broken', error: parsed.error };
      }
      this.definitions.set(name, load);
    }
    return load;
  }
}

function matches(entry: VariantEntry, props: Readonly<Record<string, string>>): boolean {
  return entry.requires.every(([k, v]) => props[k] === v);
}

/** Keys name a subset of the properties. When several match, the last wins, as in the game's state map. */
function findVariant(variants: readonly VariantEntry[], props: Readonly<Record<string, string>>): VariantEntry | undefined {
  for (let i = variants.length - 1; i >= 0; i--) {
    const entry = variants[i]!;
    if (matches(entry, props)) return entry;
  }
  return undefined;
}

/** The variant with the fewest mismatching properties (first on ties): a state from another version still looks close. */
function nearestVariant(variants: readonly VariantEntry[], props: Readonly<Record<string, string>>): VariantEntry | undefined {
  let best: VariantEntry | undefined;
  let bestMisses = Infinity;
  for (const entry of variants) {
    const misses = entry.requires.filter(([k, v]) => props[k] !== v).length;
    if (misses < bestMisses) {
      best = entry;
      bestMisses = misses;
    }
  }
  return best;
}

function stateKey(state: BlockState): string {
  const props = Object.keys(state.properties)
    .sort()
    .map((k) => `${k}=${state.properties[k]}`)
    .join(',');
  return `${namespaced(state.name)}[${props}]`;
}
