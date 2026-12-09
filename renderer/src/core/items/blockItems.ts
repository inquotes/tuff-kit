/**
 * Block sources that draw item stacks from their block entity (shelves, campfires, vaults): one
 * `cell` part per state added on top of the block's JSON model, the stacks read from the block
 * entity, placed by a per-family function and drawn by the shared item renderer.
 * `prepareTextures` hands the atlas every texture those stacks need; a block entity it hasn't seen
 * draws nothing (its textures may not be in the atlas).
 */

import type { BlockEntity, BlockState, BlockVolume, NbtCompound } from '../types.ts';
import type { CellQuad, GeometrySource, SourceContext } from '../mesh/sources.ts';
import type { Pose } from '../builtin/boxes.ts';
import { createItemRenderer, type ItemDisplayContext, type ItemRenderer, type ItemStack } from './index.ts';

/** One stack to draw, placed in the block. */
export interface PlacedItem {
  readonly stack: ItemStack;
  readonly display: ItemDisplayContext;
  readonly pose: Pose;
}

export interface ItemBlockFamily {
  readonly name: string;
  matches(state: BlockState): boolean;
  /** The stacks a block entity holds, for `prepareTextures`. */
  stacks(nbt: NbtCompound): readonly ItemStack[];
  /** Where each stack goes in this state. */
  place(state: BlockState, nbt: NbtCompound, renderer: ItemRenderer): readonly PlacedItem[];
}

export function itemBlockSource(context: SourceContext, family: ItemBlockFamily): GeometrySource {
  const renderer = createItemRenderer(context);
  /** Block entities prepared by the last `prepareTextures`, with their quads once baked. */
  let prepared = new WeakMap<BlockEntity, readonly CellQuad[] | undefined>();
  return {
    name: family.name,
    resolve(state) {
      if (!family.matches(state)) return undefined;
      return {
        part: {
          kind: 'cell',
          textures: [],
          emit(cell, out) {
            const entity = cell.blockEntity;
            if (entity === undefined || !prepared.has(entity)) return;
            let quads = prepared.get(entity);
            if (quads === undefined) {
              const all: CellQuad[] = [];
              for (const item of family.place(state, entity.nbt, renderer)) all.push(...renderer.bake(item.stack, item.display, item.pose));
              quads = all;
              prepared.set(entity, quads);
            }
            for (let i = 0; i < quads.length; i++) out.quad(quads[i]!);
          },
        },
        adds: true,
      };
    },
    async prepareTextures(volume: BlockVolume) {
      prepared = new WeakMap();
      const stacks: ItemStack[] = [];
      const entities: BlockEntity[] = [];
      for (const [index, entity] of volume.blockEntities) {
        if (!family.matches(volume.states[volume.cells[index]!]!)) continue;
        const held = family.stacks(entity.nbt);
        if (held.length === 0) continue;
        stacks.push(...held);
        entities.push(entity);
      }
      if (entities.length === 0) return undefined;
      const { textures, images } = await renderer.prepare(stacks);
      for (const entity of entities) prepared.set(entity, undefined);
      return { images, textures };
    },
  };
}
