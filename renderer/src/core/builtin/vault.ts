/**
 * Vaults (normal and ominous): the key-reward item the game shows spinning inside, drawn on top
 * of the JSON model as the game's `VaultRenderer` (26.3) does, written from its numbers and
 * checked against the jar. Block entity: `shared_data.display_item`; drawn whenever it is set.
 * The item spins with time; it is drawn at spin 0: translate(½, 0.4, ½) · rotateY(0), context
 * `ground`, one copy (`ItemEntityRenderer.renderMultipleFromCount` adds jittered copies for
 * counts above 1; vaults show single keys' rewards, so only the first copy is drawn).
 */

import type { BlockState, NbtCompound } from '../types.ts';
import type { GeometrySource, SourceContext } from '../mesh/sources.ts';
import { itemBlockSource } from '../items/blockItems.ts';
import { parseItemStack, type ItemStack } from '../items/index.ts';
import { isCompound } from '../items/stack.ts';
import { Pose } from './boxes.ts';

export function isVault(state: BlockState): boolean {
  return state.name === 'minecraft:vault';
}

export function vaultDisplayItem(nbt: NbtCompound): ItemStack | undefined {
  const shared = nbt['shared_data'];
  return isCompound(shared) ? parseItemStack(shared['display_item']) : undefined;
}

export const VAULT_ITEM_POSE = Pose.IDENTITY.translate(0.5, 0.4, 0.5);

export function vaultSource(context: SourceContext): GeometrySource {
  return itemBlockSource(context, {
    name: 'vault item',
    matches: isVault,
    stacks: (nbt) => {
      const stack = vaultDisplayItem(nbt);
      return stack === undefined ? [] : [stack];
    },
    place: (_state, nbt) => {
      const stack = vaultDisplayItem(nbt);
      return stack === undefined ? [] : [{ stack, display: 'ground', pose: VAULT_ITEM_POSE }];
    },
  });
}
