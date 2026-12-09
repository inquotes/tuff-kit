/**
 * The entity pass's contracts.
 *
 * Entities aren't tied to a cell, so they don't go through the per-state block sources. Each
 * entity is drawn once per load by the first `EntitySource` that takes its ID: quads in volume
 * coordinates (blocks; cell (0, 0, 0)'s minimum corner is the origin) with sprite-unit UVs, in
 * pieces that are each lit flat from one cell. The mesher re-emits them on every mesh (cheap: no
 * baking), skipping an entity whose cell the visibility mask hides.
 */

import type { RgbaImage } from '../atlas/png.ts';
import type { ItemStack } from '../items/index.ts';
import type { CellQuad } from '../mesh/sources.ts';
import type { BlockState, BlockVolume, Entity, Vec3 } from '../types.ts';

/** Quads lit together. */
export interface EntityPiece {
  readonly quads: readonly CellQuad[];
  /** Where the light is read (volume coordinates, blocks): the cell holding this point lights every quad. */
  readonly lightAt: Vec3;
  /** Sky and block light (0–15) to use instead of the cell's (display entities' `brightness`). */
  readonly light?: readonly [sky: number, block: number];
  /** Block light raised to at least this (glow item frames: `ItemFrameRenderer.getBlockLightLevel`). */
  readonly minBlockLight?: number;
}

export type EntityDrawing =
  /** Drawn as the game draws it; `missing` names what isn't drawn (for the report), if anything. */
  | { readonly kind: 'drawn'; readonly pieces: readonly EntityPiece[]; readonly missing?: readonly string[] }
  /** Drawn as a labelled placeholder box. */
  | { readonly kind: 'placeholder'; readonly pieces: readonly EntityPiece[] }
  /** The game draws nothing for it (markers, interactions, invisible armour stands without gear…). */
  | { readonly kind: 'invisible' };

/** Collects run-time images (glyphs, label textures) a drawing uses, by texture ID. */
export interface RuntimeImages {
  add(id: string, image: () => RgbaImage): void;
}

/** What a source may look at besides the entity itself. */
export interface EntityScene {
  readonly volume: BlockVolume;
  /** The block state at a volume cell; air outside the volume. */
  stateAt(x: number, y: number, z: number): BlockState;
  readonly images: RuntimeImages;
}

export interface EntitySource {
  readonly name: string;
  /** Draws one entity, or returns undefined when the source doesn't handle its ID. */
  draw(entity: Entity, scene: EntityScene): EntityDrawing | undefined;
  /**
   * The item stacks `draw` will hand the item renderer for this entity, so their run-time
   * textures (player-head skins, banner patterns) are made before drawing. Empty when none.
   */
  stacks?(entity: Entity): readonly ItemStack[];
}
