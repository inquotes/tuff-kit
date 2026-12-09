/**
 * How a block looks, reduced to an average colour, its value, its busyness and its coverage.
 *
 * The method. The block's model (its default state, see `build.ts`) is drawn in five orthographic
 * views, from above and from each side (the bottom is left out: in a build you seldom see it). Each
 * view is a 16×16 grid over the block's square, one cell per texel of a 16 px texture. For every
 * cell the nearest model face facing the viewer that covers it is found (element rotations are
 * ignored), and the texel under the cell's centre is read through the face's UV and rotation, with
 * the face's biome tint (plains) multiplied in. A fully transparent texel lets the next face behind
 * show through (so a grass block's side overlay sits over its dirt); any other texel is taken with
 * its alpha as weight. Animated textures use their first frame.
 *
 * - colour: the alpha-weighted mean of all cells of all views, in sRGB (what the game's own
 *   mipmaps do when a block is seen from afar);
 * - value, hue and chroma: CIELAB L*, h(ab) and C*(ab) of that colour (D65);
 * - busy: the mean CIE76 ΔE between each covered cell and its right and lower covered neighbours in
 *   the same view, divided by `BUSY_SCALE` and capped at 1;
 * - coverage: the alpha-weighted share of all cells that are covered.
 *
 * Pillars (logs, wood, basalt…) are drawn upright and seen from the four sides only, so a log's
 * colour is its bark, not its end grain: in walls and posts the bark is what shows.
 */

import type { Direction, ModelElement, ModelFace, ModelPlacement, Vec3 } from '../types.ts';
import type { RgbaImage } from '../atlas/png.ts';
import type { Look } from './types.ts';

/** ΔE that counts as fully busy. In 26.3: concrete 0.01, smooth stone 0.15, cobblestone 0.45, bookshelf 0.9. */
export const BUSY_SCALE = 25;

export const TOP_AND_SIDES: readonly Direction[] = ['up', 'north', 'south', 'west', 'east'];
export const SIDES: readonly Direction[] = ['north', 'south', 'west', 'east'];

export interface Appearance extends Look {
  readonly busy: number;
  readonly coverage: number;
  /** The texture with the largest share of the colour, or null when nothing was covered. */
  readonly texture: string | null;
}

/** Reads a texture by ID (`minecraft:block/stone`); undefined when it doesn't exist. */
export type TextureLookup = (id: string) => RgbaImage | undefined;

/** The colour to multiply a tinted face by (0xRRGGBB), or -1 for none. */
export type TintLookup = (tintIndex: number) => number;

interface Axes {
  /** Grid axes (indices into x, y, z) and the depth axis. */
  readonly a: 0 | 1 | 2;
  readonly b: 0 | 1 | 2;
  readonly d: 0 | 1 | 2;
  /** +1 when larger coordinates along `d` are nearer the viewer. */
  readonly near: 1 | -1;
}

const VIEW_AXES: Readonly<Record<Direction, Axes>> = {
  up: { a: 0, b: 2, d: 1, near: 1 },
  down: { a: 0, b: 2, d: 1, near: -1 },
  north: { a: 0, b: 1, d: 2, near: -1 },
  south: { a: 0, b: 1, d: 2, near: 1 },
  west: { a: 2, b: 1, d: 0, near: -1 },
  east: { a: 2, b: 1, d: 0, near: 1 },
};

interface PlacedFace {
  readonly face: ModelFace;
  readonly dir: Direction;
  readonly from: readonly [number, number, number];
  readonly to: readonly [number, number, number];
  readonly depth: number;
  readonly order: number;
}

/** Sums that several views (or several textures) add into. */
class Totals {
  r = 0;
  g = 0;
  b = 0;
  alpha = 0;
  cells = 0;
  deltaE = 0;
  pairs = 0;
  readonly byTexture = new Map<string, number>();

  add(texture: string, r: number, g: number, b: number, alpha: number): void {
    this.r += r * alpha;
    this.g += g * alpha;
    this.b += b * alpha;
    this.alpha += alpha;
    this.byTexture.set(texture, (this.byTexture.get(texture) ?? 0) + alpha);
  }

  result(): Appearance {
    if (this.alpha <= 0) return { ...lookOf(0, 0, 0), busy: 0, coverage: 0, texture: null };
    let texture: string | null = null;
    let best = -1;
    for (const [id, weight] of this.byTexture) {
      if (weight > best) {
        best = weight;
        texture = id;
      }
    }
    const raw = this.pairs === 0 ? 0 : this.deltaE / this.pairs;
    return {
      ...lookOf(this.r / this.alpha, this.g / this.alpha, this.b / this.alpha),
      busy: round(Math.min(1, raw / BUSY_SCALE), 2),
      coverage: round(this.alpha / this.cells, 2),
      texture,
    };
  }
}

const GRID = 16;

/** Where each face direction goes under a blockstate rotation of 90° about x, and about y. */
const TURN_X: Readonly<Record<Direction, Direction>> = { up: 'north', north: 'down', down: 'south', south: 'up', east: 'east', west: 'west' };
const TURN_Y: Readonly<Record<Direction, Direction>> = { north: 'east', east: 'south', south: 'west', west: 'north', up: 'up', down: 'down' };

/**
 * Model elements as a blockstate placement turns them (x first, then y, in 90° steps about the
 * block's centre). Face UVs are kept as they are (uvlock is ignored), which is enough for colour.
 */
export function placeElements(elements: readonly ModelElement[], placement: Pick<ModelPlacement, 'x' | 'y'>): ModelElement[] {
  const turnsX = (((placement.x / 90) % 4) + 4) % 4;
  const turnsY = (((placement.y / 90) % 4) + 4) % 4;
  if (turnsX === 0 && turnsY === 0) return [...elements];
  const turnPoint = (p: Vec3): Vec3 => {
    let [x, y, z] = p;
    for (let i = 0; i < turnsX; i++) [y, z] = [z, 16 - y];
    for (let i = 0; i < turnsY; i++) [x, z] = [16 - z, x];
    return [x, y, z];
  };
  const turnDir = (d: Direction): Direction => {
    let out = d;
    for (let i = 0; i < turnsX; i++) out = TURN_X[out];
    for (let i = 0; i < turnsY; i++) out = TURN_Y[out];
    return out;
  };
  return elements.map((element) => {
    const a = turnPoint(element.from);
    const b = turnPoint(element.to);
    const faces: Partial<Record<Direction, ModelFace>> = {};
    for (const [dir, face] of Object.entries(element.faces) as [Direction, ModelFace][]) faces[turnDir(dir)] = face;
    return {
      ...element,
      from: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
      to: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
      faces,
    };
  });
}

/**
 * Draws model elements in the given views and measures them; see the module comment.
 * `tint` is asked for each tinted face's `tintIndex`.
 */
export function drawnAppearance(
  elements: readonly ModelElement[],
  views: readonly Direction[],
  texture: TextureLookup,
  tint: TintLookup,
): Appearance {
  const totals = new Totals();
  const colour = new Float64Array(GRID * GRID * 3);
  const weight = new Float64Array(GRID * GRID);
  for (const view of views) {
    const axes = VIEW_AXES[view];
    const faces = facesFacing(elements, view, axes);
    colour.fill(0);
    weight.fill(0);
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const pa = i + 0.5;
        const pb = j + 0.5;
        for (const placed of faces) {
          if (pa < placed.from[axes.a] || pa > placed.to[axes.a] || pb < placed.from[axes.b] || pb > placed.to[axes.b]) continue;
          const image = texture(placed.face.texture);
          if (image === undefined) continue;
          const [s, t] = faceCoords(placed, axes, pa, pb);
          const texel = readTexel(image, placed.face, s, t);
          if (texel[3] === 0) continue;
          const multiplier = placed.face.tintIndex >= 0 ? tint(placed.face.tintIndex) : -1;
          let r = texel[0];
          let g = texel[1];
          let b = texel[2];
          if (multiplier >= 0) {
            r = (r * ((multiplier >> 16) & 255)) / 255;
            g = (g * ((multiplier >> 8) & 255)) / 255;
            b = (b * (multiplier & 255)) / 255;
          }
          const alpha = texel[3] / 255;
          totals.add(placed.face.texture, r, g, b, alpha);
          const cell = j * GRID + i;
          colour[cell * 3] = r;
          colour[cell * 3 + 1] = g;
          colour[cell * 3 + 2] = b;
          weight[cell] = alpha;
          break;
        }
      }
    }
    totals.cells += GRID * GRID;
    addNeighbourContrast(totals, colour, weight, GRID, GRID);
  }
  return totals.result();
}

/** Part of a texture as fractions of its (first frame's) size: [left, top, right, bottom]. */
export type TextureRegion = readonly [number, number, number, number];

const WHOLE: TextureRegion = [0, 0, 1, 1];

/**
 * Measures a texture (or `region` of it) as if it were one flat face (for blocks with no model geometry:
 * block entities and fluids). `tint` is a 0xRRGGBB multiplier or -1.
 */
export function textureAppearance(id: string, image: RgbaImage, tint = -1, region: TextureRegion = WHOLE): Appearance {
  const totals = new Totals();
  const frame = frameSize(image);
  const x0 = Math.floor(region[0] * frame.width);
  const y0 = Math.floor(region[1] * frame.height);
  const width = Math.max(1, Math.floor(region[2] * frame.width) - x0);
  const height = Math.max(1, Math.floor(region[3] * frame.height) - y0);
  const colour = new Float64Array(width * height * 3);
  const weight = new Float64Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = ((y0 + y) * image.width + x0 + x) * 4;
      const alpha = image.pixels[p + 3]! / 255;
      if (alpha === 0) continue;
      let r = image.pixels[p]!;
      let g = image.pixels[p + 1]!;
      let b = image.pixels[p + 2]!;
      if (tint >= 0) {
        r = (r * ((tint >> 16) & 255)) / 255;
        g = (g * ((tint >> 8) & 255)) / 255;
        b = (b * (tint & 255)) / 255;
      }
      totals.add(id, r, g, b, alpha);
      const cell = y * width + x;
      colour[cell * 3] = r;
      colour[cell * 3 + 1] = g;
      colour[cell * 3 + 2] = b;
      weight[cell] = alpha;
    }
  }
  totals.cells += width * height;
  addNeighbourContrast(totals, colour, weight, width, height);
  return totals.result();
}

/** The look of an sRGB colour given as 0–255 channels (fractions allowed). */
export function lookOf(r: number, g: number, b: number): {
  color: string;
  value: number;
  hue: number;
  chroma: number;
} {
  const R = Math.round(clamp(r, 0, 255));
  const G = Math.round(clamp(g, 0, 255));
  const B = Math.round(clamp(b, 0, 255));
  const [L, A, Bb] = srgbToLab(R, G, B);
  const chroma = Math.hypot(A, Bb);
  let hue = (Math.atan2(Bb, A) * 180) / Math.PI;
  if (hue < 0) hue += 360;
  return {
    color: `#${[R, G, B].map((c) => c.toString(16).padStart(2, '0')).join('')}`,
    value: round(L, 1),
    hue: chroma < 0.05 ? 0 : round(hue, 1),
    chroma: round(chroma, 1),
  };
}

const LINEAR = Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

function linear(c: number): number {
  const i = Math.floor(c);
  if (i >= 255) return LINEAR[255]!;
  const lo = LINEAR[i]!;
  return lo + (LINEAR[i + 1]! - lo) * (c - i);
}

/** sRGB (0–255) to CIELAB, D65 white. */
export function srgbToLab(r: number, g: number, b: number): [L: number, a: number, b: number] {
  const lr = linear(r);
  const lg = linear(g);
  const lb = linear(b);
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function addNeighbourContrast(totals: Totals, colour: Float64Array, weight: Float64Array, width: number, height: number): void {
  const lab = new Float64Array(width * height * 3);
  for (let cell = 0; cell < width * height; cell++) {
    if (weight[cell]! === 0) continue;
    const [L, a, b] = srgbToLab(colour[cell * 3]!, colour[cell * 3 + 1]!, colour[cell * 3 + 2]!);
    lab[cell * 3] = L;
    lab[cell * 3 + 1] = a;
    lab[cell * 3 + 2] = b;
  }
  const pair = (p: number, q: number) => {
    if (weight[p]! === 0 || weight[q]! === 0) return;
    totals.deltaE += Math.hypot(lab[p * 3]! - lab[q * 3]!, lab[p * 3 + 1]! - lab[q * 3 + 1]!, lab[p * 3 + 2]! - lab[q * 3 + 2]!);
    totals.pairs++;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = y * width + x;
      if (x + 1 < width) pair(cell, cell + 1);
      if (y + 1 < height) pair(cell, cell + width);
    }
  }
}

/** Faces pointing at the viewer of `view`, nearest first; on equal depth the later element first (overlays). */
function facesFacing(elements: readonly ModelElement[], view: Direction, axes: Axes): PlacedFace[] {
  const placed: PlacedFace[] = [];
  elements.forEach((element, order) => {
    const face = element.faces[view];
    if (face === undefined) return;
    const from = [0, 1, 2].map((k) => Math.min(element.from[k]!, element.to[k]!)) as [number, number, number];
    const to = [0, 1, 2].map((k) => Math.max(element.from[k]!, element.to[k]!)) as [number, number, number];
    const plane = axes.near > 0 ? to[axes.d] : from[axes.d];
    placed.push({ face, dir: view, from, to, depth: plane * axes.near, order });
  });
  return placed.sort((p, q) => q.depth - p.depth || q.order - p.order);
}

/**
 * Where a grid point falls on a face, as (s, t) in 0–1 across the face in the direction the
 * game lays the texture's u and v (before the face's own rotation).
 */
function faceCoords(placed: PlacedFace, axes: Axes, pa: number, pb: number): [number, number] {
  const span = (k: 0 | 1 | 2) => Math.max(1e-6, placed.to[k] - placed.from[k]);
  const along = (k: 0 | 1 | 2, p: number) => (p - placed.from[k]) / span(k);
  const sa = along(axes.a, pa);
  const sb = along(axes.b, pb);
  switch (placed.dir) {
    case 'up':
      return [sa, sb];
    case 'down':
      return [sa, 1 - sb];
    case 'north':
    case 'east':
      return [1 - sa, 1 - sb];
    default: // south, west
      return [sa, 1 - sb];
  }
}

function readTexel(image: RgbaImage, face: ModelFace, s0: number, t0: number): [r: number, g: number, b: number, a: number] {
  let s = s0;
  let t = t0;
  switch (face.rotation) {
    case 90:
      [s, t] = [t0, 1 - s0];
      break;
    case 180:
      [s, t] = [1 - s0, 1 - t0];
      break;
    case 270:
      [s, t] = [1 - t0, s0];
      break;
  }
  const [u1, v1, u2, v2] = face.uv;
  const u = u1 + (u2 - u1) * s;
  const v = v1 + (v2 - v1) * t;
  const { width, height } = frameSize(image);
  const x = clamp(Math.floor((u / 16) * width), 0, width - 1);
  const y = clamp(Math.floor((v / 16) * height), 0, height - 1);
  const p = (y * image.width + x) * 4;
  return [image.pixels[p]!, image.pixels[p + 1]!, image.pixels[p + 2]!, image.pixels[p + 3]!];
}

/** The first animation frame: a texture taller than wide is a strip of square frames. */
function frameSize(image: RgbaImage): { width: number; height: number } {
  if (image.height > image.width && image.height % image.width === 0) return { width: image.width, height: image.width };
  return { width: image.width, height: image.height };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}
