/**
 * Minecarts (`minecart`, `chest_`, `furnace_`, `tnt_`, `hopper_`, `spawner_`, `command_block_minecart`)
 * as 26.3's `AbstractMinecartRenderer` draws them with the default ("old") minecart behaviour:
 *
 *   translate(seeded offset of ±0.002) ·
 *   [on a rail: translate(to the point on the rail, at the average height of the points 0.3 ahead
 *    and behind)] · translate(0, 0.375, 0) · rotateY(180° − yaw) · rotateZ(−pitch)
 *
 * where on a rail the yaw is the direction from the front point to the back point
 * (`atan2(dz, dx)`) and the pitch `atan(dy) × 73` (`OldMinecartBehavior.getPos`/`getPosOffs`);
 * off a rail the saved `Rotation`. The cart body (`MinecartModel`, 64×32) is drawn after
 * scale(−1, −1, 1); the carried block at scale(0.75) · translate(−0.5, (offset − 8)/16, 0.5) ·
 * rotateY(90°), with the cart's light and entity shading. Display offsets: chest 8, hopper 1,
 * others 6, or the saved `DisplayOffset`; a saved `DisplayState` replaces the default block.
 */

import { DEGREES, Pose, type EntityModel } from '../builtin/boxes.ts';
import type { BlockState, Entity, Vec3 } from '../types.ts';
import type { EntityKit } from './kit.ts';
import { blockState, bool, num, pathOf, rotation } from './nbt.ts';
import type { EntityDrawing, EntityScene, EntitySource } from './types.ts';

const PI = Math.PI;

/** `MinecartModel.createBodyLayer`. */
export const MINECART_MODEL: EntityModel = {
  sheet: [64, 32],
  parts: [
    { offset: [0, 4, 0], rotation: [PI / 2, 0, 0], boxes: [{ uv: [0, 10], from: [-10, -8, -1], size: [20, 16, 2] }] },
    { offset: [-9, 4, 0], rotation: [0, (3 * PI) / 2, 0], boxes: [{ uv: [0, 0], from: [-8, -9, -1], size: [16, 8, 2] }] },
    { offset: [9, 4, 0], rotation: [0, PI / 2, 0], boxes: [{ uv: [0, 0], from: [-8, -9, -1], size: [16, 8, 2] }] },
    { offset: [0, 4, -7], rotation: [0, PI, 0], boxes: [{ uv: [0, 0], from: [-8, -9, -1], size: [16, 8, 2] }] },
    { offset: [0, 4, 7], boxes: [{ uv: [0, 0], from: [-8, -9, -1], size: [16, 8, 2] }] },
  ],
};

export const MINECART_TEXTURE = 'minecraft:entity/minecart/minecart';

const MINECARTS = new Set(['minecart', 'chest_minecart', 'furnace_minecart', 'tnt_minecart', 'hopper_minecart', 'spawner_minecart', 'command_block_minecart']);

/** `getDefaultDisplayBlockState` and `getDefaultDisplayOffset` per cart type. */
export function defaultContents(type: string, nbt: Entity['nbt']): { state: BlockState | undefined; offset: number } {
  switch (type) {
    case 'chest_minecart':
      return { state: { name: 'minecraft:chest', properties: { facing: 'north', type: 'single', waterlogged: 'false' } }, offset: 8 };
    case 'furnace_minecart':
      return { state: { name: 'minecraft:furnace', properties: { facing: 'north', lit: String((num(nbt, 'Fuel') ?? 0) > 0) } }, offset: 6 };
    case 'tnt_minecart':
      return { state: { name: 'minecraft:tnt', properties: { unstable: 'false' } }, offset: 6 };
    case 'hopper_minecart':
      return { state: { name: 'minecraft:hopper', properties: { enabled: String(bool(nbt, 'Enabled', true)), facing: 'down' } }, offset: 1 };
    case 'spawner_minecart':
      return { state: { name: 'minecraft:spawner', properties: {} }, offset: 6 };
    case 'command_block_minecart':
      return { state: { name: 'minecraft:command_block', properties: { conditional: 'false', facing: 'north' } }, offset: 6 };
    default:
      return { state: undefined, offset: 6 };
  }
}

// ---------------------------------------------------------------------------
// Rails (`OldMinecartBehavior`)
// ---------------------------------------------------------------------------

type Exit = readonly [number, number, number];

/** `AbstractMinecart.EXITS`. */
const EXITS: Readonly<Record<string, readonly [Exit, Exit]>> = {
  north_south: [[0, 0, -1], [0, 0, 1]],
  east_west: [[-1, 0, 0], [1, 0, 0]],
  ascending_east: [[-1, -1, 0], [1, 0, 0]],
  ascending_west: [[-1, 0, 0], [1, -1, 0]],
  ascending_north: [[0, 0, -1], [0, -1, 1]],
  ascending_south: [[0, -1, -1], [0, 0, 1]],
  south_east: [[0, 0, 1], [1, 0, 0]],
  south_west: [[0, 0, 1], [-1, 0, 0]],
  north_west: [[0, 0, -1], [-1, 0, 0]],
  north_east: [[0, 0, -1], [1, 0, 0]],
};

const RAILS = new Set(['minecraft:rail', 'minecraft:powered_rail', 'minecraft:detector_rail', 'minecraft:activator_rail']);

type StateAt = (x: number, y: number, z: number) => BlockState;

function railExits(state: BlockState): readonly [Exit, Exit] | undefined {
  if (!RAILS.has(state.name)) return undefined;
  return EXITS[state.properties['shape'] ?? 'north_south'];
}

/** `OldMinecartBehavior.getPos`: the point on the rail at or below (x, y, z), or undefined off rails. */
export function railPos(stateAt: StateAt, x: number, y: number, z: number): Vec3 | undefined {
  const i = Math.floor(x);
  let j = Math.floor(y);
  const k = Math.floor(z);
  if (RAILS.has(stateAt(i, j - 1, k).name)) j--;
  const exits = railExits(stateAt(i, j, k));
  if (exits === undefined) return undefined;
  const [a, b] = exits;
  const x0 = i + 0.5 + a[0] * 0.5;
  const y0 = j + 0.0625 + a[1] * 0.5;
  const z0 = k + 0.5 + a[2] * 0.5;
  const dx = i + 0.5 + b[0] * 0.5 - x0;
  const dy = (j + 0.0625 + b[1] * 0.5 - y0) * 2;
  const dz = k + 0.5 + b[2] * 0.5 - z0;
  let t: number;
  if (dx === 0) t = z - k;
  else if (dz === 0) t = x - i;
  else t = ((x - x0) * dx + (z - z0) * dz) * 2;
  let py = y0 + dy * t;
  if (dy < 0) py += 1;
  else if (dy > 0) py += 0.5;
  return [x0 + dx * t, py, z0 + dz * t];
}

/** `OldMinecartBehavior.getPosOffs`: the point `offset` blocks along the rail. */
export function railPosOffset(stateAt: StateAt, x: number, y: number, z: number, offset: number): Vec3 | undefined {
  const i = Math.floor(x);
  let j = Math.floor(y);
  const k = Math.floor(z);
  if (RAILS.has(stateAt(i, j - 1, k).name)) j--;
  const state = stateAt(i, j, k);
  const exits = railExits(state);
  if (exits === undefined) return undefined;
  let py = j;
  if ((state.properties['shape'] ?? '').startsWith('ascending')) py = j + 1;
  const [a, b] = exits;
  let dx = b[0] - a[0];
  let dz = b[2] - a[2];
  const length = Math.sqrt(dx * dx + dz * dz);
  dx /= length;
  dz /= length;
  const px = x + dx * offset;
  const pz = z + dz * offset;
  if (a[1] !== 0 && Math.floor(px) - i === a[0] && Math.floor(pz) - k === a[2]) py += a[1];
  else if (b[1] !== 0 && Math.floor(px) - i === b[0] && Math.floor(pz) - k === b[2]) py += b[1];
  return railPos(stateAt, px, py, pz);
}

export interface CartPlacement {
  /** Where the cart's pose starts (volume coordinates). */
  readonly origin: Vec3;
  readonly yaw: number;
  readonly pitch: number;
  readonly onRail: boolean;
}

/** `AbstractMinecartRenderer.oldRender`'s position and angles. */
export function cartPlacement(stateAt: StateAt, pos: Vec3, savedYaw: number, savedPitch: number): CartPlacement {
  const [x, y, z] = pos;
  const onRail = railPos(stateAt, x, y, z);
  if (onRail === undefined) return { origin: pos, yaw: savedYaw, pitch: savedPitch, onRail: false };
  const front = railPosOffset(stateAt, x, y, z, 0.3) ?? onRail;
  const back = railPosOffset(stateAt, x, y, z, -0.3) ?? onRail;
  const origin: Vec3 = [onRail[0], (front[1] + back[1]) / 2, onRail[2]];
  let dx = back[0] - front[0];
  let dy = back[1] - front[1];
  let dz = back[2] - front[2];
  const length = Math.hypot(dx, dy, dz);
  if (length === 0) return { origin, yaw: savedYaw, pitch: savedPitch, onRail: true };
  dx /= length;
  dy /= length;
  dz /= length;
  return { origin, yaw: (Math.atan2(dz, dx) * 180) / Math.PI, pitch: Math.atan(dy) * 73, onRail: true };
}

/** The small per-entity offset that keeps overlapping carts from fighting (`offsetSeed`). */
export function seededOffset(entityId: number): Vec3 {
  let seed = BigInt.asIntN(64, BigInt(entityId) * 493286711n);
  seed = BigInt.asIntN(64, seed * seed * 4392167121n + seed * 98761n);
  const at = (shift: bigint) => ((Number((seed >> shift) & 7n) + 0.5) / 8 - 0.5) * 0.004;
  return [at(16n), at(20n), at(24n)];
}

export function minecartSource(kit: EntityKit): EntitySource {
  let counter = 0;
  return {
    name: 'minecart',
    draw(entity: Entity, scene: EntityScene): EntityDrawing | undefined {
      const type = pathOf(entity.id);
      if (!entity.id.startsWith('minecraft:') || !MINECARTS.has(type)) return undefined;
      const [savedYaw, savedPitch] = rotation(entity.nbt);
      const place = cartPlacement((x, y, z) => scene.stateAt(x, y, z), entity.pos, savedYaw, savedPitch);
      const jitter = seededOffset(num(entity.nbt, 'LastEntityID') ?? counter++);
      const pose = Pose.IDENTITY.translate(place.origin[0] + jitter[0], place.origin[1] + jitter[1], place.origin[2] + jitter[2])
        .translate(0, 0.375, 0)
        .rotateY((180 - place.yaw) * DEGREES)
        .rotateZ(-place.pitch * DEGREES);

      const defaults = defaultContents(type, entity.nbt);
      const custom = blockState(entity.nbt['DisplayState']);
      const contents = custom ?? defaults.state;
      const offset = num(entity.nbt, 'DisplayOffset') ?? defaults.offset;
      const quads = kit.model(MINECART_MODEL, pose.scale(-1, -1, 1), MINECART_TEXTURE, 'cutout');
      if (contents !== undefined && contents.name !== 'minecraft:air') {
        const blockPose = pose.scale(0.75, 0.75, 0.75).translate(-0.5, (offset - 8) / 16, 0.5).rotateY(90 * DEGREES);
        quads.push(...kit.blocks.quads(contents, blockPose));
      }
      // Light: `getLightProbePosition` is the eye (0.85 × the 0.7 height above the feet).
      return { kind: 'drawn', pieces: [{ quads, lightAt: [entity.pos[0], entity.pos[1] + 0.595, entity.pos[2]] }] };
    },
  };
}
