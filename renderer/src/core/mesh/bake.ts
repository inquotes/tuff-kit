/**
 * Baking: one model at one blockstate placement → quads in block-local space, as the game's
 * `UnbakedCuboidGeometry.bake` + `FaceBakery.bakeQuad` do it (26.3). Done once per distinct
 * (model, placement) and reused for every block that draws it.
 */

import type { ModelElement, ModelFace, ModelPlacement, ResolvedModel } from '../types.ts';
import { DIR_AXIS, dirOf, nearestDirection, UP, type Dir } from './directions.ts';
import { quadShape } from './lighting.ts';
import { apply, isIdentity, type Mat3 } from './matrix.ts';
import { elementMatrix, placementMatrix, rotateDirection, uvLockMatrix } from './rotation.ts';

/** Render layers, in draw order. */
export const SOLID = 0;
export const CUTOUT = 1;
export const TRANSLUCENT = 2;
export type Layer = typeof SOLID | typeof CUTOUT | typeof TRANSLUCENT;
export const LAYER_NAMES = ['solid', 'cutout', 'translucent'] as const;

/** What baking needs to know about textures: where they sit in the atlas and what their pixels hold. */
export interface TextureLookup {
  /** Atlas UVs of the texture's (first frame's) corners; v grows downwards. */
  rect(id: string): { readonly u0: number; readonly v0: number; readonly u1: number; readonly v1: number };
  /**
   * The layer the texture's pixels inside the given area (0–1 sprite units, min ≤ max) need:
   * any partly transparent pixel → translucent, else any fully transparent pixel → cutout, else
   * solid (`SpriteContents.computeTransparency`).
   */
  layer(id: string, uMin: number, vMin: number, uMax: number, vMax: number): Layer;
}

/** Floats per baked quad in `BakedModel.geometry`: 4 × (x, y, z), then 4 × (u, v). */
export const QUAD_FLOATS = 20;

/**
 * A model baked at one placement. Quad i's data is at `geometry[i * QUAD_FLOATS …]`: four
 * corners in block units (0–1 for a full cube; the block's minimum corner is the origin), then
 * their atlas UVs. Corners are in the game's order for that face, so a later lighting pass can
 * match them to its neighbourhood samples.
 */
export interface BakedModel {
  readonly quadCount: number;
  readonly geometry: Float32Array;
  /** Rotated `cullface` per quad, or -1 for a quad that is always drawn. */
  readonly cull: Int8Array;
  /** The direction the quad faces after all rotations (nearest axis; up when degenerate). */
  readonly face: Uint8Array;
  /**
   * The direction whose directional shade the quad takes: its facing, or the element's
   * `shade_direction_override`. Look the brightness up in `CARDINAL_SHADE` / `SHADE_BYTES`.
   */
  readonly shadeDir: Uint8Array;
  readonly layer: Uint8Array;
  /** -1 when untinted. */
  readonly tintIndex: Int16Array;
  /** 0–15. */
  readonly emission: Uint8Array;
  /** The model's `ambientocclusion` flag (for the lighting pass). */
  readonly ambientOcclusion: boolean;
  /** Per quad: `SHAPE_*` bits from `lighting.ts` (partial, flat in its axis, on the block boundary). */
  readonly aoShape: Uint8Array;
  /**
   * Per quad, 16 floats: for each AO vertex k, the weights of the four corner values at that
   * vertex (`BlockModelLighter`'s non-cubic weights). Only filled for partial quads.
   */
  readonly aoWeights: Float32Array;
  /** Texture IDs used, for reports. */
  readonly textures: readonly string[];
}

/** `CardinalLighting.DEFAULT` (overworld): down 0.5, up 1, north/south 0.8, west/east 0.6. */
export const CARDINAL_SHADE: readonly number[] = [0.5, 1, 0.8, 0.8, 0.6, 0.6];
/** The same as vertex colour bytes: `floor(f × 255)` in float, as `ARGB.as8BitChannel`. */
export const SHADE_BYTES: readonly number[] = CARDINAL_SHADE.map((f) => Math.floor(Math.fround(Math.fround(f) * 255)));

/**
 * Corner selection per face, the game's `FaceInfo`: for each of the 4 corners, whether x, y, z
 * come from `to` (1) or `from` (0).
 */
const FACE_CORNERS: readonly (readonly (readonly [number, number, number])[])[] = [
  [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]], // down
  [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], // up
  [[1, 1, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0]], // north
  [[0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1]], // south
  [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]], // west
  [[1, 1, 1], [1, 0, 1], [1, 0, 0], [1, 1, 0]], // east
];

const BLOCK_MIDDLE = 0.5;

/** Bakes `model` as placed by `placement`. Never throws. */
export function bakeModel(model: ResolvedModel, placement: Pick<ModelPlacement, 'x' | 'y' | 'z' | 'uvlock'>, textures: TextureLookup): BakedModel {
  const rotation = placementMatrix(placement);
  const rotated = !isIdentity(rotation);
  const quads: QuadDraft[] = [];
  for (const element of model.elements) bakeElement(element, rotation, rotated, placement.uvlock, textures, quads);

  const n = quads.length;
  const geometry = new Float32Array(n * QUAD_FLOATS);
  const cull = new Int8Array(n);
  const face = new Uint8Array(n);
  const shadeDir = new Uint8Array(n);
  const layer = new Uint8Array(n);
  const tintIndex = new Int16Array(n);
  const emission = new Uint8Array(n);
  const aoShape = new Uint8Array(n);
  const aoWeights = new Float32Array(n * 16);
  const used = new Set<string>();
  quads.forEach((q, i) => {
    geometry.set(q.positions, i * QUAD_FLOATS);
    geometry.set(q.uvs, i * QUAD_FLOATS + 12);
    cull[i] = q.cull;
    face[i] = q.face;
    shadeDir[i] = q.shadeDir;
    layer[i] = q.layer;
    tintIndex[i] = q.tintIndex;
    emission[i] = q.emission;
    aoShape[i] = quadShape(q.positions, 0, q.face, aoWeights, i * 16);
    used.add(q.texture);
  });
  return {
    quadCount: n,
    geometry,
    cull,
    face,
    shadeDir,
    layer,
    tintIndex,
    emission,
    ambientOcclusion: model.ambientOcclusion,
    aoShape,
    aoWeights,
    textures: [...used],
  };
}

/**
 * `FaceBakery.recalculateWinding`: reorders a quad's corners (and their UVs with them) into the
 * corner order of the direction it ends up facing, matched by the bounding box extents. The
 * game does this for every quad of an unrotated element, so ambient occlusion and the
 * triangle split (corners 0–2) land on the same corners as for an unrotated face.
 */
function recalculateWinding(positions: number[], uvs: number[], facing: Dir): void {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < 4; v++) {
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a]!, positions[v * 3 + a]!);
      max[a] = Math.max(max[a]!, positions[v * 3 + a]!);
    }
  }
  const corners = FACE_CORNERS[facing]!;
  for (let i = 0; i < 4; i++) {
    const want = corners[i]!;
    let found = -1;
    for (let j = i; j < 4 && found < 0; j++) {
      let match = true;
      for (let a = 0; a < 3 && match; a++) match = Math.abs(positions[j * 3 + a]! - (want[a] ? max[a]! : min[a]!)) < 1e-6;
      if (match) found = j;
    }
    if (found < 0) return; // the game throws; leave such a quad as it is
    if (found !== i) {
      for (let a = 0; a < 3; a++) [positions[i * 3 + a], positions[found * 3 + a]] = [positions[found * 3 + a]!, positions[i * 3 + a]!];
      for (let a = 0; a < 2; a++) [uvs[i * 2 + a], uvs[found * 2 + a]] = [uvs[found * 2 + a]!, uvs[i * 2 + a]!];
    }
  }
}

interface QuadDraft {
  positions: number[];
  uvs: number[];
  cull: Dir | -1;
  face: Dir;
  shadeDir: Dir;
  layer: Layer;
  tintIndex: number;
  emission: number;
  texture: string;
}

function bakeElement(
  element: ModelElement,
  rotation: Mat3,
  rotated: boolean,
  uvlock: boolean,
  textures: TextureLookup,
  out: QuadDraft[],
): void {
  const from = element.from.map((v) => v / 16);
  const to = element.to.map((v) => v / 16);
  // A flat element only draws the faces of the axis it is flat in.
  const flat = [from[0] === to[0], from[1] === to[1], from[2] === to[2]];
  const drawAxis = [!flat[1] && !flat[2], !flat[0] && !flat[2], !flat[0] && !flat[1]];

  const elementRotation = element.rotation === undefined ? undefined : elementMatrix(element.rotation);
  const origin = element.rotation === undefined ? [0, 0, 0] : element.rotation.origin.map((v) => v / 16);
  const shadeOverride = element.shadeDirectionOverride === undefined ? -1 : dirOf(element.shadeDirectionOverride);

  for (const [name, face] of Object.entries(element.faces) as [keyof typeof element.faces, ModelFace][]) {
    const dir = dirOf(name);
    if (!drawAxis[DIR_AXIS[dir]!]) continue;

    const positions: number[] = [];
    for (const corner of FACE_CORNERS[dir]!) {
      let x = corner[0] ? to[0]! : from[0]!;
      let y = corner[1] ? to[1]! : from[1]!;
      let z = corner[2] ? to[2]! : from[2]!;
      if (elementRotation !== undefined) {
        [x, y, z] = apply(elementRotation, x - origin[0]!, y - origin[1]!, z - origin[2]!);
        x += origin[0]!;
        y += origin[1]!;
        z += origin[2]!;
      }
      if (rotated) {
        [x, y, z] = apply(rotation, x - BLOCK_MIDDLE, y - BLOCK_MIDDLE, z - BLOCK_MIDDLE);
        x += BLOCK_MIDDLE;
        y += BLOCK_MIDDLE;
        z += BLOCK_MIDDLE;
      }
      positions.push(x, y, z);
    }

    const uvs = faceUvs(face, uvlock && rotated ? uvLockMatrix(rotation, dir) : undefined, textures.rect(face.texture));
    const facing = quadFacing(positions);
    if (elementRotation === undefined && facing !== -1) recalculateWinding(positions, uvs, facing);
    const [u1, v1, u2, v2] = face.uv;
    const layer: Layer = face.forceTranslucent
      ? TRANSLUCENT
      : textures.layer(face.texture, Math.min(u1, u2) / 16, Math.min(v1, v2) / 16, Math.max(u1, u2) / 16, Math.max(v1, v2) / 16);

    out.push({
      positions,
      uvs,
      cull: face.cullface === undefined ? -1 : rotateDirection(rotation, dirOf(face.cullface)),
      face: facing === -1 ? UP : facing,
      shadeDir: shadeOverride === -1 ? (facing === -1 ? UP : facing) : shadeOverride,
      layer,
      tintIndex: face.tintIndex,
      emission: element.lightEmission,
      texture: face.texture,
    });
  }
}

/**
 * The four corners' atlas UVs. Corner i takes UV corner (i + rotation/90) mod 4 of the face's
 * `uv` rectangle, whose corners go (u1, v1), (u1, v2), (u2, v2), (u2, v1); flipped rectangles
 * stay flipped. With uvlock, each UV is then turned about the texture centre by the inverse face
 * transformation.
 */
export function faceUvs(
  face: Pick<ModelFace, 'uv' | 'rotation'>,
  lock: Mat3 | undefined,
  rect: { readonly u0: number; readonly v0: number; readonly u1: number; readonly v1: number },
): number[] {
  const [u1, v1, u2, v2] = face.uv;
  const shift = Math.round(face.rotation / 90);
  const out: number[] = [];
  for (let i = 0; i < 4; i++) {
    const k = (i + shift) % 4;
    let u = (k === 0 || k === 1 ? u1 : u2) / 16;
    let v = (k === 0 || k === 3 ? v1 : v2) / 16;
    if (lock !== undefined) {
      const [x, y] = apply(lock, u - 0.5, v - 0.5, 0);
      u = x + 0.5;
      v = y + 0.5;
    }
    out.push(rect.u0 + (rect.u1 - rect.u0) * u, rect.v0 + (rect.v1 - rect.v0) * v);
  }
  return out;
}

/**
 * The game's `FaceBakery.calculateFacing`: nearest direction to the normal of the first three
 * corners, or -1 when degenerate (the quad then faces up and keeps its winding).
 */
function quadFacing(p: readonly number[]): Dir | -1 {
  const ax = p[3]! - p[0]!;
  const ay = p[4]! - p[1]!;
  const az = p[5]! - p[2]!;
  const bx = p[6]! - p[0]!;
  const by = p[7]! - p[1]!;
  const bz = p[8]! - p[2]!;
  const nx = ay * bz - az * by;
  const ny = az * bx - ax * bz;
  const nz = ax * by - ay * bx;
  const length = Math.hypot(nx, ny, nz);
  return nearestDirection(nx / length, ny / length, nz / length);
}
