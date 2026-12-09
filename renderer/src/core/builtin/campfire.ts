/**
 * Campfires and soul campfires: the up-to-four cooking items, drawn on top of the JSON model as
 * the game's `CampfireRenderer` (26.3) places them, written from its numbers and checked against
 * the jar. Block entity: `Items: [{Slot 0–3, id, count, components}]`. Drawn lit or not.
 *
 * Slot i lies at the corner of direction d = from2DDataValue((i + facing.get2DDataValue()) mod 4)
 * (2D values: south 0, west 1, north 2, east 3), context `fixed`: translate(½, 0.44921875, ½) ·
 * rotateY(−d.toYRot()) · rotateX(90°) · translate(−0.3125, −0.3125, 0) · scale(0.375).
 */

import type { BlockState, NbtCompound } from '../types.ts';
import type { GeometrySource, SourceContext } from '../mesh/sources.ts';
import { itemBlockSource, type PlacedItem } from '../items/blockItems.ts';
import { readItemsBySlot, type ItemStack } from '../items/index.ts';
import { DEGREES, horizontalYRot, Pose } from './boxes.ts';

export const CAMPFIRE_SLOTS = 4;
const BY_2D = ['south', 'west', 'north', 'east'] as const;

export function isCampfire(state: BlockState): boolean {
  return state.name === 'minecraft:campfire' || state.name === 'minecraft:soul_campfire';
}

/** The corner direction of slot `slot` for a campfire facing `facing`. */
export function campfireSlotDirection(facing: string | undefined, slot: number): string {
  const facing2d = Math.max(0, BY_2D.indexOf((facing ?? 'north') as (typeof BY_2D)[number]));
  return BY_2D[(slot + facing2d) % 4]!;
}

export function campfireSlotPose(facing: string | undefined, slot: number): Pose {
  const yRot = horizontalYRot(campfireSlotDirection(facing, slot)) ?? 0;
  return Pose.IDENTITY.translate(0.5, 0.44921875, 0.5)
    .rotateY(-yRot * DEGREES)
    .rotateX(90 * DEGREES)
    .translate(-0.3125, -0.3125, 0)
    .scale(0.375, 0.375, 0.375);
}

function stacksOf(nbt: NbtCompound): (ItemStack | undefined)[] {
  return readItemsBySlot(nbt['Items'], CAMPFIRE_SLOTS);
}

export function campfireItems(state: BlockState, nbt: NbtCompound): PlacedItem[] {
  const out: PlacedItem[] = [];
  stacksOf(nbt).forEach((stack, slot) => {
    if (stack !== undefined) out.push({ stack, display: 'fixed', pose: campfireSlotPose(state.properties['facing'], slot) });
  });
  return out;
}

export function campfireSource(context: SourceContext): GeometrySource {
  return itemBlockSource(context, {
    name: 'campfire items',
    matches: isCampfire,
    stacks: (nbt) => stacksOf(nbt).filter((s): s is ItemStack => s !== undefined),
    place: campfireItems,
  });
}
