import type { Direction, Vec3 } from '../types.ts';

/**
 * The UV rectangle the game uses for a face whose `uv` is omitted, taken from the element's
 * unrotated `from`/`to` (26.3 `FaceBakery.defaultFaceUV`). V grows downwards, so y is flipped;
 * north and east faces are seen from outside, which flips their u.
 */
export function defaultFaceUv(from: Vec3, to: Vec3, direction: Direction): [number, number, number, number] {
  const [fx, fy, fz] = from;
  const [tx, ty, tz] = to;
  switch (direction) {
    case 'down':
      return [fx, 16 - tz, tx, 16 - fz];
    case 'up':
      return [fx, fz, tx, tz];
    case 'north':
      return [16 - tx, 16 - ty, 16 - fx, 16 - fy];
    case 'south':
      return [fx, 16 - ty, tx, 16 - fy];
    case 'west':
      return [fz, 16 - ty, tz, 16 - fy];
    case 'east':
      return [16 - tz, 16 - ty, 16 - fz, 16 - fy];
  }
}
