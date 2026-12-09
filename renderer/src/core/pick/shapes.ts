/**
 * The shapes picking tests against: per block state, the boxes of its models' elements (rotated
 * as the models are placed), so a click goes through a fence's gap or over a slab's empty half.
 * Geometry built per cell (chests, signs, banners, heads…) is measured once per cell from the
 * quads its source emits. Water and lava are soft (see `CellShape.soft`).
 */

import type { ModelPart } from '../blockstates/BlockModelResolver.ts';
import { fluidOf, isFluidBlock } from '../fluids/fluidState.ts';
import { apply, type Mat3 } from '../mesh/matrix.ts';
import { elementMatrix, placementMatrix } from '../mesh/rotation.ts';
import { isAir, isInvisible, type CellContext, type CellQuad, type StatePart } from '../mesh/sources.ts';
import type { BlockVolume, ModelElement, ModelPlacement, Vec3 } from '../types.ts';
import { FULL_BOX, type Box, type CellShape } from './ray.ts';

/** Flat elements (rails, dust, ladders) get this much thickness so they can be clicked. */
const MIN_THICKNESS = 1 / 16;

export interface ShapeOptions {
  /** Invisible blocks (barrier, light, structure void…) can be hit, as full cubes. */
  readonly invisible?: boolean;
}

export interface ShapeLookup {
  /** The shape at a cell; undefined when nothing there can be hit. */
  shapeAt(index: number, x: number, y: number, z: number): CellShape | undefined;
  /** The same, with other options (e.g. invisible blocks shown). */
  withOptions(options: ShapeOptions): ShapeLookup;
}

const FULL: CellShape = { boxes: [FULL_BOX] };
const SOFT_FULL: CellShape = { boxes: [FULL_BOX], soft: true };

/** Per-state shapes for a volume; `parts` are the geometry sources' parts per state index (`planStates`). */
export function createShapeLookup(volume: BlockVolume, parts: readonly (readonly StatePart[])[], options: ShapeOptions = {}): ShapeLookup {
  const n = volume.states.length;
  /** Per state: a fixed shape, `null` for none, or undefined while unknown. */
  const fixed: (CellShape | null | undefined)[] = new Array(n);
  /** States whose shape is measured per cell. */
  const perCell = new Uint8Array(n);
  const cellShapes = new Map<number, CellShape | null>();

  for (let s = 0; s < n; s++) {
    const state = volume.states[s]!;
    if (isAir(state.name)) {
      fixed[s] = null;
      continue;
    }
    if (isInvisible(state.name)) {
      fixed[s] = options.invisible === true ? FULL : null;
      continue;
    }
    const stateParts = parts[s] ?? [];
    const fluid = fluidOf(state) !== 0;
    if (fluid && isFluidBlock(state)) {
      fixed[s] = SOFT_FULL;
      continue;
    }
    const boxes: Box[] = [];
    let hasCellParts = false;
    for (const part of stateParts) {
      switch (part.kind) {
        case 'model':
          for (const modelPart of part.models.parts) boxes.push(...partBoxes(modelPart));
          break;
        case 'unknown':
        case 'not-drawn-yet':
          boxes.push(FULL_BOX);
          break;
        case 'cell':
          hasCellParts = true;
          break;
        case 'invisible':
          break;
      }
    }
    // A waterlogged block's water is a cell part drawn on top of its model: the model is the shape.
    if (hasCellParts && !(fluid && boxes.length > 0)) {
      perCell[s] = 1;
      fixed[s] = boxes.length > 0 ? { boxes } : undefined;
      continue;
    }
    fixed[s] = boxes.length > 0 ? { boxes } : stateParts.length > 0 ? null : FULL;
  }

  const measure = (index: number, x: number, y: number, z: number, s: number): CellShape | null => {
    const own = fixed[s];
    const box = cellBox(volume, parts[s] ?? [], index, x, y, z);
    const boxes = [...(own?.boxes ?? []), ...(box === undefined ? [] : [box])];
    return boxes.length > 0 ? { boxes } : null;
  };

  return {
    shapeAt(index, x, y, z) {
      const s = volume.cells[index]!;
      if (perCell[s] === 1) {
        let shape = cellShapes.get(index);
        if (shape === undefined) {
          shape = measure(index, x, y, z, s);
          cellShapes.set(index, shape);
        }
        return shape ?? undefined;
      }
      return fixed[s] ?? undefined;
    },
    withOptions(next) {
      return createShapeLookup(volume, parts, next);
    },
  };
}

/** The boxes of a model part: its first alternative (alternatives share their shape in practice). */
export function partBoxes(part: ModelPart): Box[] {
  const alternative = part[0];
  return alternative.model.elements.map((element) => elementBox(element, alternative.placement));
}

/** An element's box after its own rotation and the placement's, clamped to the cell. */
export function elementBox(element: Pick<ModelElement, 'from' | 'to' | 'rotation'>, placement: Pick<ModelPlacement, 'x' | 'y' | 'z'>): Box {
  const own: Mat3 | undefined = element.rotation === undefined ? undefined : elementMatrix(element.rotation);
  const origin = element.rotation?.origin;
  const place = placementMatrix(placement);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let corner = 0; corner < 8; corner++) {
    let p: [number, number, number] = [
      (corner & 1 ? element.to[0] : element.from[0]) / 16,
      (corner & 2 ? element.to[1] : element.from[1]) / 16,
      (corner & 4 ? element.to[2] : element.from[2]) / 16,
    ];
    if (own !== undefined && origin !== undefined) p = about(own, p, [origin[0] / 16, origin[1] / 16, origin[2] / 16]);
    p = about(place, p, [0.5, 0.5, 0.5]);
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a]!, p[a]!);
      max[a] = Math.max(max[a]!, p[a]!);
    }
  }
  return toBox(min, max);
}

function about(m: Mat3, p: readonly [number, number, number], c: Vec3): [number, number, number] {
  const r = apply(m, p[0] - c[0], p[1] - c[1], p[2] - c[2]);
  return [r[0] + c[0], r[1] + c[1], r[2] + c[2]];
}

/** Clamps to the cell and thickens flat boxes; rounds away float noise from rotations. */
function toBox(min: number[], max: number[]): Box {
  const out = [0, 0, 0, 0, 0, 0];
  for (let a = 0; a < 3; a++) {
    let lo = clamp01(round(min[a]!));
    let hi = clamp01(round(max[a]!));
    if (hi - lo < MIN_THICKNESS) {
      const mid = Math.min(1 - MIN_THICKNESS / 2, Math.max(MIN_THICKNESS / 2, (lo + hi) / 2));
      lo = mid - MIN_THICKNESS / 2;
      hi = mid + MIN_THICKNESS / 2;
    }
    out[a] = lo;
    out[a + 3] = hi;
  }
  return out as unknown as Box;
}

const round = (v: number): number => Math.round(v * 1e6) / 1e6;
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** The bounding box of what a cell's per-cell parts emit there; undefined when they emit nothing. */
function cellBox(volume: BlockVolume, parts: readonly StatePart[], index: number, x: number, y: number, z: number): Box | undefined {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let any = false;
  const sink = {
    quad(quad: CellQuad) {
      for (let i = 0; i + 2 < quad.positions.length; i += 3) {
        for (let a = 0; a < 3; a++) {
          const v = quad.positions[i + a]!;
          if (v < min[a]!) min[a] = v;
          if (v > max[a]!) max[a] = v;
        }
        any = true;
      }
    },
  };
  const context = cellContext(volume, index, x, y, z);
  for (const part of parts) {
    if (part.kind !== 'cell') continue;
    try {
      part.emit(context, sink);
    } catch {
      // A source that can't run outside the mesher still gets a clickable cube.
      return FULL_BOX;
    }
  }
  return any ? toBox(min, max) : undefined;
}

function cellContext(volume: BlockVolume, index: number, x: number, y: number, z: number): CellContext {
  const [sx, sy, sz] = volume.size;
  const indexAt = (dx: number, dy: number, dz: number): number => {
    const nx = x + dx;
    const ny = y + dy;
    const nz = z + dz;
    if (nx < 0 || ny < 0 || nz < 0 || nx >= sx || ny >= sy || nz >= sz) return 0;
    return volume.cells[nx + nz * sx + ny * sx * sz]!;
  };
  return {
    volume,
    x,
    y,
    z,
    index,
    position: [volume.origin[0] + x, volume.origin[1] + y, volume.origin[2] + z],
    state: volume.states[volume.cells[index]!]!,
    stateAt: (dx, dy, dz) => volume.states[indexAt(dx, dy, dz)]!,
    stateIndexAt: indexAt,
    blockEntity: volume.blockEntities.get(index),
  };
}
