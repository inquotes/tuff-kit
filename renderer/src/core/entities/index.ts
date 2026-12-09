/**
 * The entity pass: everything a Schematic stores that isn't a block. Per entity type a source
 * draws it once per load into quads in volume coordinates (see `types.ts`); the mesher re-emits
 * them with each mesh, lit flat from the entity's cell and hidden with it.
 *
 *   const pass = createEntityPass({ ...sourceContext, sources });   // once per jar
 *   const plan = await pass.plan(volume);                           // once per load, before the atlas
 *   // atlas: plan.textures + plan.images;  mesher: { entities: plan.meshes };  report: plan.report
 */

import type { ItemStack } from '../items';
import type { BlockVolume } from '../types';
import { EntityKit, type EntityKitContext } from './kit';
import { armorStandSource } from './armorStand';
import { boatSource } from './boat';
import { displaySource } from './display';
import { itemFrameSource } from './itemFrame';
import { minecartSource } from './minecart';
import { droppedItemSource, fallingBlockSource, primedTntSource } from './misc';
import { paintingSource } from './painting';
import { cushionSource, endCrystalSource, leashKnotSource } from './simple';
import { placeholderSource } from './placeholder';
import { planEntities, type EntityPlan } from './plan';
import type { EntitySource } from './types';

export type { EntityDrawing, EntityPiece, EntityScene, EntitySource, RuntimeImages } from './types';
export type { EntityPlan, EntityReport, CountedName as EntityCount } from './plan';
export { planEntities, cellIndex } from './plan';
export { EntityKit, type EntityKitContext } from './kit';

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
