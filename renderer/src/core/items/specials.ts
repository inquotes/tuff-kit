/**
 * Special item models (`SpecialModelRenderers`, 26.3): items the game draws in code. Each is
 * drawn with the built-in geometry of its block family where there is one, in the same space the
 * game's special renderer submits it in (the model's own space; the definition's
 * `transformation` and the base model's display transform place it):
 *
 * - `chest` (`texture` → `entity/chest/<path>`, `chest_type`), closed.
 * - `shulker_box` (`texture` → `entity/shulker/<path>`), closed.
 * - `banner` (`color`, `attachment`), flag at rest, with the stack's `banner_patterns`.
 * - `head` (`kind`) and `player_head` (the stack's `profile`, skin from `prepare`).
 * - `decorated_pot` (the stack's `pot_decorations`), `conduit` (shell), `bell` (body),
 *   `copper_golem_statue` (`pose`, `texture`).
 * - `shield` (`ShieldModel`; `banner_patterns` + `base_color` over `shield_base`, else
 *   `shield_base_nopattern`), `trident` (`TridentModel`), `book` (`BookModel`, `open_angle`).
 * - `end_cube`: not drawn here (the end portal's starfield); falls back.
 */

import type { AssetSource, NbtCompound } from '../types.ts';
import type { RgbaImage } from '../atlas/png.ts';
import type { CellQuad } from '../mesh/sources.ts';
import { bakeEntityModel, type Pose, type EntityModel, type RenderType, type TexturePixels } from '../builtin/boxes.ts';
import { CHEST_MODELS, type ChestType } from '../builtin/chest.ts';
import { SHULKER_BOX_MODEL } from '../builtin/shulker.ts';
import { bannerModel, BANNER_BASE_TEXTURE, compositeFlag, flagModel, patternTexture, readBannerLayers, type BannerLayer, type PatternAssets } from '../builtin/banner.ts';
import { DYES, dyeOf, type DyeName } from '../builtin/bannerDyes.ts';
import { DRAGON_HEAD_MODEL, humanoidHeadModel, MOB_HEAD_MODEL, PIGLIN_HEAD_MODEL, SKULL_TEXTURES, type SkullType } from '../builtin/head.ts';
import { HEAD_SHEET } from '../builtin/headSkin.ts';
import { POT_BASE_MODEL, POT_BASE_TEXTURE, POT_SIDE_MODELS, POT_SIDE_TEXTURE, POT_SIDES, potSherds, sherdPattern } from '../builtin/pot.ts';
import { CONDUIT_SHELL_MODEL, CONDUIT_TEXTURE } from '../builtin/conduit.ts';
import { BELL_BODY_MODEL, BELL_TEXTURE } from '../builtin/bell.ts';
import { STATUE_MODELS, statuePoseOf } from '../builtin/statue.ts';
import { BOOK_TEXTURE, bookModel } from '../builtin/book.ts';
import { component, isCompound, type ItemStack } from './stack.ts';

/** What a special model needs from the renderer around it. */
export interface SpecialDeps {
  readonly assets: AssetSource;
  readonly pixels: TexturePixels;
  readonly patternAsset: PatternAssets;
  /** Pot pattern ID → texture ID. */
  potPatterns(): ReadonlyMap<string, string>;
  /** A run-time image by ID, made once with `make` (undefined: couldn't be made). */
  runtime(id: string, make: () => RgbaImage | undefined): RgbaImage | undefined;
  /** The skin texture for a stack's profile (a run-time ID), as `prepare` settled it. */
  skinFor(profile: NbtCompound | string | undefined): string | undefined;
}

/** One special model resolved for a stack: how it looks (cache key), what it draws with, how to bake it. */
export interface SpecialDraw {
  readonly key: string;
  /** Asset texture IDs. */
  readonly textures: readonly string[];
  /** Run-time texture IDs (their images are in `SpecialDeps.runtime`). */
  readonly runtimeTextures: readonly string[];
  bake(pose: Pose): CellQuad[];
}

function strip(id: unknown): string {
  return typeof id !== 'string' ? '' : id.startsWith('minecraft:') ? id.slice(10) : id;
}

function split(id: string): [string, string] {
  const colon = id.indexOf(':');
  return colon < 0 ? ['minecraft', id] : [id.slice(0, colon), id.slice(colon + 1)];
}

function simple(key: string, model: EntityModel, texture: string, renderType: RenderType, deps: SpecialDeps): SpecialDraw {
  return {
    key,
    textures: [texture],
    runtimeTextures: [],
    bake: (pose) => bakeEntityModel(model, pose, { texture, renderType, pixels: deps.pixels.get(texture) }),
  };
}

// ---------------------------------------------------------------------------
// Shield and trident
// ---------------------------------------------------------------------------

/** `ShieldModel.createLayer`: plate and handle, 64×64. */
export const SHIELD_MODEL: EntityModel = {
  sheet: [64, 64],
  parts: [
    { boxes: [{ uv: [0, 0], from: [-6, -11, -2], size: [12, 22, 1] }] },
    { boxes: [{ uv: [26, 0], from: [-1, -3, -1], size: [2, 6, 6] }] },
  ],
};

/** `TridentModel.createLayer`, 32×32. */
export const TRIDENT_MODEL: EntityModel = {
  sheet: [32, 32],
  parts: [
    { boxes: [{ uv: [0, 6], from: [-0.5, 2, -0.5], size: [1, 25, 1] }] },
    { boxes: [{ uv: [4, 0], from: [-1.5, 0, -0.5], size: [3, 2, 1] }] },
    { boxes: [{ uv: [4, 3], from: [-2.5, -3, -0.5], size: [1, 4, 1] }] },
    { boxes: [{ uv: [0, 0], from: [-0.5, -4, -0.5], size: [1, 4, 1] }] },
    { boxes: [{ uv: [4, 3], from: [1.5, -3, -0.5], size: [1, 4, 1], mirror: true }] },
  ],
};

export const SHIELD_NO_PATTERN_TEXTURE = 'minecraft:entity/shield/shield_base_nopattern';
const SHIELD_BASE_TEXTURE = 'minecraft:entity/shield/shield_base';
const SHIELD_PATTERN_BASE = 'minecraft:entity/shield/base';
const TRIDENT_TEXTURE = 'minecraft:entity/trident/trident';

/** A stack's banner pattern layers (26.x list, or the legacy layout `stack.ts` keeps). */
export function stackBannerLayers(stack: ItemStack, assetOf: PatternAssets): BannerLayer[] {
  const value = component(stack, 'banner_patterns');
  if (Array.isArray(value)) return readBannerLayers({ patterns: value }, assetOf);
  if (isCompound(value) && Array.isArray(value['legacy'])) return readBannerLayers({ Patterns: value['legacy'] }, assetOf);
  return [];
}

function shieldPatternTexture(asset: string): string {
  const [ns, path] = split(asset);
  return `${ns}:entity/shield/${path}`;
}

function layersKey(layers: readonly BannerLayer[]): string {
  return layers.map((l) => `${l.asset.replace(':', '.')}.${l.color}`).join('/');
}

function composite(deps: SpecialDeps, under: string, base: [string, DyeName] | undefined, layers: readonly BannerLayer[], patternOf: (asset: string) => string): RgbaImage | undefined {
  const image = deps.pixels.get(under);
  if (image === undefined) return undefined;
  const stack: [RgbaImage, number][] = [];
  if (base !== undefined) {
    const b = deps.pixels.get(base[0]);
    if (b !== undefined) stack.push([b, DYES[base[1]].diffuse]);
  }
  for (const layer of layers) {
    const p = deps.pixels.get(patternOf(layer.asset));
    if (p !== undefined) stack.push([p, DYES[layer.color].diffuse]);
  }
  return compositeFlag(image, stack);
}

// ---------------------------------------------------------------------------
// Heads
// ---------------------------------------------------------------------------

function headModel(type: Exclude<SkullType, 'player'>): EntityModel {
  switch (type) {
    case 'zombie':
      return humanoidHeadModel([64, 64]);
    case 'piglin':
      return PIGLIN_HEAD_MODEL;
    case 'dragon':
      return DRAGON_HEAD_MODEL;
    default:
      return MOB_HEAD_MODEL;
  }
}

const PLAYER_HEAD_MODEL = humanoidHeadModel(HEAD_SHEET);

// ---------------------------------------------------------------------------
// The dispatcher
// ---------------------------------------------------------------------------

/** Resolves a special model for a stack; undefined when it isn't drawn (unknown type, `end_cube`, missing data). */
export function resolveSpecial(json: Readonly<Record<string, unknown>>, stack: ItemStack, deps: SpecialDeps): SpecialDraw | undefined {
  const type = strip(json['type']);
  switch (type) {
    case 'chest': {
      const [ns, path] = split(typeof json['texture'] === 'string' ? json['texture'] : 'minecraft:normal');
      const chestType = (['single', 'left', 'right'].includes(String(json['chest_type'])) ? json['chest_type'] : 'single') as ChestType;
      const texture = `${ns}:entity/chest/${path}`;
      return simple(`chest|${texture}|${chestType}`, CHEST_MODELS[chestType], texture, 'cutout-cull', deps);
    }
    case 'shulker_box': {
      const [ns, path] = split(typeof json['texture'] === 'string' ? json['texture'] : 'minecraft:shulker');
      const texture = `${ns}:entity/shulker/${path}`;
      return simple(`shulker|${texture}`, SHULKER_BOX_MODEL, texture, 'cutout', deps);
    }
    case 'conduit':
      return simple('conduit', CONDUIT_SHELL_MODEL, CONDUIT_TEXTURE, 'solid', deps);
    case 'bell':
      return simple('bell', BELL_BODY_MODEL, BELL_TEXTURE, 'solid', deps);
    case 'book': {
      const angle = typeof json['open_angle'] === 'number' ? json['open_angle'] * (Math.PI / 180) : 0;
      return simple(`book|${angle}`, bookModel({ openness: angle, pageFlip1: 0, pageFlip2: 0 }), BOOK_TEXTURE, 'solid', deps);
    }
    case 'trident':
      return simple('trident', TRIDENT_MODEL, TRIDENT_TEXTURE, 'solid', deps);
    case 'copper_golem_statue': {
      const raw = typeof json['texture'] === 'string' ? json['texture'] : 'minecraft:textures/entity/copper_golem/copper_golem.png';
      const [ns, path] = split(raw);
      const texture = `${ns}:${path.replace(/^textures\//, '').replace(/\.png$/, '')}`;
      const pose = statuePoseOf(typeof json['pose'] === 'string' ? json['pose'] : undefined);
      return simple(`statue|${texture}|${pose}`, STATUE_MODELS[pose], texture, 'cutout', deps);
    }
    case 'head': {
      const kind = strip(json['kind']) as SkullType;
      if (kind === 'player' || !(kind in SKULL_TEXTURES)) return undefined;
      let texture = SKULL_TEXTURES[kind];
      if (typeof json['texture'] === 'string') {
        const [ns, path] = split(json['texture']);
        texture = `${ns}:entity/${path}`;
      }
      return simple(`head|${kind}|${texture}`, headModel(kind), texture, 'cutout', deps);
    }
    case 'player_head': {
      const profile = component(stack, 'profile');
      const texture = deps.skinFor(typeof profile === 'string' || isCompound(profile) ? profile : undefined);
      if (texture === undefined) return undefined;
      return {
        key: `player_head|${texture}`,
        textures: [],
        runtimeTextures: [texture],
        bake: (pose) => bakeEntityModel(PLAYER_HEAD_MODEL, pose, { texture, renderType: 'cutout', pixels: deps.runtime(texture, () => undefined) }),
      };
    }
    case 'banner': {
      const color = dyeOf(json['color']) ?? 'white';
      const standing = strip(json['attachment']) !== 'wall';
      const layers = stackBannerLayers(stack, deps.patternAsset);
      const id = `tuff-kit:item-banner/${color}/${layersKey(layers)}`;
      const image = deps.runtime(id, () => composite(deps, BANNER_BASE_TEXTURE, ['minecraft:entity/banner/base', color], layers, patternTexture));
      return {
        key: `banner|${id}|${standing}`,
        textures: [BANNER_BASE_TEXTURE],
        runtimeTextures: image === undefined ? [] : [id],
        bake(pose) {
          const out = bakeEntityModel(bannerModel(standing), pose, { texture: BANNER_BASE_TEXTURE, renderType: 'solid' });
          out.push(...bakeEntityModel(flagModel(standing), pose, { texture: image === undefined ? BANNER_BASE_TEXTURE : id, renderType: 'solid' }));
          return out;
        },
      };
    }
    case 'shield': {
      const layers = stackBannerLayers(stack, deps.patternAsset);
      const base = dyeOf(component(stack, 'base_color'));
      if (layers.length === 0 && base === undefined) return simple('shield', SHIELD_MODEL, SHIELD_NO_PATTERN_TEXTURE, 'solid', deps);
      const color = base ?? 'white';
      const id = `tuff-kit:shield/${color}/${layersKey(layers)}`;
      const image = deps.runtime(id, () => composite(deps, SHIELD_BASE_TEXTURE, [SHIELD_PATTERN_BASE, color], layers, shieldPatternTexture));
      if (image === undefined) return simple('shield', SHIELD_MODEL, SHIELD_NO_PATTERN_TEXTURE, 'solid', deps);
      return {
        key: `shield|${id}`,
        textures: [],
        runtimeTextures: [id],
        bake: (pose) => bakeEntityModel(SHIELD_MODEL, pose, { texture: id, renderType: 'solid' }),
      };
    }
    case 'decorated_pot': {
      const sherds = potSherds({ sherds: component(stack, 'pot_decorations') ?? [] });
      const table = deps.potPatterns();
      const sides = POT_SIDES.map((side) => table.get(sherdPattern(sherds[side]) ?? '') ?? POT_SIDE_TEXTURE);
      return {
        key: `pot|${sides.join('|')}`,
        textures: [POT_BASE_TEXTURE, ...new Set(sides)],
        runtimeTextures: [],
        bake(pose) {
          const out = bakeEntityModel(POT_BASE_MODEL, pose, { texture: POT_BASE_TEXTURE, renderType: 'solid' });
          POT_SIDES.forEach((side, i) => out.push(...bakeEntityModel(POT_SIDE_MODELS[side], pose, { texture: sides[i]!, renderType: 'solid' })));
          return out;
        },
      };
    }
    default:
      return undefined; // end_cube and anything unknown
  }
}

/** Debug: a stable description of a special's inputs (for the real-jar test's report). */
export function specialType(json: Readonly<Record<string, unknown>>): string {
  return strip(json['type']);
}
