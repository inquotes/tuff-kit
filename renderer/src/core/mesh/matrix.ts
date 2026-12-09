/**
 * 3×3 matrices for baking, row-major: `m[row * 3 + col]`, acting on column vectors (v' = M·v).
 * Only used while baking, never in the per-block loop, so plain arrays are fine.
 */

export type Mat3 = readonly number[];

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function multiply(a: Mat3, b: Mat3): number[] {
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!;
    }
  }
  return out;
}

export function transpose(m: Mat3): number[] {
  return [m[0]!, m[3]!, m[6]!, m[1]!, m[4]!, m[7]!, m[2]!, m[5]!, m[8]!];
}

export function apply(m: Mat3, x: number, y: number, z: number): [number, number, number] {
  return [
    m[0]! * x + m[1]! * y + m[2]! * z,
    m[3]! * x + m[4]! * y + m[5]! * z,
    m[6]! * x + m[7]! * y + m[8]! * z,
  ];
}

/** Counter-clockwise rotation by `radians` about +x, +y or +z (right-handed, as JOML's `rotation`). */
export function axisRotation(axis: 0 | 1 | 2, radians: number): number[] {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  switch (axis) {
    case 0:
      return [1, 0, 0, 0, c, -s, 0, s, c];
    case 1:
      return [c, 0, s, 0, 1, 0, -s, 0, c];
    case 2:
      return [c, -s, 0, s, c, 0, 0, 0, 1];
  }
}

/**
 * Rotation by a whole number of quarter turns, built from exact 0/±1 entries so placement
 * rotations stay exact (no 6.1e-17 from cos(π/2)).
 */
export function quarterTurns(axis: 0 | 1 | 2, degrees: number): number[] {
  const q = ((Math.round(degrees / 90) % 4) + 4) % 4;
  const c = [1, 0, -1, 0][q]!;
  const s = [0, 1, 0, -1][q]!;
  switch (axis) {
    case 0:
      return [1, 0, 0, 0, c, -s, 0, s, c];
    case 1:
      return [c, 0, s, 0, 1, 0, -s, 0, c];
    case 2:
      return [c, -s, 0, s, c, 0, 0, 0, 1];
  }
}

export function isIdentity(m: Mat3): boolean {
  for (let i = 0; i < 9; i++) if (m[i] !== IDENTITY[i]) return false;
  return true;
}
