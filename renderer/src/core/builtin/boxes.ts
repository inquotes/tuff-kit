/**
 * Entity-style boxes: the geometry the game's block entity renderers draw in code
 * (`ModelPart`, `ModelPart.Cube`, `ModelPart.Polygon` in 26.3), turned into `CellQuad`s.
 *
 * A model is a tree of parts. Each part has a pivot (`offset`, in pixels), a rotation applied
 * about it (radians, z·y·x like `ModelPart.translateAndRotate`) and boxes. A box is given by its
 * minimum corner and size in pixels plus a texture offset on a sheet of a known size, laid out in
 * the usual entity "box UV" net:
 *
 *            u  u+dz   u+dz+dx  u+dz+2dx
 *        v        ┌──────┬──────┐
 *                 │ down │  up  │
 *     v+dz ┌──────┼──────┼──────┼──────┐
 *          │ west │north │ east │south │
 *  v+dz+dy └──────┴──────┴──────┴──────┘
 *
 * (face names are the model's own directions, before any part or block transform). `inflate`
 * grows the box without moving its texture; `mirror` swaps its x extent and flips the net, as the
 * game does. A whole model is placed in the block with a `Pose`, in block units (1 = one block),
 * built the way the game's renderers build a PoseStack: each call applies after the ones before
 * it, in the model's frame.
 *
 * Shade: block entities are lit by the entity shader's two directional lights (`Lighting`
 * `DIFFUSE_LIGHT_0/1` for the level: ambient 0.4 plus 0.6 per light), not by the block model's
 * per-face cardinal shade, so each quad's shade comes from its final normal (`entityShade`).
 */

import type { RgbaImage } from '../atlas/index.ts';
import { decodeTexture } from '../atlas/index.ts';
import { CUTOUT, SOLID, TRANSLUCENT, type Layer } from '../mesh/bake.ts';
import type { CellQuad, StatePart } from '../mesh/sources.ts';
import type { AssetSource, Direction } from '../types.ts';

type Vec3 = readonly [number, number, number];

export interface EntityBox {
  /** Texture offset (u, v) of the box's net on the sheet, in texels. */
  readonly uv: readonly [number, number];
  /** Minimum corner, in pixels in the part's frame. */
  readonly from: Vec3;
  /** Size in pixels; 0 on an axis makes a flat box (its zero-area faces are skipped). */
  readonly size: Vec3;
  /** Grows the box by this much on each side (per axis or uniform) without changing its UVs. */
  readonly inflate?: number | Vec3;
  readonly mirror?: boolean;
  /** Faces to draw, in the model's directions; all six when absent. */
  readonly faces?: readonly Direction[];
}

export interface EntityPart {
  /** Pivot, in pixels in the parent's frame. */
  readonly offset?: Vec3;
  /** Radians about x, y, z, applied about the pivot as z·y·x (x first). */
  readonly rotation?: Vec3;
  /** Scale applied after the rotation (`PartPose.scaled`; note `scaled` also scales the offset). */
  readonly scale?: Vec3;
  readonly boxes?: readonly EntityBox[];
  readonly children?: readonly EntityPart[];
}

export interface EntityModel {
  /** Texture sheet size in texels (`LayerDefinition.create(mesh, w, h)`); UVs are divided by it. */
  readonly sheet: readonly [width: number, height: number];
  readonly parts: readonly EntityPart[];
}

// ---------------------------------------------------------------------------
// Pose: an affine transform built like a PoseStack
// ---------------------------------------------------------------------------

/**
 * A 3×4 affine transform, row-major (`m[row * 4 + col]`, column 3 = translation). Immutable:
 * every method returns a new pose with the operation applied *after* the existing ones in the
 * model's frame (post-multiplied), as `PoseStack.translate`/`mulPose`/`scale` do.
 */
export class Pose {
  static readonly IDENTITY = new Pose([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);

  readonly m: readonly number[];

  private constructor(m: readonly number[]) {
    this.m = m;
  }

  translate(x: number, y: number, z: number): Pose {
    const m = this.m;
    const out = m.slice();
    for (let r = 0; r < 3; r++) out[r * 4 + 3] = m[r * 4]! * x + m[r * 4 + 1]! * y + m[r * 4 + 2]! * z + m[r * 4 + 3]!;
    return new Pose(out);
  }

  /** Counter-clockwise about +x, seen from +x (right-handed, as JOML). */
  rotateX(radians: number): Pose {
    const c = cos(radians);
    const s = sin(radians);
    return this.linear([1, 0, 0, 0, c, -s, 0, s, c]);
  }

  rotateY(radians: number): Pose {
    const c = cos(radians);
    const s = sin(radians);
    return this.linear([c, 0, s, 0, 1, 0, -s, 0, c]);
  }

  rotateZ(radians: number): Pose {
    const c = cos(radians);
    const s = sin(radians);
    return this.linear([c, -s, 0, s, c, 0, 0, 0, 1]);
  }

  scale(x: number, y: number, z: number): Pose {
    return this.linear([x, 0, 0, 0, y, 0, 0, 0, z]);
  }

  /** Rotates about the point (x, y, z): `Transformation.rotationAround`. */
  rotateYAround(radians: number, x: number, y: number, z: number): Pose {
    return this.translate(x, y, z).rotateY(radians).translate(-x, -y, -z);
  }

  /** Post-multiplies a 3×3 linear map (row-major). */
  linear(l: readonly number[]): Pose {
    const m = this.m;
    const out = new Array<number>(12);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) out[r * 4 + c] = m[r * 4]! * l[c]! + m[r * 4 + 1]! * l[3 + c]! + m[r * 4 + 2]! * l[6 + c]!;
      out[r * 4 + 3] = m[r * 4 + 3]!;
    }
    return new Pose(out);
  }

  apply(x: number, y: number, z: number): [number, number, number] {
    const m = this.m;
    return [
      m[0]! * x + m[1]! * y + m[2]! * z + m[3]!,
      m[4]! * x + m[5]! * y + m[6]! * z + m[7]!,
      m[8]! * x + m[9]! * y + m[10]! * z + m[11]!,
    ];
  }

  /** A direction through the linear part's inverse transpose, normalised (how normals transform). */
  normal(x: number, y: number, z: number): [number, number, number] {
    const m = this.m;
    // Cofactor matrix = det · inverse transpose; the sign of det fixes the orientation.
    const a = m[0]!, b = m[1]!, c = m[2]!, d = m[4]!, e = m[5]!, f = m[6]!, g = m[8]!, h = m[9]!, i = m[10]!;
    const c00 = e * i - f * h, c01 = f * g - d * i, c02 = d * h - e * g;
    const c10 = c * h - b * i, c11 = a * i - c * g, c12 = b * g - a * h;
    const c20 = b * f - c * e, c21 = c * d - a * f, c22 = a * e - b * d;
    const det = a * c00 + b * c01 + c * c02;
    const s = det < 0 ? -1 : 1;
    const nx = s * (c00 * x + c01 * y + c02 * z);
    const ny = s * (c10 * x + c11 * y + c12 * z);
    const nz = s * (c20 * x + c21 * y + c22 * z);
    const length = Math.hypot(nx, ny, nz) || 1;
    return [nx / length, ny / length, nz / length];
  }
}

/** cos/sin that are exact at quarter turns, so axis-aligned boxes stay axis-aligned. */
function cos(radians: number): number {
  const q = radians / (Math.PI / 2);
  if (Math.abs(q - Math.round(q)) < 1e-6) return [1, 0, -1, 0][((Math.round(q) % 4) + 4) % 4]!;
  return Math.cos(radians);
}

function sin(radians: number): number {
  const q = radians / (Math.PI / 2);
  if (Math.abs(q - Math.round(q)) < 1e-6) return [0, 1, 0, -1][((Math.round(q) % 4) + 4) % 4]!;
  return Math.sin(radians);
}

// ---------------------------------------------------------------------------
// Shade
// ---------------------------------------------------------------------------

const L0 = unit(0.2, 1, -0.7);
const L1 = unit(-0.2, 1, 0.7);

function unit(x: number, y: number, z: number): Vec3 {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

/**
 * The entity shader's brightness for a unit normal in the level (`minecraft_mix_light` with
 * `Lighting.DIFFUSE_LIGHT_0/1`), as a 0–255 shade byte: up 255, down 102, north/south 189,
 * west/east 127.
 */
export function entityShade(nx: number, ny: number, nz: number): number {
  const a = Math.max(0, L0[0] * nx + L0[1] * ny + L0[2] * nz);
  const b = Math.max(0, L1[0] * nx + L1[1] * ny + L1[2] * nz);
  return Math.round(Math.min(1, 0.4 + 0.6 * (a + b)) * 255);
}

// ---------------------------------------------------------------------------
// Render types and layers
// ---------------------------------------------------------------------------

/**
 * The entity render type a renderer draws with, which decides culling and alpha:
 * - `solid` (`entitySolid`): one-sided, alpha ignored → always the solid layer.
 * - `cutout-cull` (`entityCutoutCull`): one-sided, alpha-tested.
 * - `cutout` (`entityCutout`): both sides, alpha-tested.
 * - `translucent` (`entityTranslucent`): both sides, blended.
 * For the alpha-tested types each face's layer comes from the texture's pixels under it: solid
 * when all are opaque, else cutout (the game tests alpha, it doesn't blend).
 */
export type RenderType = 'solid' | 'cutout-cull' | 'cutout' | 'translucent';

export interface BakeOptions {
  readonly texture: string;
  readonly renderType: RenderType;
  /** The texture's pixels, for per-face layers of alpha-tested types. Absent: cutout throughout. */
  readonly pixels?: RgbaImage | undefined;
  /** 0xRRGGBB to multiply by, or -1 (default) for none. */
  readonly color?: number;
  /** 0–15, default 0. */
  readonly emission?: number;
}

// ---------------------------------------------------------------------------
// Baking
// ---------------------------------------------------------------------------

/** Unit normals of the game's directions, in `Direction` order (down, up, north, south, west, east). */
const NORMALS: readonly Vec3[] = [
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1],
  [-1, 0, 0],
  [1, 0, 0],
];
const DIRECTIONS: readonly Direction[] = ['down', 'up', 'north', 'south', 'west', 'east'];

/**
 * Corners of each face as indices into the box's 8 corners (bit 0: max x, bit 1: max y, bit 2:
 * max z), in `ModelPart.Cube`'s order, and which UV corner each takes: the polygon maps its
 * vertices to (u2, v1), (u1, v1), (u1, v2), (u2, v2).
 */
const FACE_CORNERS: readonly (readonly number[])[] = [
  [5, 4, 0, 1], // down
  [3, 2, 6, 7], // up
  [1, 0, 2, 3], // north
  [4, 5, 7, 6], // south
  [0, 4, 6, 2], // west
  [5, 1, 3, 7], // east
];

/** Each face's UV rectangle (u1, v1, u2, v2) in the box net, from texture offset and size. */
export function boxFaceUvs(u: number, v: number, dx: number, dy: number, dz: number): readonly (readonly [number, number, number, number])[] {
  const u0 = u;
  const u1 = u + dz;
  const u2 = u + dz + dx;
  const u3 = u + dz + dx + dx;
  const u4 = u + dz + dx + dz;
  const u5 = u + dz + dx + dz + dx;
  const v0 = v;
  const v1 = v + dz;
  const v2 = v + dz + dy;
  return [
    [u1, v0, u2, v1], // down
    [u2, v1, u3, v0], // up (v runs upwards)
    [u1, v1, u2, v2], // north
    [u4, v1, u5, v2], // south
    [u0, v1, u1, v2], // west
    [u2, v1, u4, v2], // east
  ];
}

/** Bakes a model placed by `pose` (block units) into quads relative to the cell's minimum corner. */
export function bakeEntityModel(model: EntityModel, pose: Pose, options: BakeOptions): CellQuad[] {
  const out: CellQuad[] = [];
  const base = pose.scale(1 / 16, 1 / 16, 1 / 16);
  for (const part of model.parts) bakePart(part, base, model.sheet, options, out);
  return out;
}

function bakePart(part: EntityPart, parent: Pose, sheet: EntityModel['sheet'], options: BakeOptions, out: CellQuad[]): void {
  let pose = parent;
  if (part.offset !== undefined) pose = pose.translate(part.offset[0], part.offset[1], part.offset[2]);
  if (part.rotation !== undefined) {
    const [x, y, z] = part.rotation;
    if (z !== 0) pose = pose.rotateZ(z);
    if (y !== 0) pose = pose.rotateY(y);
    if (x !== 0) pose = pose.rotateX(x);
  }
  if (part.scale !== undefined) pose = pose.scale(part.scale[0], part.scale[1], part.scale[2]);
  for (const box of part.boxes ?? []) bakeBox(box, pose, sheet, options, out);
  for (const child of part.children ?? []) bakePart(child, pose, sheet, options, out);
}

function bakeBox(box: EntityBox, pose: Pose, sheet: EntityModel['sheet'], options: BakeOptions, out: CellQuad[]): void {
  const [dx, dy, dz] = box.size;
  const grow = typeof box.inflate === 'number' ? [box.inflate, box.inflate, box.inflate] : (box.inflate ?? [0, 0, 0]);
  let x0 = box.from[0] - grow[0]!;
  let x1 = box.from[0] + dx + grow[0]!;
  const y0 = box.from[1] - grow[1]!;
  const y1 = box.from[1] + dy + grow[1]!;
  const z0 = box.from[2] - grow[2]!;
  const z1 = box.from[2] + dz + grow[2]!;
  const mirror = box.mirror === true;
  if (mirror) [x0, x1] = [x1, x0];

  const corners: [number, number, number][] = [];
  for (let k = 0; k < 8; k++) corners.push(pose.apply(k & 1 ? x1 : x0, k & 2 ? y1 : y0, k & 4 ? z1 : z0));

  const uvs = boxFaceUvs(box.uv[0], box.uv[1], dx, dy, dz);
  const [w, h] = sheet;
  const twoSided = options.renderType === 'cutout' || options.renderType === 'translucent';
  const color = options.color ?? -1;
  const emission = options.emission ?? 0;

  for (let d = 0; d < 6; d++) {
    const direction = DIRECTIONS[d]!;
    if (box.faces !== undefined && !box.faces.includes(direction)) continue;
    // A flat box has no faces across its zero-size axis' sides.
    const flatAcross = d < 2 ? dx === 0 || dz === 0 : d < 4 ? dx === 0 || dy === 0 : dy === 0 || dz === 0;
    if (flatAcross) continue;

    const [u1, v1, u2, v2] = uvs[d]!;
    const ids = FACE_CORNERS[d]!;
    // Polygon UV corners: (u2, v1), (u1, v1), (u1, v2), (u2, v2).
    let order = [0, 1, 2, 3];
    const faceUv = [u2 / w, v1 / h, u1 / w, v1 / h, u1 / w, v2 / h, u2 / w, v2 / h];
    // Mirrored polygons reverse their vertex order (UVs travel with the vertices) and face the other way in x.
    if (mirror) order = [3, 2, 1, 0];
    const n = NORMALS[d]!;
    const [nx, ny, nz] = pose.normal(mirror ? -n[0] : n[0], n[1], n[2]);

    const positions = new Float32Array(12);
    const faceUvs = new Float32Array(8);
    order.forEach((src, i) => {
      const p = corners[ids[src]!]!;
      positions[i * 3] = p[0];
      positions[i * 3 + 1] = p[1];
      positions[i * 3 + 2] = p[2];
      faceUvs[i * 2] = faceUv[src * 2]!;
      faceUvs[i * 2 + 1] = faceUv[src * 2 + 1]!;
    });
    // Our quads are counter-clockwise seen from the front; make the winding agree with the normal.
    if (windingDot(positions, nx, ny, nz) < 0) reverseQuad(positions, faceUvs);

    const layer = faceLayer(options, Math.min(u1, u2) / w, Math.min(v1, v2) / h, Math.max(u1, u2) / w, Math.max(v1, v2) / h);
    const shade = entityShade(nx, ny, nz);
    out.push({ positions, uvs: faceUvs, texture: options.texture, layer, shade, color, emission });
    if (twoSided) {
      const backPositions = positions.slice();
      const backUvs = faceUvs.slice();
      reverseQuad(backPositions, backUvs);
      // The back of a face keeps its normal in the game's shader, so it keeps its shade.
      out.push({ positions: backPositions, uvs: backUvs, texture: options.texture, layer, shade, color, emission });
    }
  }
}

function windingDot(p: Float32Array, nx: number, ny: number, nz: number): number {
  // Newell's normal of the quad (robust for any of its corners being shared).
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    x += (p[i * 3 + 1]! - p[j * 3 + 1]!) * (p[i * 3 + 2]! + p[j * 3 + 2]!);
    y += (p[i * 3 + 2]! - p[j * 3 + 2]!) * (p[i * 3]! + p[j * 3]!);
    z += (p[i * 3]! - p[j * 3]!) * (p[i * 3 + 1]! + p[j * 3 + 1]!);
  }
  return x * nx + y * ny + z * nz;
}

/** Reverses the corner order 0123 → 0321, keeping corner 0. */
function reverseQuad(positions: Float32Array, uvs: Float32Array): void {
  for (let k = 0; k < 3; k++) {
    const t = positions[3 + k]!;
    positions[3 + k] = positions[9 + k]!;
    positions[9 + k] = t;
  }
  for (let k = 0; k < 2; k++) {
    const t = uvs[2 + k]!;
    uvs[2 + k] = uvs[6 + k]!;
    uvs[6 + k] = t;
  }
}

function faceLayer(options: BakeOptions, uMin: number, vMin: number, uMax: number, vMax: number): Layer {
  switch (options.renderType) {
    case 'solid':
      return SOLID;
    case 'translucent':
      return TRANSLUCENT;
    default:
      return options.pixels === undefined ? CUTOUT : areaLayer(options.pixels, uMin, vMin, uMax, vMax);
  }
}

/** Solid when every pixel under the area (0–1 sprite units, floor/ceil to texels) is opaque, else cutout. */
export function areaLayer(image: RgbaImage, uMin: number, vMin: number, uMax: number, vMax: number): Layer {
  const { width, height, pixels } = image;
  const x0 = Math.max(0, Math.floor(uMin * width + 1e-6));
  const y0 = Math.max(0, Math.floor(vMin * height + 1e-6));
  const x1 = Math.min(width, Math.ceil(uMax * width - 1e-6));
  const y1 = Math.min(height, Math.ceil(vMax * height - 1e-6));
  for (let y = y0; y < y1; y++) {
    for (let x = x0, i = (y * width + x0) * 4 + 3; x < x1; x++, i += 4) if (pixels[i] !== 255) return CUTOUT;
  }
  return SOLID;
}

// ---------------------------------------------------------------------------
// Parts and placement helpers
// ---------------------------------------------------------------------------

/** A `cell` part that draws the same quads in every cell of its state (baked once per state). */
export function fixedCellPart(quads: readonly CellQuad[]): Extract<StatePart, { kind: 'cell' }> {
  const textures = [...new Set(quads.map((q) => q.texture))];
  return {
    kind: 'cell',
    textures,
    emit(_cell, out) {
      for (let i = 0; i < quads.length; i++) out.quad(quads[i]!);
    },
  };
}

/** `Direction.toYRot` for horizontal directions, in degrees (south 0, west 90, north 180, east 270); undefined otherwise. */
export function horizontalYRot(direction: string | undefined): number | undefined {
  switch (direction) {
    case 'south':
      return 0;
    case 'west':
      return 90;
    case 'north':
      return 180;
    case 'east':
      return 270;
    default:
      return undefined;
  }
}

export const DEGREES = Math.PI / 180;

// ---------------------------------------------------------------------------
// Texture pixels
// ---------------------------------------------------------------------------

/** Decodes textures from the asset stack once each, for layer detection. Missing textures: undefined. */
export class TexturePixels {
  private readonly cache = new Map<string, RgbaImage | undefined>();
  private readonly assets: AssetSource;

  constructor(assets: AssetSource) {
    this.assets = assets;
  }

  get(id: string): RgbaImage | undefined {
    if (this.cache.has(id)) return this.cache.get(id);
    let image: RgbaImage | undefined;
    try {
      image = decodeTexture(this.assets, id);
    } catch {
      image = undefined;
    }
    this.cache.set(id, image);
    return image;
  }
}
