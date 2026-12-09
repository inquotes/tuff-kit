/**
 * Item models (`models/item/*.json` and block models used as items): what `ModelResolver`
 * does for blocks plus what only items need, read from the same parent chain:
 *
 * - `display`: per display context, the first model in the chain (child first) that defines it
 *   (`ResolvedModel.findTopTransform`); within one file a missing left-hand entry copies the
 *   right-hand one (`ItemTransforms.Deserializer`).
 * - geometry: the first model in the chain with `elements` (cuboids, baked like block models),
 *   or the `builtin/generated` root, which makes the flat sprite geometry of `layer0`…`layer4`
 *   (`ItemModelGenerator`); neither: no geometry.
 */

import type { AssetSource, ResolvedModel } from '../types.ts';
import type { ModelResolver } from '../models/ModelResolver.ts';
import { modelPath, namespaced } from '../models/ids.ts';
import { readJsonObject, isObject } from '../models/json.ts';
import { parseTextureSlots, resolveTextureSlots, type TextureSlot } from '../models/textures.ts';
import { parseItemTransform, type ItemTransform } from './transform.ts';

/** Display contexts of 26.3 (`ItemDisplayContext`), as named in model files. */
export const DISPLAY_CONTEXTS = [
  'none',
  'thirdperson_lefthand',
  'thirdperson_righthand',
  'firstperson_lefthand',
  'firstperson_righthand',
  'head',
  'gui',
  'ground',
  'fixed',
  'on_shelf',
] as const;
export type DisplayContextName = (typeof DISPLAY_CONTEXTS)[number];

export const GENERATED = 'minecraft:builtin/generated';
const GENERATED_LAYERS = ['layer0', 'layer1', 'layer2', 'layer3', 'layer4'];
const MAX_CHAIN = 64;

export type ItemModelGeometry =
  | { readonly kind: 'elements'; readonly model: ResolvedModel }
  /** Sprite IDs of `layer0`, `layer1`, … up to the first one that isn't set. */
  | { readonly kind: 'generated'; readonly layers: readonly string[] }
  | { readonly kind: 'none' };

export interface ItemModel {
  readonly id: string;
  readonly geometry: ItemModelGeometry;
  /** Per context; absent: the game's NO_TRANSFORM. */
  readonly display: ReadonlyMap<DisplayContextName, ItemTransform>;
  /** The model or one of its parents could not be read. */
  readonly problems: readonly string[];
  /** The model file itself doesn't exist (the game draws its missing model). */
  readonly missing: boolean;
}

interface ItemModelFile {
  readonly parent: string | undefined;
  readonly textures: ReadonlyMap<string, TextureSlot>;
  readonly hasElements: boolean;
  readonly display: ReadonlyMap<DisplayContextName, ItemTransform>;
}

export class ItemModelLoader {
  private readonly files = new Map<string, ItemModelFile | string>();
  private readonly models = new Map<string, ItemModel>();
  private readonly source: AssetSource;
  private readonly blockModels: ModelResolver;

  constructor(source: AssetSource, blockModels: ModelResolver) {
    this.source = source;
    this.blockModels = blockModels;
  }

  load(modelId: string): ItemModel {
    const id = namespaced(modelId);
    let model = this.models.get(id);
    if (model === undefined) {
      model = this.build(id);
      this.models.set(id, model);
    }
    return model;
  }

  private build(id: string): ItemModel {
    const problems: string[] = [];
    const chain: ItemModelFile[] = [];
    let geometry: 'elements' | 'generated' | undefined;
    const visited = new Set<string>();
    for (let current: string | undefined = id; current !== undefined; ) {
      if (current === GENERATED) {
        geometry ??= 'generated';
        break;
      }
      if (visited.has(current) || visited.size >= MAX_CHAIN) {
        problems.push(`parent chain loops at ${current}`);
        break;
      }
      visited.add(current);
      const file = this.file(current);
      if (typeof file === 'string') {
        problems.push(file);
        if (chain.length === 0) return { id, geometry: { kind: 'none' }, display: new Map(), problems, missing: true };
        break;
      }
      chain.push(file);
      if (file.hasElements) geometry ??= 'elements';
      current = file.parent;
    }

    const display = new Map<DisplayContextName, ItemTransform>();
    for (const context of DISPLAY_CONTEXTS) {
      for (const file of chain) {
        const t = file.display.get(context);
        if (t !== undefined) {
          display.set(context, t);
          break;
        }
      }
    }

    let resolvedGeometry: ItemModelGeometry = { kind: 'none' };
    if (geometry === 'elements') {
      resolvedGeometry = { kind: 'elements', model: this.blockModels.resolve(id) };
    } else if (geometry === 'generated') {
      const textures = resolveTextureSlots([...chain].reverse().map((f) => f.textures));
      const layers: string[] = [];
      for (const name of GENERATED_LAYERS) {
        const t = textures.resolved.get(name);
        if (t === undefined) break;
        layers.push(t.id);
      }
      resolvedGeometry = { kind: 'generated', layers };
    }
    return { id, geometry: resolvedGeometry, display, problems, missing: false };
  }

  private file(id: string): ItemModelFile | string {
    let file = this.files.get(id);
    if (file === undefined) {
      file = this.parse(id);
      this.files.set(id, file);
    }
    return file;
  }

  private parse(id: string): ItemModelFile | string {
    const read = readJsonObject(this.source, modelPath(id));
    if (!read.ok) return read.missing ? `model ${id} does not exist` : read.error;
    const json = read.value;
    const parent = json['parent'];
    const display = new Map<DisplayContextName, ItemTransform>();
    const rawDisplay = json['display'];
    if (isObject(rawDisplay)) {
      for (const context of DISPLAY_CONTEXTS) {
        const t = parseItemTransform(rawDisplay[context]);
        if (t !== undefined) display.set(context, t);
      }
      // A file's missing left-hand transform copies its right-hand one.
      const third = display.get('thirdperson_righthand');
      if (!display.has('thirdperson_lefthand') && third !== undefined) display.set('thirdperson_lefthand', third);
      const first = display.get('firstperson_righthand');
      if (!display.has('firstperson_lefthand') && first !== undefined) display.set('firstperson_lefthand', first);
    }
    return {
      parent: typeof parent === 'string' ? namespaced(parent) : undefined,
      textures: parseTextureSlots(json['textures'], []),
      hasElements: Array.isArray(json['elements']),
      display,
    };
  }
}
