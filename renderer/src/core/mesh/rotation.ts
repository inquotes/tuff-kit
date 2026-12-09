/**
 * The rotations a model goes through while baking, as the 26.3 game builds them
 * (`CuboidRotation`, `Quadrant.fromXYZAngles`, `BlockMath.getFaceTransformation`).
 */

import type { ModelElement, ModelPlacement } from '../types.ts';
import { DIR_VECTORS, nearestDirection, type Dir } from './directions.ts';
import { IDENTITY, apply, axisRotation, isIdentity, multiply, quarterTurns, transpose, type Mat3 } from './matrix.ts';

const DEG = Math.PI / 180;

/**
 * The linear part of an element's rotation (applied about its origin), including `rescale`.
 * Single axis: a counter-clockwise turn about +axis. `{x, y, z}`: Rz·Ry·Rx. With `rescale`, each
 * local axis is stretched by 1 / (largest |component| of that axis once rotated), so a 45° plane
 * still spans the whole block.
 */
export function elementMatrix(rotation: NonNullable<ModelElement['rotation']>): Mat3 {
  let m: Mat3;
  if (rotation.axis !== undefined) {
    if (rotation.angle === 0) return IDENTITY;
    m = axisRotation(rotation.axis === 'x' ? 0 : rotation.axis === 'y' ? 1 : 2, rotation.angle * DEG);
  } else {
    m = multiply(multiply(axisRotation(2, rotation.z * DEG), axisRotation(1, rotation.y * DEG)), axisRotation(0, rotation.x * DEG));
  }
  if (!rotation.rescale || isIdentity(m)) return m;
  const scale = [0, 1, 2].map((axis) => {
    // Column `axis` of m is where the unit axis goes.
    const x = Math.abs(m[axis]!);
    const y = Math.abs(m[3 + axis]!);
    const z = Math.abs(m[6 + axis]!);
    return 1 / Math.max(x, y, z);
  });
  // M · diag(scale): scales the columns.
  return m.map((v, i) => v * scale[i % 3]!);
}

/**
 * A blockstate placement's rotation: x first, then y, then z (Rz·Ry·Rx), each a clockwise
 * quarter turn per 90° seen from +axis, so `y: 90` turns north to east and `x: 90` turns up to
 * north.
 */
export function placementMatrix(placement: Pick<ModelPlacement, 'x' | 'y' | 'z'>): Mat3 {
  return multiply(multiply(quarterTurns(2, -placement.z), quarterTurns(1, -placement.y)), quarterTurns(0, -placement.x));
}

/** Where a direction ends up under a rotation (the game's `Direction.rotate`). */
export function rotateDirection(m: Mat3, dir: Dir): Dir {
  const [x, y, z] = DIR_VECTORS[dir]!;
  const [rx, ry, rz] = apply(m, x, y, z);
  const d = nearestDirection(rx, ry, rz);
  return d === -1 ? dir : d;
}

/**
 * Each face's own frame: the rotation that takes the south face (normal +z, u along +x, v along
 * +y) to that face (`BlockMath.VANILLA_UV_TRANSFORM_LOCAL_TO_GLOBAL`).
 */
const LOCAL_TO_GLOBAL: readonly Mat3[] = [
  quarterTurns(0, 90), // down: +z → -y
  quarterTurns(0, -90), // up: +z → +y
  quarterTurns(1, 180), // north
  IDENTITY, // south
  quarterTurns(1, -90), // west
  quarterTurns(1, 90), // east
];

/**
 * The matrix uvlock applies to a face's UVs (centred on 0.5) under the placement rotation `m`:
 * the inverse of `BlockMath.getFaceTransformation(m, dir)`, which maps the face's own frame
 * through `m` into the frame of the face it lands on. Identity when `m` is.
 */
export function uvLockMatrix(m: Mat3, dir: Dir): Mat3 {
  if (isIdentity(m)) return IDENTITY;
  const toGlobal = multiply(m, LOCAL_TO_GLOBAL[dir]!);
  const [nx, ny, nz] = apply(toGlobal, 0, 0, 1);
  const landed = nearestDirection(nx, ny, nz);
  const face = multiply(transpose(LOCAL_TO_GLOBAL[landed === -1 ? dir : landed]!), toGlobal);
  // Pure rotations: the inverse is the transpose.
  return transpose(face);
}
