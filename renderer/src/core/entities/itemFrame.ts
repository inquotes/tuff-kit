/**
 * Item frames and glow item frames (`ItemFrameRenderer`): the frame block model
 * (`blockstates/[glow_]item_frame.json`, `map=true` when it holds a filled map), the held item
 * turned in 45° steps and drawn by the item renderer in the `fixed` context, or a filled map.
 *
 * Map contents live in the world's `data/map_<id>.dat`, which a Schematic doesn't carry, so a
 * framed map is drawn as blank map paper (`map/map_background`) and the report says so.
 */

import { DEGREES, Pose } from '../builtin/boxes.ts';
import { parseItemStack, type ItemStack } from '../items/index.ts';
import type { CellQuad } from '../mesh/sources.ts';
import type { Entity, Vec3 } from '../types.ts';
import { attachedBlock, itemFrameBlock, itemFrameCenter } from './hanging.ts';
import type { EntityKit } from './kit.ts';
import { bool, facing3D, num, STEP, yRotOf, type Facing } from './nbt.ts';
import type { EntityDrawing, EntityPiece, EntitySource } from './types.ts';

export const MAP_BACKGROUND = 'minecraft:map/map_background';
/** `map_background.png` is a 142-unit sheet with the 128-unit map inside a 7-unit border. */
const PAPER = [7 / 142, 135 / 142] as const;

/** The frame's facing: `Facing` (3D data value; old saves wrote it as a 2D value under the same name only before 1.13). */
export function frameFacing(entity: Entity): Facing {
  return facing3D(entity.nbt['Facing'] ?? entity.nbt['facing']) ?? 'south';
}

/**
 * The frame's pose before its contents: at the centre of its block, turned so that local −z
 * points out of the wall (`xRot` for floor and ceiling frames, `180 − yRot` about y).
 */
export function framePose(center: Vec3, facing: Facing): Pose {
  const step = STEP[facing];
  const xRot = step[1] === 0 ? 0 : -90 * step[1];
  const yRot = step[1] === 0 ? yRotOf(facing) : 0;
  return Pose.IDENTITY.translate(center[0] + step[0] * 0.46875, center[1] + step[1] * 0.46875, center[2] + step[2] * 0.46875)
    .rotateX(xRot * DEGREES)
    .rotateY((180 - yRot) * DEGREES);
}

/** Where the held item is drawn: `0.4375` from the centre (`0.5` when the frame is invisible), turned `rotation × 45°`. */
export function heldItemPose(frame: Pose, rotation: number, invisible: boolean): Pose {
  return frame
    .translate(0, 0, invisible ? 0.5 : 0.4375)
    .rotateZ(((rotation % 8) * 45) * DEGREES)
    .scale(0.5, 0.5, 0.5);
}

/** A framed map's quad: 128 map units on the frame's face, `ItemRotation % 4` quarter turns. */
export function mapPose(frame: Pose, rotation: number, invisible: boolean): Pose {
  return frame
    .translate(0, 0, invisible ? 0.5 : 0.4375)
    .rotateZ((((rotation % 4) * 2) * 45) * DEGREES)
    .rotateZ(180 * DEGREES)
    .scale(1 / 128, 1 / 128, 1 / 128)
    .translate(-64, -64, 0)
    .translate(0, 0, -1);
}

function mapQuad(pose: Pose): CellQuad {
  // MapRenderer's quad, z −0.01, facing the map's −z (out of the frame).
  const corners: [number, number, number, number][] = [
    [0, 128, PAPER[0], PAPER[1]],
    [128, 128, PAPER[1], PAPER[1]],
    [128, 0, PAPER[1], PAPER[0]],
    [0, 0, PAPER[0], PAPER[0]],
  ];
  const positions: number[] = [];
  const uvs: number[] = [];
  for (const [x, y, u, v] of corners) {
    positions.push(...pose.apply(x, y, -0.01));
    uvs.push(u, v);
  }
  return { positions, uvs, texture: MAP_BACKGROUND, layer: 0, shade: 255, color: -1, emission: 0 };
}

function isFilledMap(stack: ItemStack): boolean {
  return stack.id === 'minecraft:filled_map';
}

export function itemFrameSource(kit: EntityKit): EntitySource {
  return {
    name: 'item-frame',
    stacks(entity) {
      if (entity.id !== 'minecraft:item_frame' && entity.id !== 'minecraft:glow_item_frame') return [];
      const stack = parseItemStack(entity.nbt['Item']);
      return stack === undefined || isFilledMap(stack) ? [] : [stack];
    },
    draw(entity): EntityDrawing | undefined {
      if (entity.id !== 'minecraft:item_frame' && entity.id !== 'minecraft:glow_item_frame') return undefined;
      const glow = entity.id === 'minecraft:glow_item_frame';
      const facing = frameFacing(entity);
      const block = attachedBlock(entity, (b) => itemFrameCenter(b, facing), (p) => itemFrameBlock(p, facing));
      const center = itemFrameCenter(block, facing);
      const frame = framePose(center, facing);
      const invisible = bool(entity.nbt, 'Invisible');
      const rotation = num(entity.nbt, 'ItemRotation') ?? 0;
      const stack = parseItemStack(entity.nbt['Item']);
      const map = stack !== undefined && isFilledMap(stack);

      const pieces: EntityPiece[] = [];
      const missing: string[] = [];
      if (!invisible) {
        const state = { name: entity.id, properties: { map: map ? 'true' : 'false' } };
        const quads = kit.blocks.quads(state, frame.translate(-0.5, -0.5, -0.5), 'entity');
        pieces.push({ quads, lightAt: center, ...(glow && { minBlockLight: 5 }) });
      }
      if (map) {
        pieces.push({ quads: [mapQuad(mapPose(frame, rotation, invisible))], lightAt: center, ...(glow && { light: [15, 15] as const }) });
        missing.push('map contents (not saved in the Schematic; drawn as blank map paper)');
      } else if (stack !== undefined) {
        const quads = kit.items.bake(stack, 'fixed', heldItemPose(frame, rotation, invisible));
        pieces.push({ quads, lightAt: center, ...(glow && { light: [15, 15] as const }) });
      }
      if (pieces.length === 0) return { kind: 'invisible' };
      return { kind: 'drawn', pieces, ...(missing.length > 0 && { missing }) };
    },
  };
}
