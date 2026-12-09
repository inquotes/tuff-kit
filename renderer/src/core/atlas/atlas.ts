import type { AssetSource } from '../types.ts';
import { crop, readTextureMeta } from './meta.ts';
import { buildMipmaps, type ResolvedMipmapStrategy } from './mipmap.ts';
import { packShelves } from './pack.ts';
import { decodeTexture, type RgbaImage } from './png.ts';

/** Which render layer a texture needs: no alpha, alpha-tested, or blended. */
export type AlphaMode = 'opaque' | 'cutout' | 'translucent';

/**
 * Where a texture sits in the atlas. `u`/`v` are 0–1 texture coordinates for an
 * upload with flipY = false, so v grows downwards from the top row of `pixels`.
 * `x`/`y`/`width`/`height` are level-0 pixels; width and height are the
 * texture's own size (its first frame if animated).
 */
export interface AtlasRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly u0: number;
  readonly v0: number;
  readonly u1: number;
  readonly v1: number;
}

export interface Atlas {
  readonly width: number;
  readonly height: number;
  /** Level 0, RGBA8 sRGB, not premultiplied. Same array as `levels[0].pixels`. */
  readonly pixels: Uint8Array;
  /** Mip levels 0…n, each half the size of the one before. Upload these; don't let the GPU generate them. */
  readonly levels: readonly RgbaImage[];
  /** By texture ID exactly as passed in. Missing textures point at the shared checker tile. */
  readonly rects: ReadonlyMap<string, AtlasRect>;
  readonly alpha: ReadonlyMap<string, AlphaMode>;
  /** Texture IDs the source doesn't have (or can't decode), in request order. */
  readonly missing: readonly string[];
}

export interface AtlasOptions {
  /**
   * Number of mip levels below level 0 (default 3: a 16 px texture goes down to
   * 2 px). Each tile gets a gutter of 2^mipLevels pixels so it still has a
   * 1-pixel gutter at the smallest level.
   */
  readonly mipLevels?: number;
  /**
   * Images made at run time (banner patterns, player skins, glyphs), by texture ID. An ID found
   * here is taken from this map instead of the asset source; such images have no `.mcmeta`.
   */
  readonly images?: ReadonlyMap<string, RgbaImage>;
}

const MISSING = '\0missing';

/**
 * Packs the given textures into one atlas with per-tile mipmaps and gutters.
 * Animated textures contribute their first frame.
 */
export function buildAtlas(source: AssetSource, textureIds: Iterable<string>, options: AtlasOptions = {}): Atlas {
  const mipLevels = options.mipLevels ?? 3;
  const align = 2 ** mipLevels;
  const gutter = align;

  const tiles = new Map<string, Tile>();
  const missing: string[] = [];
  const alpha = new Map<string, AlphaMode>();
  for (const id of textureIds) {
    if (tiles.has(id) || alpha.has(id)) continue;
    const runtime = options.images?.get(id);
    const tile = runtime !== undefined ? imageTile(runtime, mipLevels) : loadTile(source, id, mipLevels);
    if (tile) {
      tiles.set(id, tile);
      alpha.set(id, tile.alpha);
    } else {
      missing.push(id);
      alpha.set(id, 'opaque');
    }
  }
  if (missing.length > 0) tiles.set(MISSING, checkerTile(mipLevels));

  const list = [...tiles.values()];
  const packed = packShelves(
    list.map((tile) => ({ width: tile.levels[0]!.width + 2 * gutter, height: tile.levels[0]!.height + 2 * gutter })),
    align,
  );
  const { width, height } = packed;

  const levels: RgbaImage[] = [];
  for (let k = 0; k <= mipLevels; k++) {
    levels.push({ width: width >> k, height: height >> k, pixels: new Uint8Array((width >> k) * (height >> k) * 4) });
  }

  const placed = new Map<Tile, AtlasRect>();
  list.forEach((tile, i) => {
    const slot = packed.positions[i]!;
    for (let k = 0; k <= mipLevels; k++) {
      blitExtruded(levels[k]!, tile.levels[k]!, (slot.x + gutter) >> k, (slot.y + gutter) >> k, gutter >> k);
    }
    const x = slot.x + gutter;
    const y = slot.y + gutter;
    const base = tile.levels[0]!;
    placed.set(tile, {
      x,
      y,
      width: tile.width,
      height: tile.height,
      u0: x / width,
      v0: y / height,
      u1: (x + base.width) / width,
      v1: (y + base.height) / height,
    });
  });

  const rects = new Map<string, AtlasRect>();
  for (const [id, tile] of tiles) if (id !== MISSING) rects.set(id, placed.get(tile)!);
  const checker = tiles.get(MISSING);
  for (const id of missing) rects.set(id, placed.get(checker!)!);

  return { width, height, pixels: levels[0]!.pixels, levels, rects, alpha, missing };
}

interface Tile {
  /** The texture's own size, before any upscaling. */
  readonly width: number;
  readonly height: number;
  readonly alpha: AlphaMode;
  readonly levels: readonly RgbaImage[];
}

function loadTile(source: AssetSource, id: string, mipLevels: number): Tile | undefined {
  let image: RgbaImage | undefined;
  try {
    image = decodeTexture(source, id);
  } catch {
    return undefined;
  }
  if (!image || image.width === 0 || image.height === 0) return undefined;
  const meta = readTextureMeta(source, id, image.width, image.height);
  if (meta.frame) image = crop(image, meta.frame.x, meta.frame.y, meta.frame.width, meta.frame.height);

  const alpha = classifyAlpha(image.pixels);
  const strategy: ResolvedMipmapStrategy =
    meta.mipmapStrategy === 'auto' ? (alpha === 'cutout' ? 'cutout' : 'mean') : meta.mipmapStrategy;
  const scaled = upscaleToMultiple(image, 2 ** mipLevels);
  return {
    width: image.width,
    height: image.height,
    alpha,
    levels: buildMipmaps(scaled, mipLevels, strategy, meta.alphaCutoffBias),
  };
}

function imageTile(image: RgbaImage, mipLevels: number): Tile | undefined {
  if (image.width === 0 || image.height === 0 || image.pixels.length !== image.width * image.height * 4) return undefined;
  const alpha = classifyAlpha(image.pixels);
  const scaled = upscaleToMultiple(image, 2 ** mipLevels);
  return { width: image.width, height: image.height, alpha, levels: buildMipmaps(scaled, mipLevels, alpha === 'cutout' ? 'cutout' : 'mean') };
}

export function classifyAlpha(pixels: Uint8Array): AlphaMode {
  let mode: AlphaMode = 'opaque';
  for (let i = 3; i < pixels.length; i += 4) {
    const a = pixels[i]!;
    if (a === 255) continue;
    if (a !== 0) return 'translucent';
    mode = 'cutout';
  }
  return mode;
}

/** Nearest-neighbour upscale by whole factors so each side divides by `multiple`. */
function upscaleToMultiple(image: RgbaImage, multiple: number): RgbaImage {
  const fx = multiple / gcd(image.width, multiple);
  const fy = multiple / gcd(image.height, multiple);
  if (fx === 1 && fy === 1) return image;
  const width = image.width * fx;
  const height = image.height * fy;
  const src = new Uint32Array(image.pixels.buffer.slice(image.pixels.byteOffset, image.pixels.byteOffset + image.pixels.byteLength));
  const dst = new Uint32Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / fy) * image.width;
    for (let x = 0; x < width; x++) dst[y * width + x] = src[row + Math.floor(x / fx)]!;
  }
  return { width, height, pixels: new Uint8Array(dst.buffer) };
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

/** Copies `tile` to (`x`, `y`) and repeats its edge pixels `gutter` pixels outwards on every side. */
function blitExtruded(target: RgbaImage, tile: RgbaImage, x: number, y: number, gutter: number): void {
  const tw = tile.width * 4;
  for (let row = -gutter; row < tile.height + gutter; row++) {
    const sy = Math.min(tile.height - 1, Math.max(0, row));
    const src = tile.pixels.subarray(sy * tw, sy * tw + tw);
    const rowStart = ((y + row) * target.width + x) * 4;
    target.pixels.set(src, rowStart);
    for (let g = 1; g <= gutter; g++) {
      target.pixels.copyWithin(rowStart - g * 4, rowStart, rowStart + 4);
      target.pixels.copyWithin(rowStart + tw + (g - 1) * 4, rowStart + tw - 4, rowStart + tw);
    }
  }
}

/** The game's missing-texture tile: 16×16, black and magenta quarters, black top left. */
function checkerTile(mipLevels: number): Tile {
  const size = 16;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const magenta = x < 8 !== y < 8;
      pixels.set(magenta ? [0xf8, 0x00, 0xf8, 0xff] : [0, 0, 0, 0xff], (y * size + x) * 4);
    }
  }
  const image = upscaleToMultiple({ width: size, height: size, pixels }, 2 ** mipLevels);
  return { width: size, height: size, alpha: 'opaque', levels: buildMipmaps(image, mipLevels, 'mean') };
}
