/**
 * Shelves (every wood type): the up-to-three stored items, drawn on top of the shelf's JSON
 * model as the game's `ShelfRenderer` (26.3) places them, written from its numbers and checked
 * against the jar. Block entity: `Items: [{Slot 0–2, id, count, components}]`,
 * `align_items_to_bottom` (byte).
 *
 * Per slot i, context `on_shelf`: translate(½, ½, ½) · rotateY(−facing.toYRot()) ·
 * translate((i − 1)·0.3125, aligned ? −0.25 : 0, −0.25) · scale(¼) · translate(0, dy, 0), where
 * dy lifts the item's model box (after its display transform) to sit on y = 0 when aligned to
 * the bottom, else centres it on y = 0.
 */

import type { BlockState, NbtCompound } from '../types.ts';
import type { GeometrySource, SourceContext } from '../mesh/sources.ts';
import { itemBlockSource, type PlacedItem } from '../items/blockItems.ts';
import { readItemsBySlot, type ItemRenderer, type ItemStack } from '../items/index.ts';
import { DEGREES, horizontalYRot, Pose } from './boxes.ts';

const SHELF = /^minecraft:[a-z_]+_shelf$/;

export function isShelf(state: BlockState): boolean {
  return SHELF.test(state.name);
}

export const SHELF_SLOTS = 3;

/** The pose of slot `slot` before the item's own lift (`dy`). */
export function shelfSlotPose(facing: string | undefined, slot: number, alignToBottom: boolean): Pose {
  const yRot = horizontalYRot(facing);
  const angle = yRot === undefined ? 180 : -yRot;
  return Pose.IDENTITY.translate(0.5, 0.5, 0.5)
    .rotateY(angle * DEGREES)
    .translate((slot - 1) * 0.3125, alignToBottom ? -0.25 : 0, -0.25)
    .scale(0.25, 0.25, 0.25);
}

/** `ShelfRenderer.submitItem`'s lift: the box's bottom to 0 (aligned) or its middle to 0. */
export function shelfLift(minY: number, maxY: number, alignToBottom: boolean): number {
  return alignToBottom ? -minY : -minY - (maxY - minY) / 2;
}

function stacksOf(nbt: NbtCompound): (ItemStack | undefined)[] {
  return readItemsBySlot(nbt['Items'], SHELF_SLOTS);
}

export function shelfItems(state: BlockState, nbt: NbtCompound, renderer: Pick<ItemRenderer, 'bounds'>): PlacedItem[] {
  const align = nbt['align_items_to_bottom'] === 1;
  const out: PlacedItem[] = [];
  stacksOf(nbt).forEach((stack, slot) => {
    if (stack === undefined) return;
    const box = renderer.bounds(stack, 'on_shelf');
    if (box === undefined) return;
    const pose = shelfSlotPose(state.properties['facing'], slot, align).translate(0, shelfLift(box.min[1], box.max[1], align), 0);
    out.push({ stack, display: 'on_shelf', pose });
  });
  return out;
}

export function shelfSource(context: SourceContext): GeometrySource {
  return itemBlockSource(context, {
    name: 'shelf items',
    matches: isShelf,
    stacks: (nbt) => stacksOf(nbt).filter((s): s is ItemStack => s !== undefined),
    place: shelfItems,
  });
}
