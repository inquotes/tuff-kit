import type { AssetSource, BlockState, ModelPlacement, ResolvedModel } from '../types.ts';
import { ModelResolver } from '../models/ModelResolver.ts';
import { BlockStateResolver, type BlockStateResolution } from './BlockStateResolver.ts';
import { pickWeighted } from './random.ts';

export interface ModelAlternative {
  readonly placement: ModelPlacement;
  readonly weight: number;
  readonly model: ResolvedModel;
}

/** Draw exactly one of these per position (`pickModels`). */
export type ModelPart = readonly [ModelAlternative, ...ModelAlternative[]];

export type BlockModels =
  | { readonly kind: 'unknown'; readonly name: string }
  | {
      readonly kind: 'block';
      readonly multipart: boolean;
      /** May be empty (a multipart state no case matches). */
      readonly parts: readonly ModelPart[];
      /** Blockstate and model problems together; empty when everything resolved cleanly. */
      readonly problems: readonly string[];
    };

/** Blockstate selection and model resolution together: from a `BlockState` to the models to draw. */
export class BlockModelResolver {
  readonly states: BlockStateResolver;
  readonly models: ModelResolver;
  private readonly cache = new WeakMap<BlockStateResolution, BlockModels>();

  constructor(source: AssetSource) {
    this.states = new BlockStateResolver(source);
    this.models = new ModelResolver(source);
  }

  resolve(state: BlockState): BlockModels {
    const resolution = this.states.resolve(state);
    let result = this.cache.get(resolution);
    if (result === undefined) {
      result = this.build(resolution);
      this.cache.set(resolution, result);
    }
    return result;
  }

  /**
   * Every face texture ID the given states draw, including `MISSING_TEXTURE` when something is
   * missing. Unknown blocks add nothing; whoever draws them decides how.
   */
  textureIds(states: Iterable<BlockState>): Set<string> {
    const ids = new Set<string>();
    for (const state of states) {
      const block = this.resolve(state);
      if (block.kind !== 'block') continue;
      for (const part of block.parts) {
        for (const { model } of part) {
          for (const element of model.elements) {
            for (const face of Object.values(element.faces)) ids.add(face.texture);
          }
        }
      }
    }
    return ids;
  }

  private build(resolution: BlockStateResolution): BlockModels {
    if (resolution.kind === 'unknown') return resolution;
    const problems = [...resolution.problems];
    const parts = resolution.parts.map((part) => {
      const [first, ...rest] = part.map(({ placement, weight }) => {
        const model = this.models.resolve(placement.model);
        for (const p of this.models.problems(placement.model)) problems.push(`${model.id}: ${p}`);
        return { placement, weight, model };
      });
      return [first!, ...rest] as ModelPart;
    });
    return { kind: 'block', multipart: resolution.multipart, parts, problems: [...new Set(problems)] };
  }
}

/** The alternative of each part the game draws at block position (x, y, z). */
export function pickModels(
  block: Extract<BlockModels, { kind: 'block' }>,
  x: number,
  y: number,
  z: number,
): ModelAlternative[] {
  return block.parts.map((part) => pickWeighted(part, x, y, z, block.multipart));
}
