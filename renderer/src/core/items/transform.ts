/**
 * The two kinds of item transforms (26.3):
 *
 * - A model's `display` entry for a display context (`ItemTransform`): rotation in degrees
 *   (applied x, then y, then z: `Quaternionf.rotationXYZ`), translation in pixels (÷16, clamped to
 *   ±5 blocks), scale (clamped to ±4). `ItemTransform.apply` translates, rotates, scales, then
 *   moves the model's centre (½, ½, ½) to the origin; a context no model in the chain defines
 *   only does the last step. Left-hand contexts negate translation x and rotation y and z.
 * - An item model definition's `transformation` (`com.mojang.math.Transformation`): a matrix
 *   translation · left rotation · scale · right rotation, or 16 numbers (row-major). Nested
 *   definitions compose outer · inner.
 *
 * Per layer the game applies the display transform, then the definition's transformation.
 */

import { Pose } from '../builtin/boxes.ts';
import type { ItemDisplayContext } from './index.ts';

export type V3 = readonly [number, number, number];

export interface ItemTransform {
  /** Degrees. */
  readonly rotation: V3;
  /** Blocks (the file's pixels ÷ 16, clamped). */
  readonly translation: V3;
  readonly scale: V3;
}

const clamp = (v: number, limit: number) => Math.min(limit, Math.max(-limit, v));

function vec3(value: unknown, fallback: V3): V3 {
  if (!Array.isArray(value) || value.length !== 3 || !value.every((v) => typeof v === 'number' && Number.isFinite(v))) return fallback;
  return [value[0], value[1], value[2]];
}

/** `ItemTransform.Deserializer`; undefined for a value that isn't an object. */
export function parseItemTransform(value: unknown): ItemTransform | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const json = value as Record<string, unknown>;
  const t = vec3(json['translation'], [0, 0, 0]);
  const s = vec3(json['scale'], [1, 1, 1]);
  return {
    rotation: vec3(json['rotation'], [0, 0, 0]),
    translation: [clamp(t[0] / 16, 5), clamp(t[1] / 16, 5), clamp(t[2] / 16, 5)],
    scale: [clamp(s[0], 4), clamp(s[1], 4), clamp(s[2], 4)],
  };
}

export const DEGREES = Math.PI / 180;

export function isLeftHand(context: ItemDisplayContext): boolean {
  return context === 'thirdperson_lefthand' || context === 'firstperson_lefthand';
}

/** `ItemTransform.apply`, post-multiplied onto `pose`; `undefined` is the game's NO_TRANSFORM. */
export function applyItemTransform(pose: Pose, transform: ItemTransform | undefined, leftHand: boolean): Pose {
  if (transform === undefined) return pose.translate(-0.5, -0.5, -0.5);
  const [tx, ty, tz] = transform.translation;
  const [rx, ry, rz] = transform.rotation;
  const [sx, sy, sz] = transform.scale;
  const flip = leftHand ? -1 : 1;
  return pose
    .translate(flip * tx, ty, tz)
    .rotateX(rx * DEGREES)
    .rotateY(flip * ry * DEGREES)
    .rotateZ(flip * rz * DEGREES)
    .scale(sx, sy, sz)
    .translate(-0.5, -0.5, -0.5);
}

/** `pose · other` (other's transform applied first). */
export function composePose(pose: Pose, other: Pose): Pose {
  const m = other.m;
  return pose.translate(m[3]!, m[7]!, m[11]!).linear([m[0]!, m[1]!, m[2]!, m[4]!, m[5]!, m[6]!, m[8]!, m[9]!, m[10]!]);
}

/** A unit quaternion's rotation matrix (row-major 3×3). */
function quaternionMatrix(x: number, y: number, z: number, w: number): number[] {
  const n = Math.hypot(x, y, z, w) || 1;
  x /= n;
  y /= n;
  z /= n;
  w /= n;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

/** A rotation as JSON: `[x, y, z, w]` or `{angle (degrees), axis: [x, y, z]}`. */
function parseRotation(value: unknown): number[] | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value) && value.length === 4 && value.every((v) => typeof v === 'number')) {
    const [x, y, z, w] = value as [number, number, number, number];
    return quaternionMatrix(x, y, z, w);
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const json = value as Record<string, unknown>;
    const axis = vec3(json['axis'], [0, 0, 0]);
    const angle = typeof json['angle'] === 'number' ? json['angle'] * DEGREES : 0;
    const l = Math.hypot(axis[0], axis[1], axis[2]);
    if (l === 0) return undefined;
    const s = Math.sin(angle / 2) / l;
    return quaternionMatrix(axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2));
  }
  return undefined;
}

/** A definition's `transformation`; undefined when absent or unreadable. */
export function parseTransformation(value: unknown): Pose | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value) && value.length === 16 && value.every((v) => typeof v === 'number')) {
    const m = value as number[];
    return Pose.IDENTITY.translate(m[3]!, m[7]!, m[11]!).linear([m[0]!, m[1]!, m[2]!, m[4]!, m[5]!, m[6]!, m[8]!, m[9]!, m[10]!]);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const json = value as Record<string, unknown>;
  const t = vec3(json['translation'], [0, 0, 0]);
  const s = vec3(json['scale'], [1, 1, 1]);
  let pose = Pose.IDENTITY.translate(t[0], t[1], t[2]);
  const left = parseRotation(json['left_rotation']);
  if (left !== undefined) pose = pose.linear(left);
  pose = pose.scale(s[0], s[1], s[2]);
  const right = parseRotation(json['right_rotation']);
  if (right !== undefined) pose = pose.linear(right);
  return pose;
}
