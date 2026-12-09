/**
 * Vertex lighting as 26.3 does it with smooth lighting on (the default): per-vertex sky and
 * block light and ambient occlusion for JSON-model quads (`BlockModelLighter`), one light value
 * per quad for flat lighting, and the light-coordinate arithmetic of `LightCoordsUtil`.
 *
 * Light values here use the game's packed "light coordinates": block light × 16 in bits 0–7 and
 * sky light × 16 in bits 16–23, so a whole level `l` is `l << 4` and smooth averages keep
 * quarter levels exactly (`smoothBlend`) or truncate to 1/16 level (`smoothWeightedBlend`). The
 * mesher writes the two bytes (sky, block) per vertex; the shader samples the light map at
 * `value / 256 + 0.5 / 16`, as the game's `sample_lightmap` does.
 *
 * Cells are read from padded grids (one cell of border around the volume) so neighbourhood
 * sampling needs no bounds checks.
 */

import type { LightField } from '../light/index.ts';
import { DOWN, EAST, NORTH, SOUTH, UP, WEST } from './directions.ts';

/** Bits of the per-cell flag grid. */
export const CELL_SOLID = 1; // isSolidRender: blocks AO corner reads and the centre sample of inset faces
export const CELL_DARK = 2; // AO shade brightness 0.2 (else 1)
export const CELL_EMISSIVE = 4; // light coordinates are full bright (15, 15)

/** `LightCoordsUtil.FULL_BRIGHT`: block 15, sky 15. */
export const FULL_BRIGHT = (15 << 4) | (15 << 20);

/** Bits of `BakedModel.aoShape`. */
export const SHAPE_PARTIAL = 1; // smaller than the whole block side: interpolate the corner values
export const SHAPE_FLAT = 2; // min = max along the face's axis
export const SHAPE_BOUNDARY = 4; // and on the block's boundary on that side

/**
 * `BlockModelLighter.AdjacencyInfo.corners`: the four edge directions around each face, in the
 * order the AO vertex formulas use them (down W E N S; up E W N S; north U D E W; south W E D U;
 * west U D N S; east D U N S).
 */
export const AO_CORNERS: readonly (readonly number[])[] = [
  [WEST, EAST, NORTH, SOUTH],
  [EAST, WEST, NORTH, SOUTH],
  [UP, DOWN, EAST, WEST],
  [WEST, EAST, DOWN, UP],
  [UP, DOWN, NORTH, SOUTH],
  [DOWN, UP, NORTH, SOUTH],
];

/** `AmbientVertexRemap`: AO vertex k → the quad's vertex index, per face. */
export const AO_REMAP: readonly (readonly number[])[] = [
  [0, 1, 2, 3],
  [2, 3, 0, 1],
  [3, 0, 1, 2],
  [0, 1, 2, 3],
  [3, 0, 1, 2],
  [1, 2, 3, 0],
];

/**
 * `AdjacencyInfo.vert0Weights … vert3Weights`: per face and AO vertex, four pairs of
 * `SizeInfo`s whose face-shape products weight the four corner values. A `SizeInfo` is a
 * direction (its extent of the quad's bounding box: down = min y, up = max y, north = min z,
 * south = max z, west = min x, east = max x), `~` for 1 − that.
 */
const WEIGHT_TABLE = `
down  ~W S ~W ~S W ~S W S | ~W N ~W ~N W ~N W N | ~E N ~E ~N E ~N E N | ~E S ~E ~S E ~S E S
up    E S E ~S ~E ~S ~E S | E N E ~N ~E ~N ~E N | W N W ~N ~W ~N ~W N | W S W ~S ~W ~S ~W S
north U ~W U W ~U W ~U ~W | U ~E U E ~U E ~U ~E | D ~E D E ~D E ~D ~E | D ~W D W ~D W ~D ~W
south U ~W ~U ~W ~U W U W | D ~W ~D ~W ~D W D W | D ~E ~D ~E ~D E D E | U ~E ~U ~E ~U E U E
west  U S U ~S ~U ~S ~U S | U N U ~N ~U ~N ~U N | D N D ~N ~D ~N ~D N | D S D ~S ~D ~S ~D S
east  ~D S ~D ~S D ~S D S | ~D N ~D ~N D ~N D N | ~U N ~U ~N U ~N U N | ~U S ~U ~S U ~S U S`;

const LETTER: Readonly<Record<string, number>> = { D: DOWN, U: UP, N: NORTH, S: SOUTH, W: WEST, E: EAST };

/** Per face × AO vertex × 8: indices into the 12-entry face shape (direction, or direction + 6 for 1 − it). */
export const AO_WEIGHT_INDEX: Uint8Array = (() => {
  const out = new Uint8Array(6 * 4 * 8);
  const rows = WEIGHT_TABLE.trim().split('\n');
  rows.forEach((row, face) => {
    const verts = row.replace(/^\w+\s+/, '').split('|');
    verts.forEach((vert, k) => {
      vert.trim().split(/\s+/).forEach((token, j) => {
        const flip = token.startsWith('~');
        out[(face * 4 + k) * 8 + j] = LETTER[flip ? token.slice(1) : token]! + (flip ? 6 : 0);
      });
    });
  });
  return out;
})();

const f32 = Math.fround;
const DARK = f32(0.2);

/** AO brightness by the number (0–4) of dark samples among a vertex's four: the mean, in float. */
export const AO_BY_DARK: Float32Array = Float32Array.from([0, 1, 2, 3, 4], (n) => f32(f32((4 - n) + f32(n * DARK)) * 0.25));

/** `ARGB.as8BitChannel`: floor(f × 255) in float. */
export const as8Bit = (f: number): number => Math.floor(f32(f * 255));

/** `ARGB.scaleRGB` on one channel: truncate(channel × scale) in float, clamped to 0–255. */
export const scaleChannel = (c: number, scale: number): number => Math.min(255, Math.max(0, Math.trunc(f32(c * scale))));

/** `LightCoordsUtil.smoothBlend`: the mean of four light coordinates, dark samples counting as the centre's. */
export function smoothBlend(a: number, b: number, c: number, centre: number): number {
  if (((centre >> 20) & 15) > 2 || ((centre >> 4) & 15) > 2) {
    if (a === 0) a = centre;
    else if (((a >> 20) & 15) === 0) a |= centre & 0xff0000;
    if (b === 0) b = centre;
    else if (((b >> 20) & 15) === 0) b |= centre & 0xff0000;
    if (c === 0) c = centre;
    else if (((c >> 20) & 15) === 0) c |= centre & 0xff0000;
  }
  return ((a + b + c + centre) >> 2) & 0xff00ff;
}

/** `LightCoordsUtil.smoothWeightedBlend`: each channel Σ value × weight in float, truncated. */
export function smoothWeightedBlend(a: number, b: number, c: number, d: number, wa: number, wb: number, wc: number, wd: number): number {
  const sky = Math.trunc(
    f32(f32(f32(f32(((a >> 16) & 255) * wa) + f32(((b >> 16) & 255) * wb)) + f32(((c >> 16) & 255) * wc)) + f32(((d >> 16) & 255) * wd)),
  );
  const block = Math.trunc(f32(f32(f32(f32((a & 255) * wa) + f32((b & 255) * wb)) + f32((c & 255) * wc)) + f32((d & 255) * wd)));
  return (block & 255) | ((sky & 255) << 16);
}

/** `LightCoordsUtil.lightCoordsWithEmission`: an element's `light_emission` raises both channels to at least it, in whole levels. */
export function withEmission(coords: number, emission: number): number {
  if (emission === 0) return coords;
  const sky = Math.max((coords >> 20) & 15, emission);
  const block = Math.max((coords >> 4) & 15, emission);
  return (block << 4) | (sky << 20);
}

/** A quad's bounding box and the game's face-shape facts about it (`BlockModelLighter.prepareQuadShape`). */
export function quadShape(positions: ArrayLike<number>, offset: number, face: number, weights: Float32Array, weightOffset: number): number {
  let minX = 32, minY = 32, minZ = 32, maxX = -32, maxY = -32, maxZ = -32;
  for (let v = 0; v < 4; v++) {
    const x = f32(positions[offset + v * 3]!), y = f32(positions[offset + v * 3 + 1]!), z = f32(positions[offset + v * 3 + 2]!);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const LOW = f32(1e-4), HIGH = f32(0.9999);
  let partial: boolean, flat: boolean, boundary: boolean;
  if (face === DOWN || face === UP) {
    partial = minX >= LOW || minZ >= LOW || maxX <= HIGH || maxZ <= HIGH;
    flat = same(minY, maxY);
    boundary = face === DOWN ? minY < LOW : maxY > HIGH;
  } else if (face === NORTH || face === SOUTH) {
    partial = minX >= LOW || minY >= LOW || maxX <= HIGH || maxY <= HIGH;
    flat = same(minZ, maxZ);
    boundary = face === NORTH ? minZ < LOW : maxZ > HIGH;
  } else {
    partial = minY >= LOW || minZ >= LOW || maxY <= HIGH || maxZ <= HIGH;
    flat = same(minX, maxX);
    boundary = face === WEST ? minX < LOW : maxX > HIGH;
  }
  if (partial) {
    const shape = SHAPE_SCRATCH;
    shape[DOWN] = minY;
    shape[UP] = maxY;
    shape[NORTH] = minZ;
    shape[SOUTH] = maxZ;
    shape[WEST] = minX;
    shape[EAST] = maxX;
    for (let d = 0; d < 6; d++) shape[d + 6] = f32(1 - shape[d]!);
    for (let k = 0; k < 4; k++) {
      const base = (face * 4 + k) * 8;
      for (let j = 0; j < 4; j++) {
        weights[weightOffset + k * 4 + j] = f32(shape[AO_WEIGHT_INDEX[base + j * 2]!]! * shape[AO_WEIGHT_INDEX[base + j * 2 + 1]!]!);
      }
    }
  }
  return (partial ? SHAPE_PARTIAL : 0) | (flat ? SHAPE_FLAT : 0) | (flat && boundary ? SHAPE_BOUNDARY : 0);
}

const SHAPE_SCRATCH = new Float32Array(12);

// Float positions from different rotation paths may differ in the last bits where the game's
// float arithmetic gives equal values.
const same = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;

/**
 * The light and occlusion facts of every cell of a volume plus a one-cell border, for one
 * meshing pass. `light` holds sky << 4 | block (whole levels) per padded cell; `flags` the
 * CELL_* bits of the cell's state (hidden cells count as air).
 */
export class CellLight {
  /** Padded index offset of the neighbour in each direction. */
  readonly step: Int32Array;
  readonly px: number;
  private readonly memoCell = new Int32Array(12).fill(-1);
  private readonly memoLight = new Int32Array(48);
  private readonly memoDark = new Uint8Array(48);
  readonly pz: number;
  readonly layer: number;
  readonly size: readonly [number, number, number];
  readonly light: Uint8Array;
  readonly flags: Uint8Array;

  constructor(size: readonly [number, number, number], light: Uint8Array, flags: Uint8Array) {
    this.size = size;
    this.light = light;
    this.flags = flags;
    this.px = size[0] + 2;
    this.pz = size[2] + 2;
    this.layer = this.px * this.pz;
    const s = new Int32Array(6);
    s[DOWN] = -this.layer;
    s[UP] = this.layer;
    s[NORTH] = -this.px;
    s[SOUTH] = this.px;
    s[WEST] = -1;
    s[EAST] = 1;
    this.step = s;
  }

  /** Padded index of volume cell (x, y, z). */
  index(x: number, y: number, z: number): number {
    return x + 1 + (z + 1) * this.px + (y + 1) * this.layer;
  }

  /**
   * `Cache.getLightCoords` for the state in padded cell `i` at its own position: full bright
   * for emissive states, else the cell's sky and block light (block light already includes the
   * state's emission).
   */
  coords(i: number): number {
    if ((this.flags[i]! & CELL_EMISSIVE) !== 0) return FULL_BRIGHT;
    const v = this.light[i]!;
    return ((v & 15) << 4) | ((v >> 4) << 20);
  }

  /** Light of padded cell `i` as seen by a block whose state has `emission` and `emissive` (flat lighting). */
  coordsFor(i: number, emission: number, emissive: boolean): number {
    if (emissive) return FULL_BRIGHT;
    const v = this.light[i]!;
    return (Math.max(v & 15, emission) << 4) | ((v >> 4) << 20);
  }

  /**
   * Smooth lighting for a face of the block in padded cell `cell` (`prepareQuadAmbientOcclusion`):
   * writes, per AO vertex k (not yet remapped to quad vertices), the blended light coordinates to
   * `light[k]` and the number of dark AO samples (0–4) to `dark[k]`.
   */
  smooth(cell: number, face: number, cubic: boolean, light: Int32Array, dark: Uint8Array): void {
    // Blocks with many quads facing one way (stairs, fences, plants) ask again for the same
    // face of the same cell: answer those from the last result.
    const key = face * 2 + (cubic ? 1 : 0);
    const memo = key * 4;
    if (this.memoCell[key] === cell) {
      light[0] = this.memoLight[memo]!;
      light[1] = this.memoLight[memo + 1]!;
      light[2] = this.memoLight[memo + 2]!;
      light[3] = this.memoLight[memo + 3]!;
      dark[0] = this.memoDark[memo]!;
      dark[1] = this.memoDark[memo + 1]!;
      dark[2] = this.memoDark[memo + 2]!;
      dark[3] = this.memoDark[memo + 3]!;
      return;
    }
    this.compute(cell, face, cubic, light, dark);
    this.memoCell[key] = cell;
    this.memoLight.set(light, memo);
    this.memoDark.set(dark, memo);
  }

  private compute(cell: number, face: number, cubic: boolean, light: Int32Array, dark: Uint8Array): void {
    const { flags, step } = this;
    const out = step[face]!;
    const p = cubic ? cell + out : cell;
    const corners = AO_CORNERS[face]!;
    const s0 = step[corners[0]!]!, s1 = step[corners[1]!]!, s2 = step[corners[2]!]!, s3 = step[corners[3]!]!;
    const e0 = p + s0, e1 = p + s1, e2 = p + s2, e3 = p + s3;
    const l0 = this.coords(e0), l1 = this.coords(e1), l2 = this.coords(e2), l3 = this.coords(e3);
    const d0 = (flags[e0]! >> 1) & 1, d1 = (flags[e1]! >> 1) & 1, d2 = (flags[e2]! >> 1) & 1, d3 = (flags[e3]! >> 1) & 1;
    // Light passes beside an edge cell when the cell beyond it (in the face's direction) is not solid.
    const b0 = (flags[e0 + out]! & CELL_SOLID) === 0;
    const b1 = (flags[e1 + out]! & CELL_SOLID) === 0;
    const b2 = (flags[e2 + out]! & CELL_SOLID) === 0;
    const b3 = (flags[e3 + out]! & CELL_SOLID) === 0;
    // Corner cells; when closed off they copy edge 0 (the game's quirk, for every corner).
    let l02 = l0, l03 = l0, l12 = l0, l13 = l0;
    let d02 = d0, d03 = d0, d12 = d0, d13 = d0;
    if (b2 || b0) {
      const c = e0 + s2;
      l02 = this.coords(c);
      d02 = (flags[c]! >> 1) & 1;
    }
    if (b3 || b0) {
      const c = e0 + s3;
      l03 = this.coords(c);
      d03 = (flags[c]! >> 1) & 1;
    }
    if (b2 || b1) {
      const c = e1 + s2;
      l12 = this.coords(c);
      d12 = (flags[c]! >> 1) & 1;
    }
    if (b3 || b1) {
      const c = e1 + s3;
      l13 = this.coords(c);
      d13 = (flags[c]! >> 1) & 1;
    }
    // The centre: the cell in front of the face, unless the face is inset and that cell is solid.
    const front = cell + out;
    const lc = cubic || (flags[front]! & CELL_SOLID) === 0 ? this.coords(front) : this.coords(cell);
    const dc = (flags[p]! >> 1) & 1;

    light[0] = smoothBlend(l3, l0, l03, lc);
    light[1] = smoothBlend(l2, l0, l02, lc);
    light[2] = smoothBlend(l2, l1, l12, lc);
    light[3] = smoothBlend(l3, l1, l13, lc);
    dark[0] = d3 + d0 + d03 + dc;
    dark[1] = d2 + d0 + d02 + dc;
    dark[2] = d2 + d1 + d12 + dc;
    dark[3] = d3 + d1 + d13 + dc;
  }
}

/**
 * Builds the padded light grid from a light field: the volume's cells, and the one-cell border
 * from the field's own answers outside the volume.
 */
export function paddedLight(field: LightField): Uint8Array {
  const [sx, sy, sz] = field.size;
  const px = sx + 2, py = sy + 2, pz = sz + 2;
  const out = new Uint8Array(px * py * pz);
  const { sky, block } = field;
  for (let y = -1; y <= sy; y++) {
    for (let z = -1; z <= sz; z++) {
      const row = (y + 1) * px * pz + (z + 1) * px + 1;
      if (y >= 0 && y < sy && z >= 0 && z < sz) {
        const from = (y * sz + z) * sx;
        for (let x = 0; x < sx; x++) out[row + x] = (sky[from + x]! << 4) | block[from + x]!;
        out[row - 1] = (field.skyAt(-1, y, z) << 4) | field.blockAt(-1, y, z);
        out[row + sx] = (field.skyAt(sx, y, z) << 4) | field.blockAt(sx, y, z);
      } else {
        for (let x = -1; x <= sx; x++) out[row + x] = (field.skyAt(x, y, z) << 4) | field.blockAt(x, y, z);
      }
    }
  }
  return out;
}
