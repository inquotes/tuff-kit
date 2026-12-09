/**
 * The conduit as the game draws it inactive (`ConduitRenderer`, 26.3): only the shell, a 6×6×6
 * box centred in the block on `entity/conduit/base` (a 32×16 sheet), not turned. The cage, wind
 * and eye of an active conduit depend on the world around it and on time, so a Schematic never
 * shows them. Written from the game's numbers and checked against the jar.
 */

import type { GeometrySource } from '../mesh/sources.ts';
import { bakeEntityModel, fixedCellPart, Pose, type EntityModel } from './boxes.ts';

export const CONDUIT_TEXTURE = 'minecraft:entity/conduit/base';

export const CONDUIT_SHELL_MODEL: EntityModel = {
  sheet: [32, 16],
  parts: [{ boxes: [{ uv: [0, 0], from: [-3, -3, -3], size: [6, 6, 6] }] }],
};

export function conduitSource(): GeometrySource {
  let part: ReturnType<typeof fixedCellPart> | undefined;
  return {
    name: 'conduit',
    resolve(state) {
      if (state.name !== 'minecraft:conduit') return undefined;
      part ??= fixedCellPart(
        bakeEntityModel(CONDUIT_SHELL_MODEL, Pose.IDENTITY.translate(0.5, 0.5, 0.5), { texture: CONDUIT_TEXTURE, renderType: 'solid' }),
      );
      return { part };
    },
  };
}
