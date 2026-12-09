import type { AssetSource, ModelElement, ResolvedModel } from '../types.ts';
import { parseElements } from './elements.ts';
import { modelPath, namespaced } from './ids.ts';
import { readJsonObject } from './json.ts';
import { MISSING_CUBE, MISSING_MODEL, missingModel } from './missing.ts';
import { parseTextureSlots, resolveTextureSlots, type TextureSlot } from './textures.ts';

/** One model file as written, before its parent chain is applied. */
interface ModelFile {
  readonly parent: string | undefined;
  readonly textures: ReadonlyMap<string, TextureSlot>;
  /** The raw `elements` value, or undefined when the file doesn't define any. */
  readonly elements: unknown;
  readonly ambientOcclusion: boolean | undefined;
  readonly problems: readonly string[];
}

type FileLoad = { readonly ok: true; readonly file: ModelFile } | { readonly ok: false; readonly error: string };

const MAX_CHAIN = 64;

/**
 * Resolves block models (`minecraft:block/oak_stairs`) through their `parent` chains into
 * `ResolvedModel`s, caching every result. Never throws: a model that can't be loaded comes back
 * as a missing-texture cube, an unresolvable texture variable as `MISSING_TEXTURE`, and either is
 * listed by `problems()`.
 *
 * Keys the game ignores for blocks (`display`, `gui_light`, `texture_size`, `groups`, element
 * `name`/`__comment`) are ignored here too.
 */
export class ModelResolver {
  private readonly files = new Map<string, FileLoad>();
  private readonly models = new Map<string, ResolvedModel>();
  private readonly problemsById = new Map<string, readonly string[]>();
  private readonly source: AssetSource;

  constructor(source: AssetSource) {
    this.source = source;
  }

  resolve(modelId: string): ResolvedModel {
    const id = namespaced(modelId);
    let model = this.models.get(id);
    if (model === undefined) {
      const problems: string[] = [];
      model = this.build(id, problems);
      this.models.set(id, model);
      if (problems.length > 0) this.problemsById.set(id, [...new Set(problems)]);
    }
    return model;
  }

  /** What went wrong resolving `modelId` (empty when nothing did). Resolves it if needed. */
  problems(modelId: string): readonly string[] {
    const id = namespaced(modelId);
    this.resolve(id);
    return this.problemsById.get(id) ?? [];
  }

  /** Problems of every model resolved so far, by model ID. */
  allProblems(): ReadonlyMap<string, readonly string[]> {
    return this.problemsById;
  }

  private build(id: string, problems: string[]): ResolvedModel {
    if (id === MISSING_MODEL) return missingModel(id);

    // Child first.
    const chain: ModelFile[] = [];
    let brokenParent = false;
    const visited: string[] = [];
    for (let current: string | undefined = id; current !== undefined; ) {
      if (visited.includes(current) || visited.length >= MAX_CHAIN) {
        problems.push(`parent chain loops: ${[...visited, current].join(' → ')}`);
        brokenParent = true;
        break;
      }
      visited.push(current);
      const load = this.load(current);
      if (!load.ok) {
        problems.push(load.error);
        if (chain.length === 0) return missingModel(id);
        brokenParent = true;
        break;
      }
      for (const p of load.file.problems) problems.push(current === id ? p : `${current}: ${p}`);
      chain.push(load.file);
      current = load.file.parent;
    }

    const textures = resolveTextureSlots([...chain].reverse().map((f) => f.textures));
    const owner = chain.find((f) => f.elements !== undefined);
    let elements: readonly ModelElement[];
    if (owner !== undefined) elements = parseElements(owner.elements, textures, problems);
    else elements = brokenParent ? MISSING_CUBE : []; // the game substitutes the missing model for a missing parent

    const resolvedTextures: Record<string, string> = {};
    for (const [name, t] of textures.resolved) resolvedTextures[name] = t.id;
    for (const [name, why] of textures.unresolved) {
      if (name === 'particle') problems.push(`particle texture: ${why}`);
    }

    return {
      id,
      elements,
      ambientOcclusion: chain.find((f) => f.ambientOcclusion !== undefined)?.ambientOcclusion ?? true,
      textures: resolvedTextures,
    };
  }

  private load(id: string): FileLoad {
    let load = this.files.get(id);
    if (load === undefined) {
      load = this.parse(id);
      this.files.set(id, load);
    }
    return load;
  }

  private parse(id: string): FileLoad {
    const read = readJsonObject(this.source, modelPath(id));
    if (!read.ok) return { ok: false, error: read.missing ? `model ${id} does not exist` : read.error };
    const json = read.value;
    const problems: string[] = [];
    const parent = json['parent'];
    if (parent !== undefined && typeof parent !== 'string') problems.push('"parent" is not a string');
    const ao = json['ambientocclusion'];
    if (ao !== undefined && typeof ao !== 'boolean') problems.push('"ambientocclusion" is not a boolean');
    return {
      ok: true,
      file: {
        parent: typeof parent === 'string' ? namespaced(parent) : undefined,
        textures: parseTextureSlots(json['textures'], problems),
        elements: json['elements'],
        ambientOcclusion: typeof ao === 'boolean' ? ao : undefined,
        problems,
      },
    };
  }
}
