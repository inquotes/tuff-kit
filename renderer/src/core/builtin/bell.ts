/**
 * The bell's body, drawn on top of the bell's JSON model (which has only the frame: posts and
 * bar). The game's `BellRenderer` + `BellModel` (26.3), written from its numbers and checked
 * against the jar: a 6×7×6 body with an 8×2×8 lip, in block pixels with y up, always at the same
 * place in the block whatever the `attachment` and `facing` (the frame moves around it). At rest
 * (no ringing) the body isn't turned. One-sided and opaque (`entitySolid`).
 */

import type { GeometrySource } from '../mesh/sources.ts';
import { bakeEntityModel, fixedCellPart, Pose, type EntityModel } from './boxes.ts';

export const BELL_TEXTURE = 'minecraft:entity/bell/bell_body';

export const BELL_BODY_MODEL: EntityModel = {
  sheet: [32, 32],
  parts: [
    {
      offset: [8, 12, 8],
      boxes: [{ uv: [0, 0], from: [-3, -6, -3], size: [6, 7, 6] }],
      children: [{ offset: [-8, -12, -8], boxes: [{ uv: [0, 13], from: [4, 4, 4], size: [8, 2, 8] }] }],
    },
  ],
};

export function bellSource(): GeometrySource {
  let part: ReturnType<typeof fixedCellPart> | undefined;
  return {
    name: 'bell body',
    resolve(state) {
      if (state.name !== 'minecraft:bell') return undefined;
      part ??= fixedCellPart(bakeEntityModel(BELL_BODY_MODEL, Pose.IDENTITY, { texture: BELL_TEXTURE, renderType: 'solid' }));
      return { part, adds: true };
    },
  };
}
