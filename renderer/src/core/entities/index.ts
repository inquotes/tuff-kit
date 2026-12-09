/**
 * The entity pass: everything a Schematic stores that isn't a block. Per entity type a source
 * draws it once per load into quads in volume coordinates (see `types.ts`); the mesher re-emits
 * them with each mesh, lit flat from the entity's cell and hidden with it.
 *
 *   const pass = createEntityPass({ ...sourceContext, sources });   // once per jar
 *   const plan = await pass.plan(volume);                           // once per load, before the atlas
 *   // atlas: plan.textures + plan.images;  mesher: { entities: plan.meshes };  report: plan.report
 */

import type { ItemStack } from '../items/index.ts';
import type { BlockVolume } from '../types.ts';
import { EntityKit, type EntityKitContext } from './kit.ts';
import { armorStandSource } from './armorStand.ts';
import { boatSource } from './boat.ts';
import { displaySource } from './display.ts';
import { itemFrameSource } from './itemFrame.ts';
import { minecartSource } from './minecart.ts';
import { droppedItemSource, fallingBlockSource, primedTntSource } from './misc.ts';
import { paintingSource } from './painting.ts';
import { cushionSource, endCrystalSource, leashKnotSource } from './simple.ts';
import { placeholderSource } from './placeholder.ts';
import { planEntities, type EntityPlan } from './plan.ts';
import type { EntitySource } from './types.ts';

export type { EntityDrawing, EntityPiece, EntityScene, EntitySource, RuntimeImages } from './types.ts';
export type { EntityPlan, EntityReport, CountedName as EntityCount } from './plan.ts';
export { planEntities, cellIndex } from './plan.ts';
export { EntityKit, type EntityKitContext } from './kit.ts';

export interface EntityPass {
  /** The sources, in the order they are asked. */
  readonly sources: readonly EntitySource[];
  /** Draws every entity of the volume (after preparing the run-time textures of the items they hold). */
  plan(volume: BlockVolume): Promise<EntityPlan>;
}

/** The decided chain: real renderers first, the labelled placeholder for everything else. */
export function createEntityPass(context: EntityKitContext): EntityPass {
  const kit = new EntityKit(context);
  const sources: EntitySource[] = [
    minecartSource(kit),
    itemFrameSource(kit),
    paintingSource(kit),
    armorStandSource(kit),
    leashKnotSource(kit),
    displaySource(kit),
    droppedItemSource(kit),
    fallingBlockSource(kit),
    endCrystalSource(kit),
    boatSource(kit),
    primedTntSource(kit),
    cushionSource(kit),
  ];
  const fallback = placeholderSource(kit);
  return {
    sources,
    async plan(volume) {
      const stacks: ItemStack[] = [];
      for (const entity of volume.entities) {
        for (const source of sources) {
          const held = source.stacks?.(entity);
          if (held !== undefined && held.length > 0) {
            stacks.push(...held);
            break;
          }
        }
      }
      const prepared = stacks.length === 0 ? undefined : await kit.items.prepare(stacks);
      return planEntities(volume, sources, fallback, prepared?.images);
    },
  };
}
