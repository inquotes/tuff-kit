/**
 * What the entity families draw with: the asset stack, block states in entity space, the item
 * renderer, decoded entity textures and the game's font. One per loaded jar; caches live here.
 */

import { readJson } from '../assets/index.ts';
import { bakeEntityModel, TexturePixels, type EntityModel, type Pose, type RenderType } from '../builtin/boxes.ts';
import { loadFont, type Font } from '../builtin/font.ts';
import type { Translations } from '../builtin/textComponent.ts';
import { createItemRenderer, type ItemRenderer } from '../items/index.ts';
import type { CellQuad, GeometrySource, SourceContext } from '../mesh/sources.ts';
import type { AssetSource } from '../types.ts';
import { EntityBlocks } from './blocks.ts';

export interface EntityKitContext extends SourceContext {
  /** The block geometry-source chain (for blocks drawn inside entities). */
  readonly sources: readonly GeometrySource[];
  /** The item renderer; made from the context when absent. */
  readonly items?: ItemRenderer;
}

export class EntityKit {
  readonly assets: AssetSource;
  readonly blocks: EntityBlocks;
  readonly items: ItemRenderer;
  readonly pixels: TexturePixels;
  private fontCache: Font | undefined;
  private lang: Record<string, string> | null | undefined;

  constructor(context: EntityKitContext) {
    this.assets = context.assets;
    this.blocks = new EntityBlocks(context.sources, context.tint, context.assets);
    this.items = context.items ?? createItemRenderer(context);
    this.pixels = new TexturePixels(context.assets);
  }

  get font(): Font {
    return (this.fontCache ??= loadFont(this.assets));
  }

  /** `en_us` translations from the asset stack. */
  readonly translations: Translations = (key) => {
    if (this.lang === undefined) {
      try {
        this.lang = (readJson(this.assets, 'assets/minecraft/lang/en_us.json') as Record<string, string> | undefined) ?? null;
      } catch {
        this.lang = null;
      }
    }
    return this.lang?.[key];
  };

  /** An entity model baked with `pose` (volume coordinates), its texture's pixels deciding solid or cutout per face. */
  model(model: EntityModel, pose: Pose, texture: string, renderType: RenderType = 'cutout', color = -1): CellQuad[] {
    return bakeEntityModel(model, pose, { texture, renderType, pixels: this.pixels.get(texture), color });
  }

  /** Whether the asset stack has a texture (`minecraft:entity/…`). */
  hasTexture(id: string): boolean {
    const colon = id.indexOf(':');
    const ns = colon < 0 ? 'minecraft' : id.slice(0, colon);
    const path = colon < 0 ? id : id.slice(colon + 1);
    return this.assets.has(`assets/${ns}/textures/${path}.png`);
  }
}
