/**
 * Shulker boxes (undyed and 16 colours), closed, turned by `facing`: the game's
 * `ShulkerBoxRenderer` with the box layer of `ShulkerModel` (26.3), written from its numbers and
 * checked against the jar.
 *
 * The model is the shulker's shell in entity space (y down, pivot 24 px): a 16×12×16 lid over a
 * 16×8×16 base, which overlap by 4 px (the lid's lower rows are transparent in the textures).
 * The renderer places it with translate(½,½,½) · scale(0.9995) · facing rotation ·
 * scale(1, -1, -1) · translate(0, -1, 0), and draws both sides (`entityCutout`).
 */

import type { GeometrySource, SourceContext } from '../mesh/sources.ts';
import { bakeEntityModel, fixedCellPart, Pose, TexturePixels, type EntityModel } from './boxes.ts';

const COLOURS = new Set([
  'white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray',
  'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black',
]);

/** Closed (`progress` 0): the lid's pivot stays at 24 px and it isn't turned. */
export const SHULKER_BOX_MODEL: EntityModel = {
  sheet: [64, 64],
  parts: [
    { offset: [0, 24, 0], boxes: [{ uv: [0, 0], from: [-8, -16, -8], size: [16, 12, 16] }] }, // lid
    { offset: [0, 24, 0], boxes: [{ uv: [0, 28], from: [-8, -8, -8], size: [16, 8, 16] }] }, // base
  ],
};

/** The texture of a shulker box block; undefined for other blocks. */
export function shulkerTexture(name: string): string | undefined {
  if (name === 'minecraft:shulker_box') return 'minecraft:entity/shulker/shulker';
  const match = /^minecraft:([a-z_]+)_shulker_box$/.exec(name);
  return match !== null && COLOURS.has(match[1]!) ? `minecraft:entity/shulker/shulker_${match[1]}` : undefined;
}

/** `Direction.getRotation()`: turns the model's up to the given direction. */
export function directionRotation(pose: Pose, direction: string): Pose {
  const half = Math.PI / 2;
  switch (direction) {
    case 'down':
      return pose.rotateX(Math.PI);
    case 'north':
      return pose.rotateX(half).rotateZ(Math.PI);
    case 'south':
      return pose.rotateX(half);
    case 'west':
      return pose.rotateX(half).rotateZ(half);
    case 'east':
      return pose.rotateX(half).rotateZ(-half);
    default:
      return pose;
  }
}

/** `ShulkerBoxRenderer.createModelTransform`. */
export function shulkerPose(facing: string | undefined): Pose {
  const s = 0.9995;
  return directionRotation(Pose.IDENTITY.translate(0.5, 0.5, 0.5).scale(s, s, s), facing ?? 'up')
    .scale(1, -1, -1)
    .translate(0, -1, 0);
}

export function shulkerBoxSource(context: SourceContext): GeometrySource {
  const pixels = new TexturePixels(context.assets);
  return {
    name: 'shulker box',
    resolve(state) {
      const texture = shulkerTexture(state.name);
      if (texture === undefined) return undefined;
      const quads = bakeEntityModel(SHULKER_BOX_MODEL, shulkerPose(state.properties['facing']), {
        texture,
        renderType: 'cutout',
        pixels: pixels.get(texture),
      });
      return { part: fixedCellPart(quads) };
    },
  };
}
