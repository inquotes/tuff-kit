/**
 * Chests: `chest`, `trapped_chest`, `ender_chest` and the eight copper chests, drawn closed as
 * the game's `ChestRenderer` + `ChestModel` do (26.3). Written from the game's layer definitions
 * (`ChestModel.createSingleBodyLayer` / `createDoubleBodyLeftLayer` / `createDoubleBodyRightLayer`);
 * every number below was checked against the 26.3 client jar.
 *
 * The model is in block pixels, y up, front (latch) to the south. A double chest is two blocks,
 * each drawing its own half: `type=left` takes the left model (x 0–15, no west face, latch at
 * its west edge) and the `_left` texture, `type=right` the right model (x 1–16, no east face,
 * latch at its east edge) and the `_right` texture; the two latch halves meet at the seam. The
 * block's `facing` turns the whole model about the block's vertical centre line by -yRot.
 * Rendering depends only on the block state (the game's renderer reads `type` from it), so a
 * trapped chest next to a normal one never joins unless their states say so.
 */

import type { BlockState } from '../types.ts';
import type { GeometrySource, SourceContext } from '../mesh/sources.ts';
import { bakeEntityModel, DEGREES, fixedCellPart, horizontalYRot, Pose, TexturePixels, type EntityBox, type EntityModel } from './boxes.ts';
import type { Direction } from '../types.ts';

export type ChestType = 'single' | 'left' | 'right';

const ALL_BUT_WEST: readonly Direction[] = ['down', 'up', 'north', 'south', 'east'];
const ALL_BUT_EAST: readonly Direction[] = ['down', 'up', 'north', 'south', 'west'];

/** Bottom, lid and lock; the lid and lock pivot at (0, 9, 1), the lid's hinge (closed: no rotation). */
function chestModel(bottom: EntityBox, lid: EntityBox, lock: EntityBox): EntityModel {
  return {
    sheet: [64, 64],
    parts: [{ boxes: [bottom] }, { offset: [0, 9, 1], boxes: [lid] }, { offset: [0, 9, 1], boxes: [lock] }],
  };
}

export const CHEST_MODELS: Readonly<Record<ChestType, EntityModel>> = {
  single: chestModel(
    { uv: [0, 19], from: [1, 0, 1], size: [14, 10, 14] },
    { uv: [0, 0], from: [1, 0, 0], size: [14, 5, 14] },
    { uv: [0, 0], from: [7, -2, 14], size: [2, 4, 1] },
  ),
  left: chestModel(
    { uv: [0, 19], from: [0, 0, 1], size: [15, 10, 14], faces: ALL_BUT_WEST },
    { uv: [0, 0], from: [0, 0, 0], size: [15, 5, 14], faces: ALL_BUT_WEST },
    { uv: [0, 0], from: [0, -2, 14], size: [1, 4, 1], faces: ALL_BUT_WEST },
  ),
  right: chestModel(
    { uv: [0, 19], from: [1, 0, 1], size: [15, 10, 14], faces: ALL_BUT_EAST },
    { uv: [0, 0], from: [1, 0, 0], size: [15, 5, 14], faces: ALL_BUT_EAST },
    { uv: [0, 0], from: [15, -2, 14], size: [1, 4, 1], faces: ALL_BUT_EAST },
  ),
};

const COPPER_CHEST = /^(waxed_)?(?:(exposed|weathered|oxidized)_)?copper_chest$/;

/**
 * The texture base name for a chest block (`Sheets.chooseSprite`), ignoring the seasonal
 * texture; undefined for blocks that aren't chests. Waxed copper uses its unwaxed stage's texture.
 */
export function chestTextureBase(name: string): string | undefined {
  if (!name.startsWith('minecraft:')) return undefined;
  const path = name.slice('minecraft:'.length);
  if (path === 'chest') return 'normal';
  if (path === 'trapped_chest') return 'trapped';
  if (path === 'ender_chest') return 'ender';
  const copper = COPPER_CHEST.exec(path);
  if (copper === null) return undefined;
  return copper[2] === undefined ? 'copper' : `copper_${copper[2]}`;
}

/** Which half a state draws: its `type`, single for chests without one (the ender chest). */
export function chestTypeOf(state: BlockState): ChestType {
  const type = state.properties['type'];
  return type === 'left' || type === 'right' ? type : 'single';
}

/** The texture a chest state draws with (`entity/chest/<base>[_left|_right]`). */
export function chestTexture(base: string, type: ChestType): string {
  return `minecraft:entity/chest/${base}${type === 'single' || base === 'ender' ? '' : `_${type}`}`;
}

/** `ChestRenderer.createModelTransformation`: a turn by -yRot about the block's vertical centre line. */
export function chestPose(facing: string | undefined): Pose {
  const yRot = horizontalYRot(facing) ?? 0;
  return Pose.IDENTITY.rotateYAround(-yRot * DEGREES, 0.5, 0, 0.5);
}

export function chestSource(context: SourceContext): GeometrySource {
  const pixels = new TexturePixels(context.assets);
  return {
    name: 'chest',
    resolve(state) {
      const base = chestTextureBase(state.name);
      if (base === undefined) return undefined;
      const type = base === 'ender' ? 'single' : chestTypeOf(state);
      const texture = chestTexture(base, type);
      const quads = bakeEntityModel(CHEST_MODELS[type], chestPose(state.properties['facing']), {
        texture,
        renderType: 'cutout-cull',
        pixels: pixels.get(texture),
      });
      return { part: fixedCellPart(quads) };
    },
  };
}
