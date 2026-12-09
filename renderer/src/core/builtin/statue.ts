/**
 * Copper golem statues (four oxidation stages, each also waxed) in each `copper_golem_pose`:
 * the game's `CopperGolemStatueBlockRenderer` + `CopperGolemStatueModel` (26.3), which draw the
 * copper golem's body layers (`CopperGolemModel.createBodyLayer`, `createRunningPoseBodyLayer`,
 * `createSittingPoseBodyLayer`, `createStarPoseBodyLayer`) with the root put at y 0 and turned
 * half a turn about z (entity space is y down), then placed at the block's bottom centre and
 * turned by -yRot of the side opposite `facing`, so the statue looks towards `facing`. Written
 * from the game's numbers and checked against the jar. Both sides drawn (`entityCutout`).
 */

import type { GeometrySource, SourceContext } from '../mesh/sources.ts';
import { bakeEntityModel, DEGREES, fixedCellPart, horizontalYRot, Pose, TexturePixels, type EntityModel, type EntityPart } from './boxes.ts';

export type StatuePose = 'standing' | 'sitting' | 'running' | 'star';
export const STATUE_POSES: readonly StatuePose[] = ['standing', 'sitting', 'running', 'star'];

type V = readonly [number, number, number];
const box = (u: number, v: number, from: V, size: V, inflate = 0) => ({ uv: [u, v] as const, from, size, ...(inflate !== 0 && { inflate }) });
const part = (offset: V, rotation: V | undefined, boxes: ReturnType<typeof box>[], children: EntityPart[] = []): EntityPart => ({
  offset,
  ...(rotation !== undefined && { rotation }),
  boxes,
  children,
});

const ANTENNA = -0.015;

/** The body layers, as the game builds them (parts and children in the game's hierarchy). */
const BODY_LAYERS: Readonly<Record<StatuePose, readonly EntityPart[]>> = {
  standing: [
    part([0, -5, 0], undefined, [box(0, 15, [-4, -6, -3], [8, 6, 6])], [
      part([0, -6, 0], undefined, [
        box(0, 0, [-4, -5, -5], [8, 5, 10], 0.015),
        box(56, 0, [-1, -2, -6], [2, 3, 2]),
        box(37, 8, [-1, -9, -1], [2, 4, 2], ANTENNA),
        box(37, 0, [-2, -13, -2], [4, 4, 4], ANTENNA),
      ]),
      part([-4, -6, 0], undefined, [box(36, 16, [-3, -1, -2], [3, 10, 4])]),
      part([4, -6, 0], undefined, [box(50, 16, [0, -1, -2], [3, 10, 4])]),
    ]),
    part([0, -5, 0], undefined, [box(0, 27, [-4, 0, -2], [4, 5, 4])]),
    part([0, -5, 0], undefined, [box(16, 27, [0, 0, -2], [4, 5, 4])]),
  ],
  running: [
    part([-1.064, -5, 0], undefined, [], [
      part([1.1, 0.1, 0.7], [0.1204, -0.0064, -0.0779], [box(0, 15, [-4.02, -6.116, -3.5], [8, 6, 6])]),
      part([0.7, -5.6, -1.8], undefined, [
        box(0, 0, [-4, -5.1, -5], [8, 5, 10]),
        box(56, 0, [-1.02, -2.1, -6], [2, 3, 2]),
        box(37, 8, [-1.02, -9.1, -1], [2, 4, 2], ANTENNA),
        box(37, 0, [-2, -13.1, -2], [4, 4, 4], ANTENNA),
      ]),
      part([-4, -6, 0], undefined, [], [part([0.7, -0.248, -1.62], [1.0036, 0, 0], [box(36, 16, [-3.052, -1.11, -2.036], [3, 10, 4])])]),
      part([4, -6, 0], undefined, [], [part([0.732, 0, 0], [-0.8715, -0.0535, -0.0449], [box(50, 16, [0.032, -1.1, -2], [3, 10, 4])])]),
    ]),
    part([-3.064, -5, 0], undefined, [], [part([1.048, 0, -0.9], [-0.8727, 0, 0], [box(0, 27, [-1.856, -0.1, -1.09], [4, 5, 4])])]),
    part([0.936, -5, 0], undefined, [], [part([1, 0, 0], [0.7854, 0, 0], [box(16, 27, [-2.088, -0.1, -2], [4, 5, 4])])]),
  ],
  sitting: [
    part([0, -3, 2.325], undefined, [box(3, 19, [-3, -4, -4.525], [6, 1, 6]), box(0, 15, [-4, -3, -3.525], [8, 6, 6])], [
      part([0, -1, -4.325], [0, 0, -3.1416], [box(3, 18, [-4, -3, -2.2], [8, 6, 3])]),
      part([0, -6, -0.2], undefined, [
        box(37, 8, [-1, -7, -3.3], [2, 4, 2], ANTENNA),
        box(37, 0, [-2, -11, -4.3], [4, 4, 4], ANTENNA),
        box(0, 0, [-4, -3, -7.325], [8, 5, 10]),
        box(56, 0, [-1, 0, -8.325], [2, 3, 2]),
      ]),
      part([-4, -5.6, -1.8], [0.4363, 0, 0], [], [part([0, 0.0893, 0.1198], [-1.0472, 0, 0], [box(36, 16, [-3.075, -0.9733, -1.9966], [3, 10, 4])])]),
      part([4, -5.6, -1.7], [0.4363, 0, 0], [], [part([0, -0.0015, -0.0808], [-1.0472, 0, 0], [box(50, 16, [0.075, -1.0443, -1.8997], [3, 10, 4])])]),
    ]),
    part([-2.1, -2.1, -2.075], undefined, [], [part([0.05, -1.9, 1.075], [-1.5708, 0, 0], [box(0, 27, [-2, 0.975, 0], [4, 5, 4])])]),
    part([2, -2, -2.075], undefined, [], [part([0.05, -2, 1.075], [-1.5708, 0, 0], [box(16, 27, [-2, 0.975, 0], [4, 5, 4])])]),
  ],
  star: [
    part([0, -5, 0], undefined, [box(0, 15, [-4, -6, -3], [8, 6, 6])], [
      part([0, -6, 0], undefined, [
        box(0, 0, [-4, -5, -5], [8, 5, 10]),
        box(56, 0, [-1, -2, -6], [2, 3, 2]),
        box(37, 8, [-1, -9, -1], [2, 4, 2], ANTENNA),
        box(37, 0, [-2, -13, -2], [4, 4, 4], ANTENNA),
      ]),
      part([-4, -6, 0], undefined, [], [part([1, 1, 0], [0, 0, 1.9199], [box(36, 16, [-1.5, -5, -2], [3, 10, 4])])]),
      part([4, -6, 0], undefined, [], [part([-1, 1, 0], [0, 0, -1.9199], [box(50, 16, [-1.5, -5, -2], [3, 10, 4])])]),
    ]),
    part([-3, -5, 0], undefined, [], [part([0.35, 2, 0.01], [0, 0, 0.2618], [box(0, 27, [-2, -2.5, -2], [4, 5, 4])])]),
    part([1, -5, 0], undefined, [], [part([1.65, 2, 0], [0, 0, -0.2618], [box(16, 27, [-2, -2.5, -2], [4, 5, 4])])]),
  ],
};

/** The statue model for a pose: the body layer under a root at 0 turned by π about z (`CopperGolemStatueModel.setupAnim`). */
const statueModel = (pose: StatuePose): EntityModel => ({ sheet: [64, 64], parts: [{ rotation: [0, 0, Math.PI], children: BODY_LAYERS[pose] }] });
export const STATUE_MODELS: Readonly<Record<StatuePose, EntityModel>> = {
  standing: statueModel('standing'),
  sitting: statueModel('sitting'),
  running: statueModel('running'),
  star: statueModel('star'),
};

const STATUE = /^minecraft:(?:waxed_)?(?:(exposed|weathered|oxidized)_)?copper_golem_statue$/;

/** The texture of a statue block (by oxidation stage; waxed shares it); undefined for other blocks. */
export function statueTexture(name: string): string | undefined {
  const match = STATUE.exec(name);
  if (match === null) return undefined;
  return `minecraft:entity/copper_golem/copper_golem${match[1] === undefined ? '' : `_${match[1]}`}`;
}

export function statuePoseOf(value: string | undefined): StatuePose {
  return (STATUE_POSES as readonly string[]).includes(value ?? '') ? (value as StatuePose) : 'standing';
}

const OPPOSITE: Readonly<Record<string, string>> = { north: 'south', south: 'north', west: 'east', east: 'west' };

/** `CopperGolemStatueBlockRenderer.createModelTransformation`. */
export function statuePlacement(facing: string | undefined): Pose {
  const yRot = horizontalYRot(OPPOSITE[facing ?? 'south']) ?? 180;
  return Pose.IDENTITY.translate(0.5, 0, 0.5).rotateY(-yRot * DEGREES);
}

export function copperGolemStatueSource(context: SourceContext): GeometrySource {
  const pixels = new TexturePixels(context.assets);
  return {
    name: 'copper golem statue',
    resolve(state) {
      const texture = statueTexture(state.name);
      if (texture === undefined) return undefined;
      const model = STATUE_MODELS[statuePoseOf(state.properties['copper_golem_pose'])];
      const quads = bakeEntityModel(model, statuePlacement(state.properties['facing']), {
        texture,
        renderType: 'cutout',
        pixels: pixels.get(texture),
      });
      return { part: fixedCellPart(quads) };
    },
  };
}
