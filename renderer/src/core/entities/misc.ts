/**
 * Falling blocks, primed TNT and dropped items.
 */

import { Pose } from '../builtin/boxes.ts';
import { parseItemStack } from '../items/index.ts';
import type { CellQuad } from '../mesh/sources.ts';
import type { EntityKit } from './kit.ts';
import { blockState, num } from './nbt.ts';
import type { EntityDrawing, EntitySource } from './types.ts';

/** `FallingBlockRenderer`: the block's model with its minimum corner at `pos − (0.5, 0, 0.5)`, shaded like a placed block. */
export function fallingBlockSource(kit: EntityKit): EntitySource {
  return {
    name: 'falling-block',
    draw(entity): EntityDrawing | undefined {
      if (entity.id !== 'minecraft:falling_block') return undefined;
      const state = blockState(entity.nbt['BlockState']) ?? { name: 'minecraft:sand', properties: {} };
      if (state.name === 'minecraft:air') return { kind: 'invisible' };
      const [x, y, z] = entity.pos;
      const quads = kit.blocks.quads(state, Pose.IDENTITY.translate(x - 0.5, y, z - 0.5), 'block');
      return { kind: 'drawn', pieces: [{ quads, lightAt: [x, y + 0.5, z] }] };
    },
  };
}

/**
 * `TntRenderer`: the block (`block_state`, TNT by default) centred on the position, swollen in its
 * last 10 ticks of `fuse`. The white flash is left out.
 */
export function primedTntSource(kit: EntityKit): EntitySource {
  return {
    name: 'tnt',
    draw(entity): EntityDrawing | undefined {
      if (entity.id !== 'minecraft:tnt') return undefined;
      const state = blockState(entity.nbt['block_state']) ?? { name: 'minecraft:tnt', properties: {} };
      const fuse = num(entity.nbt, 'fuse') ?? num(entity.nbt, 'Fuse') ?? 80;
      let pose = Pose.IDENTITY.translate(entity.pos[0], entity.pos[1] + 0.5, entity.pos[2]);
      if (fuse + 1 < 10) {
        let f = Math.min(1, Math.max(0, 1 - (fuse + 1) / 10));
        f *= f;
        f *= f;
        const s = 1 + f * 0.3;
        pose = pose.scale(s, s, s);
      }
      const quads = kit.blocks.quads(state, pose.translate(-0.5, -0.5, -0.5), 'entity');
      return { kind: 'drawn', pieces: [{ quads, lightAt: [entity.pos[0], entity.pos[1] + 0.5, entity.pos[2]] }] };
    },
  };
}

/** `ItemEntityRenderer.getRenderedAmount`. */
export function renderedAmount(count: number): number {
  return count > 48 ? 5 : count > 32 ? 4 : count > 16 ? 3 : count > 1 ? 2 : 1;
}

/** `java.util.Random`, for the spread of stacked copies. */
class JavaRandom {
  private seed: bigint;
  constructor(seed: number) {
    this.seed = (BigInt(seed) ^ 0x5deece66dn) & ((1n << 48n) - 1n);
  }
  nextFloat(): number {
    this.seed = (this.seed * 0x5deece66dn + 0xbn) & ((1n << 48n) - 1n);
    return Number(this.seed >> 24n) / (1 << 24);
  }
}

/**
 * `ItemEntityRenderer`: bobbing (`Age`, no random bob offset), spun by age, resting on its model's
 * lowest point, drawn in the `ground` context; larger stacks drawn as up to five copies.
 */
export function droppedItemSource(kit: EntityKit): EntitySource {
  return {
    name: 'item',
    stacks(entity) {
      if (entity.id !== 'minecraft:item') return [];
      const stack = parseItemStack(entity.nbt['Item']);
      return stack === undefined ? [] : [stack];
    },
    draw(entity): EntityDrawing | undefined {
      if (entity.id !== 'minecraft:item') return undefined;
      const stack = parseItemStack(entity.nbt['Item']);
      if (stack === undefined) return { kind: 'invisible' };
      const age = num(entity.nbt, 'Age') ?? 0;
      const bounds = kit.items.bounds(stack, 'ground');
      if (bounds === undefined) return { kind: 'invisible' };
      const bob = Math.sin(age / 10) * 0.1 + 0.1;
      const [x, y, z] = entity.pos;
      const base = Pose.IDENTITY.translate(x, y + bob - bounds.min[1] + 0.0625, z).rotateY(age / 20);
      const copies = renderedAmount(stack.count);
      const random = new JavaRandom(stack.id.length * 31 + stack.count);
      const quads: CellQuad[] = [];
      const depth = bounds.max[2] - bounds.min[2];
      if (depth > 0.0625) {
        quads.push(...kit.items.bake(stack, 'ground', base));
        for (let i = 1; i < copies; i++) {
          const j = () => (random.nextFloat() * 2 - 1) * 0.15;
          quads.push(...kit.items.bake(stack, 'ground', base.translate(j(), j(), j())));
        }
      } else {
        let pose = base.translate(0, 0, -(depth * 1.5 * (copies - 1)) / 2);
        quads.push(...kit.items.bake(stack, 'ground', pose));
        pose = pose.translate(0, 0, depth * 1.5);
        for (let i = 1; i < copies; i++) {
          const j = () => (random.nextFloat() * 2 - 1) * 0.15 * 0.5;
          quads.push(...kit.items.bake(stack, 'ground', pose.translate(j(), j(), 0)));
          pose = pose.translate(0, 0, depth * 1.5);
        }
      }
      return { kind: 'drawn', pieces: [{ quads, lightAt: [x, y + 0.2, z] }] };
    },
  };
}
