import { assetPath, readJson } from '../assets/files.ts';
import type { AssetSource } from '../types.ts';
import type { RgbaImage } from './png.ts';

export type MipmapStrategy = 'auto' | 'mean' | 'cutout' | 'strict_cutout' | 'dark_cutout';

/** The parts of a texture's `.png.mcmeta` that matter for a still atlas. */
export interface TextureMeta {
  /** First animation frame as a pixel rectangle; undefined when the texture isn't animated. */
  readonly frame: { x: number; y: number; width: number; height: number } | undefined;
  readonly mipmapStrategy: MipmapStrategy;
  readonly alphaCutoffBias: number;
}

const STRATEGIES = new Set<string>(['auto', 'mean', 'cutout', 'strict_cutout', 'dark_cutout']);

export function readTextureMeta(source: AssetSource, textureId: string, width: number, height: number): TextureMeta {
  const json = readJson(source, assetPath(textureId, 'textureMeta'));
  const root = isObject(json) ? json : {};
  const texture = isObject(root.texture) ? root.texture : {};
  const strategy = texture.mipmap_strategy;
  return {
    frame: isObject(root.animation) ? firstFrame(root.animation, width, height) : undefined,
    mipmapStrategy: typeof strategy === 'string' && STRATEGIES.has(strategy) ? (strategy as MipmapStrategy) : 'auto',
    alphaCutoffBias: typeof texture.alpha_cutoff_bias === 'number' ? texture.alpha_cutoff_bias : 0,
  };
}

/**
 * Frames are laid out left to right, then top to bottom. Without an explicit
 * size a frame is a square as wide as the narrower side, as in the game.
 */
function firstFrame(animation: Record<string, unknown>, width: number, height: number) {
  const declaredW = positiveInt(animation.width);
  const declaredH = positiveInt(animation.height);
  const side = Math.min(width, height);
  const frameW = declaredW ?? (declaredH ? width : side);
  const frameH = declaredH ?? (declaredW ? height : side);
  const columns = Math.max(1, Math.floor(width / frameW));
  const rows = Math.max(1, Math.floor(height / frameH));

  let index = 0;
  const frames = animation.frames;
  if (Array.isArray(frames) && frames.length > 0) {
    const first: unknown = frames[0];
    const candidate = isObject(first) ? first.index : first;
    if (typeof candidate === 'number' && Number.isInteger(candidate)) index = candidate;
  }
  if (index < 0 || index >= columns * rows) index = 0;
  return {
    x: (index % columns) * frameW,
    y: Math.floor(index / columns) * frameH,
    width: Math.min(frameW, width),
    height: Math.min(frameH, height),
  };
}

export function crop(image: RgbaImage, x: number, y: number, width: number, height: number): RgbaImage {
  if (x === 0 && y === 0 && width === image.width && height === image.height) return image;
  const pixels = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * image.width + x) * 4;
    pixels.set(image.pixels.subarray(from, from + width * 4), row * width * 4);
  }
  return { width, height, pixels };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}
