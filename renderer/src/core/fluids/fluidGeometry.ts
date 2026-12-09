/**
 * One fluid cell's quads, as 26.3's `FluidRenderer.tesselate` builds them (rules read from the
 * game's code; see `docs` in the report for what is approximated):
 *
 * - Heights: a cell's own height is 1 under the same fluid, else amount / 9. Each top corner
 *   averages the four cells sharing it (`calculateAverageHeight`): any side neighbour at full
 *   height (fluid above it) makes the corner 1; the diagonal is only read when a side neighbour
 *   holds fluid; heights ≥ 0.8 weigh 10, others 1; a solid block without the fluid is left out
 *   (−1), anything else without it counts as 0.
 * - Top: drawn unless the same fluid is above, and hidden only when every corner is full and the
 *   block above covers its bottom. Its corners drop by 0.001. Still texture when the flow is zero
 *   horizontally, else the flowing texture over the middle half, turned to the flow direction.
 *   Drawn from both sides when any of the nine cells above is neither the fluid nor a solid
 *   full cube (`shouldRenderBackwardUpFace`).
 * - Bottom: unless the same fluid is below, the cell's own block covers its bottom, or the block
 *   below covers its top. Still texture, at 0.001 when drawn (the sides then start there too).
 * - Sides: unless the same fluid is next to it or the cell's own block covers that side; hidden
 *   when the neighbour's touching side covers the face up to its taller corner. Flowing texture
 *   (left half, from the corner height down to the middle), or `water_overlay` against
 *   half-transparent blocks and leaves. Inset 0.001; drawn from both sides unless overlay.
 * - Colour: tint × `CardinalLighting` (up 1, down 0.5, z sides up × north = 0.8, x sides
 *   up × west = 0.6), as `ARGB.scaleRGB`.
 */

import type { Layer } from '../mesh/bake.ts';
import type { CellQuad, QuadSink } from '../mesh/sources.ts';
import { isFalling, kindOf, ownHeight, type FluidCode, type FluidKind } from './fluidState.ts';
import { BLOCKS_FLOW, ICE, OVERLAY, SOLID } from './blockFacts.ts';

/** Direction indices, the game's order. */
const DOWN = 0;
const UP = 1;
const NORTH = 2;
const SOUTH = 3;
const WEST = 4;
const EAST = 5;

const F = Math.fround;
const INSET = F(0.001);
/** The height of a full source without fluid above (`8 / 9` in float). */
export const SOURCE_HEIGHT = F(8 / 9);

/** What the geometry reads around the cell, by offset from it. */
export interface FluidNeighbourhood {
  /** The fluid at the offset (0: none). */
  fluid(dx: number, dy: number, dz: number): FluidCode;
  /** `blockFacts` flags of the block at the offset. */
  facts(dx: number, dy: number, dz: number): number;
  /** Whether the block at the offset is a full opaque cube (`isSolidRender`). */
  solidRender(dx: number, dy: number, dz: number): boolean;
  /**
   * Whether the block at the offset hides faces behind its `side` from the bottom of the side up
   * to `rows` sixteenths (16: the whole side; top and bottom sides are always whole). False when
   * the side hides nothing at all.
   */
  covers(dx: number, dy: number, dz: number, side: number, rows: number): boolean;
}

/** Textures and colour of one fluid (`FluidModel`). */
export interface FluidLook {
  readonly still: string;
  readonly flowing: string;
  /** Drawn on sides against glass and leaves; water only. */
  readonly overlay: string | undefined;
  readonly layer: Layer;
  /** 0xRRGGBB, or -1 for none. */
  readonly tint: number;
  readonly emission: number;
}

/** `getHeight(level, fluid, pos)` for the cell at (dx, 0, dz). */
export function heightAt(n: FluidNeighbourhood, kind: FluidKind, dx: number, dz: number): number {
  const code = n.fluid(dx, 0, dz);
  if (kindOf(code) === kind) return kindOf(n.fluid(dx, 1, dz)) === kind ? 1 : ownHeight(code);
  return (n.facts(dx, 0, dz) & SOLID) !== 0 ? -1 : 0;
}

/** `calculateAverageHeight` for the corner between the cell, a z neighbour, an x neighbour and the diagonal at (dx, dz). */
export function cornerHeight(n: FluidNeighbourhood, kind: FluidKind, self: number, zSide: number, xSide: number, dx: number, dz: number): number {
  if (xSide >= 1 || zSide >= 1) return 1;
  const acc = [0, 0];
  if (xSide > 0 || zSide > 0) {
    const diagonal = heightAt(n, kind, dx, dz);
    if (diagonal >= 1) return 1;
    addWeighted(acc, diagonal);
  }
  addWeighted(acc, self);
  addWeighted(acc, xSide);
  addWeighted(acc, zSide);
  return F(acc[0]! / acc[1]!);
}

function addWeighted(acc: number[], height: number): void {
  if (height >= F(0.8)) {
    acc[0] = F(acc[0]! + F(height * 10));
    acc[1] = F(acc[1]! + 10);
  } else if (height >= 0) {
    acc[0] = F(acc[0]! + height);
    acc[1] = F(acc[1]! + 1);
  }
}

/** Corner heights `[NE, NW, SE, SW]` of the cell's surface before the top inset. */
export function cornerHeights(n: FluidNeighbourhood): [ne: number, nw: number, se: number, sw: number] {
  const kind = kindOf(n.fluid(0, 0, 0));
  const self = heightAt(n, kind, 0, 0);
  if (self >= 1) return [1, 1, 1, 1];
  const north = heightAt(n, kind, 0, -1);
  const south = heightAt(n, kind, 0, 1);
  const east = heightAt(n, kind, 1, 0);
  const west = heightAt(n, kind, -1, 0);
  return [
    cornerHeight(n, kind, self, north, east, 1, -1),
    cornerHeight(n, kind, self, north, west, -1, -1),
    cornerHeight(n, kind, self, south, east, 1, 1),
    cornerHeight(n, kind, self, south, west, -1, 1),
  ];
}

/** Horizontal directions in `Direction.Plane.HORIZONTAL` order (north, east, south, west) as (dx, dz). */
const HORIZONTAL: readonly (readonly [dir: number, dx: number, dz: number])[] = [
  [NORTH, 0, -1],
  [EAST, 1, 0],
  [SOUTH, 0, 1],
  [WEST, -1, 0],
];

/** `FlowingFluid.getFlow`: the normalised flow vector `[x, y, z]` of the cell's fluid. */
export function flowOf(n: FluidNeighbourhood): [number, number, number] {
  const code = n.fluid(0, 0, 0);
  const kind = kindOf(code);
  const own = ownHeight(code);
  let fx = 0;
  let fz = 0;
  for (const [, dx, dz] of HORIZONTAL) {
    const neighbour = n.fluid(dx, 0, dz);
    if (neighbour !== 0 && kindOf(neighbour) !== kind) continue;
    let height = ownHeight(neighbour);
    let distance = 0;
    if (height === 0) {
      if ((n.facts(dx, 0, dz) & BLOCKS_FLOW) === 0) {
        const below = n.fluid(dx, -1, dz);
        if (below === 0 || kindOf(below) === kind) {
          height = ownHeight(below);
          if (height > 0) distance = F(own - F(height - SOURCE_HEIGHT));
        }
      }
    } else if (height > 0) {
      distance = F(own - height);
    }
    if (distance !== 0) {
      fx += F(dx * distance);
      fz += F(dz * distance);
    }
  }
  let flow: [number, number, number] = [fx, 0, fz];
  if (isFalling(code)) {
    for (const [dir, dx, dz] of HORIZONTAL) {
      if (isSolidFace(n, kind, dx, 0, dz, dir) || isSolidFace(n, kind, dx, 1, dz, dir)) {
        flow = normalize(flow);
        flow[1] -= 6;
        break;
      }
    }
  }
  return normalize(flow);
}

/** `FlowingFluid.isSolidFace` for a horizontal direction: the block's `dir` side is sturdy (approximated by its face shape). */
function isSolidFace(n: FluidNeighbourhood, kind: FluidKind, dx: number, dy: number, dz: number, dir: number): boolean {
  if (kindOf(n.fluid(dx, dy, dz)) === kind) return false;
  if ((n.facts(dx, dy, dz) & ICE) !== 0) return false;
  return n.solidRender(dx, dy, dz) || n.covers(dx, dy, dz, dir, 16);
}

function normalize(v: [number, number, number]): [number, number, number] {
  const length = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  return length < 1e-5 ? [0, 0, 0] : [v[0] / length, v[1] / length, v[2] / length];
}

/** `ARGB.scaleRGB(color, f)`: each channel × f, truncated. -1 (no tint) is white. */
export function scaleRgb(color: number, f: number): number {
  const c = color < 0 ? 0xffffff : color;
  const r = Math.trunc(F(((c >> 16) & 255) * f));
  const g = Math.trunc(F(((c >> 8) & 255) * f));
  const b = Math.trunc(F((c & 255) * f));
  return (r << 16) | (g << 8) | b;
}

const SHADE_UP = F(1);
const SHADE_DOWN = F(0.5);
const SHADE_Z = F(SHADE_UP * F(0.8));
const SHADE_X = F(SHADE_UP * F(0.6));

/** Rows (sixteenths, from the bottom) a side face of height `h` reaches: what a neighbour must cover to hide it. */
function rowsFor(height: number): number {
  return Math.min(16, Math.max(0, Math.ceil(height * 16 - 1e-6)));
}

/** A reusable quad; the sink copies it before the next one is written. */
export class FluidQuadScratch implements CellQuad {
  readonly positions = new Float64Array(12);
  readonly uvs = new Float64Array(8);
  texture = '';
  layer: Layer = 0;
  shade = 255;
  color = -1;
  emission = 0;
  /**
   * The game lights a fluid face flat with the brighter of its cell and the cell above
   * (`FluidRenderer.getLightCoords`), without ambient occlusion; smooth light without occlusion,
   * which reads the cells the face looks into, is the nearest the mesher offers.
   */
  readonly lighting = 'smooth' as const;
}

/**
 * Writes the quads of the fluid in the cell at the neighbourhood's centre. `look` is the fluid's
 * textures and colour; nothing is written when the cell holds no fluid.
 */
export function emitFluid(n: FluidNeighbourhood, look: FluidLook, out: QuadSink, scratch: FluidQuadScratch = new FluidQuadScratch()): void {
  const code = n.fluid(0, 0, 0);
  const kind = kindOf(code);
  if (kind === 0) return;
  const same = (dx: number, dy: number, dz: number) => kindOf(n.fluid(dx, dy, dz)) === kind;
  // shouldRenderFace: not against the same fluid, nor where the cell's own block covers the side.
  const side = (dir: number, dx: number, dy: number, dz: number) => !same(dx, dy, dz) && !n.covers(0, 0, 0, dir, 16);

  const renderUp = !same(0, 1, 0);
  const renderDown = side(DOWN, 0, -1, 0) && !n.covers(0, -1, 0, UP, 16);
  const renderNorth = side(NORTH, 0, 0, -1);
  const renderSouth = side(SOUTH, 0, 0, 1);
  const renderWest = side(WEST, -1, 0, 0);
  const renderEast = side(EAST, 1, 0, 0);
  if (!renderUp && !renderDown && !renderNorth && !renderSouth && !renderWest && !renderEast) return;

  let [ne, nw, se, sw] = cornerHeights(n);
  const bottom = renderDown ? INSET : 0;
  scratch.layer = look.layer;
  scratch.emission = look.emission;
  scratch.shade = 255;

  const minHeight = Math.min(Math.min(nw, sw), Math.min(se, ne));
  if (renderUp && !(minHeight >= 1 && n.covers(0, 1, 0, DOWN, 16))) {
    nw = F(nw - INSET);
    sw = F(sw - INSET);
    se = F(se - INSET);
    ne = F(ne - INSET);
    const [fx, , fz] = flowOf(n);
    const uv = scratch.uvs;
    if (fx === 0 && fz === 0) {
      scratch.texture = look.still;
      uv.set([0, 0, 0, 1, 1, 1, 1, 0]);
    } else {
      scratch.texture = look.flowing;
      const angle = F(F(Math.atan2(fz, fx)) - F(Math.PI / 2));
      const s = F(F(Math.sin(angle)) * 0.25);
      const c = F(F(Math.cos(angle)) * 0.25);
      uv.set([
        0.5 + (-c - s), 0.5 + (-c + s), // north-west
        0.5 + (-c + s), 0.5 + (c + s), // south-west
        0.5 + (c + s), 0.5 + (c - s), // south-east
        0.5 + (c - s), 0.5 + (-c - s), // north-east
      ]);
    }
    scratch.positions.set([0, nw, 0, 0, sw, 1, 1, se, 1, 1, ne, 0]);
    scratch.color = scaleRgb(look.tint, SHADE_UP);
    out.quad(scratch);
    if (backwardUpFace(n, kind)) emitBackward(scratch, out);
  }

  if (renderDown) {
    scratch.texture = look.still;
    scratch.positions.set([0, bottom, 0, 1, bottom, 0, 1, bottom, 1, 0, bottom, 1]);
    scratch.uvs.set([0, 0, 1, 0, 1, 1, 0, 1]);
    scratch.color = scaleRgb(look.tint, SHADE_DOWN);
    out.quad(scratch);
  }

  for (const [dir, dx, dz] of HORIZONTAL) {
    let h0: number;
    let h1: number;
    let x0: number;
    let x1: number;
    let z0: number;
    let z1: number;
    let render: boolean;
    switch (dir) {
      case NORTH:
        [h0, h1, x0, x1, z0, z1, render] = [nw, ne, 0, 1, INSET, INSET, renderNorth];
        break;
      case SOUTH:
        [h0, h1, x0, x1, z0, z1, render] = [se, sw, 1, 0, 1 - INSET, 1 - INSET, renderSouth];
        break;
      case WEST:
        [h0, h1, x0, x1, z0, z1, render] = [sw, nw, INSET, INSET, 1, 0, renderWest];
        break;
      default:
        [h0, h1, x0, x1, z0, z1, render] = [ne, se, 1 - INSET, 1 - INSET, 0, 1, renderEast];
        break;
    }
    if (!render) continue;
    const opposite = dir ^ 1;
    if (n.covers(dx, 0, dz, opposite, rowsFor(Math.max(h0, h1)))) continue;
    const overlay = look.overlay !== undefined && (n.facts(dx, 0, dz) & OVERLAY) !== 0;
    scratch.texture = overlay ? look.overlay! : look.flowing;
    scratch.positions.set([x0, h0, z0, x1, h1, z1, x1, bottom, z1, x0, bottom, z0]);
    scratch.uvs.set([0, F(F(1 - h0) * 0.5), 0.5, F(F(1 - h1) * 0.5), 0.5, 0.5, 0, 0.5]);
    scratch.color = scaleRgb(look.tint, dir === NORTH || dir === SOUTH ? SHADE_Z : SHADE_X);
    out.quad(scratch);
    if (!overlay) emitBackward(scratch, out);
  }
}

/** `FluidState.shouldRenderBackwardUpFace` at the cell above: any of the nine cells there neither the fluid nor a solid full cube. */
function backwardUpFace(n: FluidNeighbourhood, kind: FluidKind): boolean {
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      if (kindOf(n.fluid(dx, 1, dz)) !== kind && !n.solidRender(dx, 1, dz)) return true;
    }
  }
  return false;
}

/** The same quad facing the other way (corners 0, 3, 2, 1), as `addFace` does for double-sided faces. */
function emitBackward(q: FluidQuadScratch, out: QuadSink): void {
  const p = q.positions;
  const u = q.uvs;
  swap(p, 3, 9, 3);
  swap(u, 2, 6, 2);
  out.quad(q);
  swap(p, 3, 9, 3);
  swap(u, 2, 6, 2);
}

function swap(a: Float64Array, i: number, j: number, count: number): void {
  for (let k = 0; k < count; k++) {
    const t = a[i + k]!;
    a[i + k] = a[j + k]!;
    a[j + k] = t;
  }
}

