/**
 * Banners (16 colours, standing and wall): the game's `BannerRenderer` with `BannerModel` (pole and
 * crossbar) and `BannerFlagModel` (the flag), 26.3, written from their numbers and checked
 * against the jar.
 *
 * Every part is drawn with `entity/banner/banner_base` (`Sheets.BANNER_BASE`, `entitySolid`). The
 * game then draws the flag again for the base colour (`entity/banner/base` tinted with the dye's
 * texture-diffuse colour) and once per pattern layer (at most 16, `entity/banner/<asset path>`
 * tinted likewise), each blended over the last. Blending is linear, so the same stack is
 * composited here once per distinct banner into a runtime texture
 * (`tuff-kit:banner/<colour>/<asset>.<colour>/…`) and the flag drawn with that.
 *
 * Placement: translate(½, 0, ½) · rotateY(−angle) · scale(⅔, −⅔, −⅔), where the angle is
 * `rotation` × 22.5° on the ground and `facing.toYRot()` on a wall (the wall models sit 10.5 px
 * out from the pole line, against the wall). The flag swings with world time; it is drawn at
 * phase 0, where its xRot is (−0.0125 + 0.01) · π.
 */

import type { AssetSource, BlockEntity, BlockState, BlockVolume, NbtCompound, NbtValue } from '../types.ts';
import { decodeTexture, type RgbaImage } from '../atlas/png.ts';
import { readJson } from '../assets/index.ts';
import type { CellContext, CellQuad, GeometrySource, QuadSink, SourceContext } from '../mesh/sources.ts';
import { DYES, dyeOf, type DyeName } from './bannerDyes.ts';
import { bakeEntityModel, DEGREES, horizontalYRot, Pose, type EntityModel } from './boxes.ts';

export const BANNER_BASE_TEXTURE = 'minecraft:entity/banner/banner_base';
const PATTERN_BASE_TEXTURE = 'minecraft:entity/banner/base';
const RUNTIME_PREFIX = 'tuff-kit:banner/';
const MAX_LAYERS = 16;

/** Flag xRot at animation phase 0: (−0.0125 + 0.01 · cos 0) · π. */
export const FLAG_REST_X_ROT = (-0.0125 + 0.01) * Math.PI;

/** `BannerModel.createBodyLayer`: the pole (standing only) and the crossbar. */
export function bannerModel(standing: boolean): EntityModel {
  const bar = { uv: [0, 42] as const, from: [-10, standing ? -44 : -20.5, standing ? -1 : 9.5] as const, size: [20, 2, 2] as const };
  return {
    sheet: [64, 64],
    parts: standing ? [{ boxes: [{ uv: [44, 0], from: [-1, -42, -1], size: [2, 42, 2] }] }, { boxes: [bar] }] : [{ boxes: [bar] }],
  };
}

/** `BannerFlagModel.createFlagLayer` at rest. */
export function flagModel(standing: boolean): EntityModel {
  return {
    sheet: [64, 64],
    parts: [
      {
        offset: [0, standing ? -44 : -20.5, standing ? 0 : 10.5],
        rotation: [FLAG_REST_X_ROT, 0, 0],
        boxes: [{ uv: [0, 0], from: [-10, 0, -2], size: [20, 40, 1] }],
      },
    ],
  };
}

/** The base colour and whether it is a wall banner; undefined for other blocks. */
export function bannerKind(name: string): { color: DyeName; wall: boolean } | undefined {
  const match = /^minecraft:([a-z_]+?)_(wall_)?banner$/.exec(name);
  const color = match === null ? undefined : dyeOf(match[1]);
  return color === undefined ? undefined : { color, wall: match![2] !== undefined };
}

/** The banner's transform (`BannerRenderer.modelTransformation`); undefined for a state it can't place. */
export function bannerPose(state: BlockState): Pose | undefined {
  const kind = bannerKind(state.name);
  if (kind === undefined) return undefined;
  const angle = kind.wall ? horizontalYRot(state.properties['facing']) : Number(state.properties['rotation'] ?? '0') * 22.5;
  if (angle === undefined || !Number.isFinite(angle)) return undefined;
  return Pose.IDENTITY.translate(0.5, 0, 0.5).rotateY(-angle * DEGREES).scale(2 / 3, -2 / 3, -2 / 3);
}

// ---------------------------------------------------------------------------
// Pattern layers
// ---------------------------------------------------------------------------

/** One pattern layer: the pattern's texture asset (`minecraft:creeper`) and its dye. */
export interface BannerLayer {
  readonly asset: string;
  readonly color: DyeName;
}

/** Pre-1.20.5 pattern codes (`Patterns[].Pattern`) → pattern IDs. */
const LEGACY_CODES: Readonly<Record<string, string>> = {
  b: 'base', bl: 'square_bottom_left', br: 'square_bottom_right', tl: 'square_top_left', tr: 'square_top_right',
  bs: 'stripe_bottom', ts: 'stripe_top', ls: 'stripe_left', rs: 'stripe_right', cs: 'stripe_center',
  ms: 'stripe_middle', drs: 'stripe_downright', dls: 'stripe_downleft', ss: 'small_stripes', cr: 'cross',
  sc: 'straight_cross', bt: 'triangle_bottom', tt: 'triangle_top', bts: 'triangles_bottom', tts: 'triangles_top',
  ld: 'diagonal_left', rd: 'diagonal_up_right', lud: 'diagonal_up_left', rud: 'diagonal_right', mc: 'circle',
  mr: 'rhombus', vh: 'half_vertical', hh: 'half_horizontal', vhr: 'half_vertical_right', hhb: 'half_horizontal_bottom',
  bo: 'border', cbo: 'curly_border', gra: 'gradient', gru: 'gradient_up', bri: 'bricks', glb: 'globe',
  cre: 'creeper', sku: 'skull', flo: 'flower', moj: 'mojang', pig: 'piglin',
};

function namespaced(id: string): string {
  return id.includes(':') ? id : `minecraft:${id}`;
}

/** Looks a pattern ID up in `data/<ns>/banner_pattern/` for its `asset_id`. */
export type PatternAssets = (patternId: string) => string | undefined;

/** The pattern's `asset_id` from the asset stack's data, else the pattern ID itself (true for every vanilla pattern). */
export function patternAssetsFrom(assets: AssetSource): PatternAssets {
  const cache = new Map<string, string | undefined>();
  return (patternId) => {
    if (cache.has(patternId)) return cache.get(patternId);
    const [ns, path] = patternId.split(':') as [string, string];
    let asset: string | undefined = patternId;
    try {
      const json = readJson(assets, `data/${ns}/banner_pattern/${path}.json`) as { asset_id?: unknown } | undefined;
      if (json !== undefined && typeof json.asset_id === 'string') asset = namespaced(json.asset_id);
    } catch {
      // malformed: keep the ID
    }
    cache.set(patternId, asset);
    return asset;
  };
}

function compound(value: NbtValue | undefined): NbtCompound | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !ArrayBuffer.isView(value) ? (value as NbtCompound) : undefined;
}

/**
 * The pattern layers of a banner block entity, in drawing order, at most 16: 26.x
 * `patterns: [{pattern: "minecraft:creeper" | {asset_id, …}, color: "red"}]`, or pre-1.20.5
 * `Patterns: [{Pattern: "cre", Color: 14}]`. Layers with an unknown pattern or colour are skipped.
 */
export function readBannerLayers(nbt: NbtCompound | undefined, assetOf: PatternAssets = (id) => id): BannerLayer[] {
  const layers: BannerLayer[] = [];
  const modern = nbt?.['patterns'];
  const legacy = nbt?.['Patterns'];
  if (Array.isArray(modern)) {
    for (const entry of modern) {
      const layer = compound(entry);
      const color = dyeOf(layer?.['color']);
      const pattern = layer?.['pattern'];
      let asset: string | undefined;
      if (typeof pattern === 'string') asset = assetOf(namespaced(pattern));
      else {
        const inline = compound(pattern)?.['asset_id'];
        if (typeof inline === 'string') asset = namespaced(inline);
      }
      if (asset !== undefined && color !== undefined) layers.push({ asset, color });
    }
  } else if (Array.isArray(legacy)) {
    for (const entry of legacy) {
      const layer = compound(entry);
      const code = layer?.['Pattern'];
      const color = dyeOf(layer?.['Color']);
      const id = typeof code === 'string' ? LEGACY_CODES[code] : undefined;
      const asset = id === undefined ? undefined : assetOf(`minecraft:${id}`);
      if (asset !== undefined && color !== undefined) layers.push({ asset, color });
    }
  }
  return layers.slice(0, MAX_LAYERS);
}

/** The runtime texture ID of a flag: one per base colour and layer stack. */
export function flagTextureId(base: DyeName, layers: readonly BannerLayer[]): string {
  return RUNTIME_PREFIX + [base, ...layers.map((l) => `${l.asset.replace(':', '.')}.${l.color}`)].join('/');
}

/** A pattern asset's texture: `minecraft:creeper` → `minecraft:entity/banner/creeper`. */
export function patternTexture(asset: string): string {
  const [ns, path] = namespaced(asset).split(':') as [string, string];
  return `${ns}:entity/banner/${path}`;
}

/**
 * Composites a flag as the game draws it: `under` (banner_base), then each `[image, colour]`
 * layer multiplied by its colour and alpha-blended over (src·a + dst·(1 − a), rounded per pass
 * like an 8-bit target). The result is opaque (the flag is `entitySolid`) at the size of `under`;
 * layers of another size are sampled nearest.
 */
export function compositeFlag(under: RgbaImage, layers: readonly (readonly [RgbaImage, number])[]): RgbaImage {
  const { width, height } = under;
  const pixels = new Uint8Array(under.pixels);
  for (const [image, color] of layers) {
    const cr = ((color >> 16) & 255) / 255;
    const cg = ((color >> 8) & 255) / 255;
    const cb = (color & 255) / 255;
    for (let y = 0; y < height; y++) {
      const sy = Math.floor((y * image.height) / height);
      for (let x = 0; x < width; x++) {
        const s = (sy * image.width + Math.floor((x * image.width) / width)) * 4;
        const a = image.pixels[s + 3]! / 255;
        if (a === 0) continue;
        const d = (y * width + x) * 4;
        pixels[d] = Math.round(image.pixels[s]! * cr * a + pixels[d]! * (1 - a));
        pixels[d + 1] = Math.round(image.pixels[s + 1]! * cg * a + pixels[d + 1]! * (1 - a));
        pixels[d + 2] = Math.round(image.pixels[s + 2]! * cb * a + pixels[d + 2]! * (1 - a));
      }
    }
  }
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  return { width, height, pixels };
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

export function bannerSource(context: Pick<SourceContext, 'assets'>): GeometrySource {
  const assetOf = patternAssetsFrom(context.assets);
  const textures = new Map<string, RgbaImage | undefined>();
  const texture = (id: string): RgbaImage | undefined => {
    if (!textures.has(id)) {
      let image: RgbaImage | undefined;
      try {
        image = decodeTexture(context.assets, id);
      } catch {
        image = undefined;
      }
      textures.set(id, image);
    }
    return textures.get(id);
  };
  /** Flags made so far: one image per ID for the source's life, so atlases can be reused by identity. */
  const flags = new Map<string, RgbaImage>();
  const flagIds = new WeakMap<BlockEntity, string>();

  const flagIdOf = (color: DyeName, blockEntity: BlockEntity | undefined): string => {
    if (blockEntity === undefined) return flagTextureId(color, []);
    let id = flagIds.get(blockEntity);
    if (id === undefined) {
      id = flagTextureId(color, readBannerLayers(blockEntity.nbt, assetOf));
      flagIds.set(blockEntity, id);
    }
    return id;
  };

  const makeFlag = (id: string, color: DyeName, layers: readonly BannerLayer[]): void => {
    if (flags.has(id)) return;
    const under = texture(BANNER_BASE_TEXTURE);
    if (under === undefined) return;
    const stack: [RgbaImage, number][] = [];
    const base = texture(PATTERN_BASE_TEXTURE);
    if (base !== undefined) stack.push([base, DYES[color].diffuse]);
    for (const layer of layers) {
      const image = texture(patternTexture(layer.asset));
      if (image !== undefined) stack.push([image, DYES[layer.color].diffuse]);
    }
    flags.set(id, compositeFlag(under, stack));
  };

  return {
    name: 'banner',
    resolve(state) {
      const kind = bannerKind(state.name);
      const pose = bannerPose(state);
      if (kind === undefined || pose === undefined) return undefined;
      const standing = !kind.wall;
      const pole = bakeEntityModel(bannerModel(standing), pose, { texture: BANNER_BASE_TEXTURE, renderType: 'solid' });
      /** The flag, baked per flag texture. */
      const entry = { pole, flags: new Map<string, CellQuad[]>() };
      return {
        part: {
          kind: 'cell',
          textures: [BANNER_BASE_TEXTURE],
          emit(cell: CellContext, out: QuadSink) {
            for (const quad of entry.pole) out.quad(quad);
            const id = flagIdOf(kind.color, cell.blockEntity);
            if (!flags.has(id)) return; // not prepared: no texture to draw with
            let quads = entry.flags.get(id);
            if (quads === undefined) {
              quads = bakeEntityModel(flagModel(standing), pose, { texture: id, renderType: 'solid' });
              entry.flags.set(id, quads);
            }
            for (const quad of quads) out.quad(quad);
          },
        },
      };
    },
    prepare(volume: BlockVolume) {
      const used = new Map<string, RgbaImage>();
      const add = (id: string, color: DyeName, layers: () => readonly BannerLayer[]) => {
        if (!flags.has(id)) makeFlag(id, color, layers());
        const image = flags.get(id);
        if (image !== undefined) used.set(id, image);
      };
      // Plain flags for every banner state (cells without a block entity), then each stack.
      for (const state of volume.states) {
        const kind = bannerKind(state.name);
        if (kind !== undefined) add(flagTextureId(kind.color, []), kind.color, () => []);
      }
      for (const [index, blockEntity] of volume.blockEntities) {
        const kind = bannerKind(volume.states[volume.cells[index]!]!.name);
        if (kind === undefined) continue;
        const layers = readBannerLayers(blockEntity.nbt, assetOf);
        const id = flagTextureId(kind.color, layers);
        flagIds.set(blockEntity, id);
        add(id, kind.color, () => layers);
      }
      return used.size === 0 ? undefined : used;
    },
  };
}
