import type { Direction, ModelElement, ModelFace, ResolvedModel } from '../types.ts';
import { defaultFaceUv } from './defaultUv.ts';

/** The game's name for its purple-and-black missing texture. There is no PNG for it in the jar. */
export const MISSING_TEXTURE = 'minecraft:missingno';

/** Model ID the blockstate resolver uses when a block's definition can't be used at all. */
export const MISSING_MODEL = 'minecraft:builtin/missing';

const DIRECTIONS: readonly Direction[] = ['down', 'up', 'north', 'south', 'west', 'east'];

function missingCube(): ModelElement {
  const from = [0, 0, 0] as const;
  const to = [16, 16, 16] as const;
  const faces: Partial<Record<Direction, ModelFace>> = {};
  for (const d of DIRECTIONS) {
    faces[d] = { texture: MISSING_TEXTURE, uv: defaultFaceUv(from, to, d), rotation: 0, cullface: d, tintIndex: -1 };
  }
  return { from, to, rotation: undefined, shade: true, lightEmission: 0, faces };
}

export const MISSING_CUBE: readonly ModelElement[] = [missingCube()];

/** A full cube in the missing texture, standing in for a model that couldn't be loaded. */
export function missingModel(id: string): ResolvedModel {
  return { id, elements: MISSING_CUBE, ambientOcclusion: true, textures: { particle: MISSING_TEXTURE } };
}
