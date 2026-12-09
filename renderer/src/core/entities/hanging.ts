/**
 * Where block-attached entities (item frames, paintings, leash knots) sit.
 *
 * The game keeps such an entity's block position (`block_pos`, an int array; `TileX/Y/Z` before
 * 1.21.x) and recomputes its position from it on load (`HangingEntity.recalculateBoundingBox`):
 * the centre of its bounding box. Litematica (0.29 for 26.3, `takeEntitiesFromWorld`) saves `Pos`
 * relative to the Region's `Position` corner and rewrites `block_pos` (and `TileX/Y/Z`, from the
 * entity's own block) relative to the same corner, so the saved block position moves with the
 * entity: `block in volume = block_pos + (entity.pos − Pos)`.
 *
 * Schematics saved by other tools or versions may hold a world-space `block_pos`; a block
 * position whose recomputed centre lands far from the saved `Pos` is not trusted, and the block
 * is worked out from the position instead.
 */

import type { Entity, NbtCompound, Vec3 } from '../types.ts';
import { blockPos, counterClockWise, num, numbers, STEP, type Facing } from './nbt.ts';

/** How far (blocks, per axis) a recomputed centre may be from the saved position. */
const TRUST = 0.75;

/** The shift from Litematica's saved coordinates to the volume's: `entity.pos − Pos`. */
export function savedShift(entity: Entity): Vec3 {
  const saved = numbers(entity.nbt['Pos'], 3);
  if (saved === undefined) return [0, 0, 0];
  return [entity.pos[0] - saved[0]!, entity.pos[1] - saved[1]!, entity.pos[2] - saved[2]!];
}

/** Saved block positions, best first, shifted into volume coordinates. */
function savedBlocks(entity: Entity): Vec3[] {
  const shift = savedShift(entity);
  const out: Vec3[] = [];
  const add = (p: Vec3 | undefined) => {
    if (p !== undefined) out.push([Math.round(p[0] + shift[0]), Math.round(p[1] + shift[1]), Math.round(p[2] + shift[2])]);
  };
  add(blockPos(entity.nbt['block_pos']));
  const nbt: NbtCompound = entity.nbt;
  const x = num(nbt, 'TileX');
  const y = num(nbt, 'TileY');
  const z = num(nbt, 'TileZ');
  if (x !== undefined && y !== undefined && z !== undefined) add([x, y, z]);
  return out;
}

/**
 * The block an attached entity hangs in (volume cells): the saved block position when its centre
 * agrees with the saved position, else `fromPosition(entity.pos)`.
 */
export function attachedBlock(entity: Entity, center: (block: Vec3) => Vec3, fromPosition: (pos: Vec3) => Vec3): Vec3 {
  for (const block of savedBlocks(entity)) {
    const c = center(block);
    if (Math.abs(c[0] - entity.pos[0]) <= TRUST && Math.abs(c[1] - entity.pos[1]) <= TRUST && Math.abs(c[2] - entity.pos[2]) <= TRUST) return block;
  }
  return fromPosition(entity.pos);
}

/** `ItemFrame.createBoundingBox`'s centre: `atCenterOf(block) − facing × 0.46875`. */
export function itemFrameCenter(block: Vec3, facing: Facing): Vec3 {
  const s = STEP[facing];
  return [block[0] + 0.5 - s[0] * 0.46875, block[1] + 0.5 - s[1] * 0.46875, block[2] + 0.5 - s[2] * 0.46875];
}

/** The inverse of `itemFrameCenter`. */
export function itemFrameBlock(pos: Vec3, facing: Facing): Vec3 {
  const s = STEP[facing];
  return [Math.floor(pos[0] + s[0] * 0.46875), Math.floor(pos[1] + s[1] * 0.46875), Math.floor(pos[2] + s[2] * 0.46875)];
}

/** `Painting.offsetForPaintingSize`: even sizes sit half a block off the block's centre. */
export function paintingOffset(size: number): number {
  return size % 2 === 0 ? 0.5 : 0;
}

/**
 * `Painting.calculateBoundingBox`'s centre: `atCenterOf(block) − facing × 0.46875`, moved
 * `offset(width)` towards the facing's counter-clockwise side and `offset(height)` up.
 */
export function paintingCenter(block: Vec3, facing: Facing, width: number, height: number): Vec3 {
  const s = STEP[facing];
  const side = STEP[counterClockWise(facing)];
  const w = paintingOffset(width);
  const h = paintingOffset(height);
  return [block[0] + 0.5 - s[0] * 0.46875 + side[0] * w, block[1] + 0.5 + h, block[2] + 0.5 - s[2] * 0.46875 + side[2] * w];
}

/** The inverse of `paintingCenter`. */
export function paintingBlock(pos: Vec3, facing: Facing, width: number, height: number): Vec3 {
  const s = STEP[facing];
  const side = STEP[counterClockWise(facing)];
  const w = paintingOffset(width);
  const h = paintingOffset(height);
  return [
    Math.round(pos[0] + s[0] * 0.46875 - side[0] * w - 0.5),
    Math.round(pos[1] - h - 0.5),
    Math.round(pos[2] + s[2] * 0.46875 - side[2] * w - 0.5),
  ];
}

/** `LeashFenceKnotEntity.recalculateBoundingBox`: the knot sits at the block's centre, 0.375 up. */
export function leashKnotCenter(block: Vec3): Vec3 {
  return [block[0] + 0.5, block[1] + 0.375, block[2] + 0.5];
}

export function leashKnotBlock(pos: Vec3): Vec3 {
  return [Math.floor(pos[0]), Math.floor(pos[1] - 0.375 + 1e-6), Math.floor(pos[2])];
}
