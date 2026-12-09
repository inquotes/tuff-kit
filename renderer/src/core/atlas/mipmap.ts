import type { RgbaImage } from './png.ts';

/** A texture's mipmap strategy after `auto` has been decided from its alpha. */
export type ResolvedMipmapStrategy = 'mean' | 'cutout' | 'strict_cutout' | 'dark_cutout';

const TO_LINEAR = new Float32Array(256).map((_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const SRGB_STEPS = 4095;
const TO_SRGB = new Uint8Array(SRGB_STEPS + 1).map((_, i) => {
  const l = i / SRGB_STEPS;
  return Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));
});
const encode = (linear: number) => TO_SRGB[Math.round(Math.min(1, Math.max(0, linear)) * SRGB_STEPS)]!;

/** Per-pixel sums kept in linear light so repeated halving doesn't drift. */
interface Level {
  width: number;
  height: number;
  /** Premultiplied linear RGB, alpha, and unweighted linear RGB: 7 floats per pixel. */
  data: Float32Array;
}

/**
 * Builds mip levels 0…`count` for one texture by 2×2 box filtering in linear
 * light, using only this texture's own pixels so nothing bleeds between atlas
 * tiles. Width and height must be divisible by 2^count. Cutout strategies keep
 * the share of pixels that pass a 0.5 alpha test the same at every level, so
 * leaves don't thin out with distance (an approximation of the game's own
 * `mipmap_strategy` handling).
 */
export function buildMipmaps(
  image: RgbaImage,
  count: number,
  strategy: ResolvedMipmapStrategy,
  alphaCutoffBias = 0,
): RgbaImage[] {
  const levels: RgbaImage[] = [image];
  if (count === 0) return levels;
  const cutout = strategy !== 'mean';
  const threshold = Math.min(1, Math.max(0, 0.5 - alphaCutoffBias));
  const coverage = cutout ? coverageOf(image.pixels) : 0;

  let level = toLinear(image);
  for (let k = 1; k <= count; k++) {
    level = halve(level);
    levels.push(toRgba(level, strategy, cutout ? alphaScale(level, coverage, threshold) : 1));
  }
  return levels;
}

function coverageOf(pixels: Uint8Array): number {
  let passing = 0;
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i]! >= 128) passing++;
  return passing / (pixels.length / 4);
}

/** The factor alpha is multiplied by so that the share of pixels with alpha ≥ threshold matches `target`. */
function alphaScale(level: Level, target: number, threshold: number): number {
  const pixels = level.width * level.height;
  const passing = (scale: number) => {
    let n = 0;
    for (let i = 0; i < pixels; i++) if (level.data[i * 7 + 3]! * scale >= 0.5) n++;
    return n / pixels;
  };
  // A bias below the game's 0.5 lets slightly more pixels through.
  const goal = Math.min(1, target + (0.5 - threshold));
  let lo = 0;
  let hi = 8;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    if (passing(mid) < goal) lo = mid;
    else hi = mid;
  }
  return hi;
}

function toLinear(image: RgbaImage): Level {
  const n = image.width * image.height;
  const data = new Float32Array(n * 7);
  const px = image.pixels;
  for (let i = 0; i < n; i++) {
    const a = px[i * 4 + 3]! / 255;
    const r = TO_LINEAR[px[i * 4]!]!;
    const g = TO_LINEAR[px[i * 4 + 1]!]!;
    const b = TO_LINEAR[px[i * 4 + 2]!]!;
    const o = i * 7;
    data[o] = r * a;
    data[o + 1] = g * a;
    data[o + 2] = b * a;
    data[o + 3] = a;
    data[o + 4] = r;
    data[o + 5] = g;
    data[o + 6] = b;
  }
  return { width: image.width, height: image.height, data };
}

function halve(level: Level): Level {
  const width = level.width >> 1;
  const height = level.height >> 1;
  const data = new Float32Array(width * height * 7);
  const src = level.data;
  const stride = level.width * 7;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = (2 * y * level.width + 2 * x) * 7;
      const o = (y * width + x) * 7;
      for (let c = 0; c < 7; c++) {
        data[o + c] = (src[a + c]! + src[a + 7 + c]! + src[a + stride + c]! + src[a + stride + 7 + c]!) / 4;
      }
    }
  }
  return { width, height, data };
}

function toRgba(level: Level, strategy: ResolvedMipmapStrategy, alphaScale: number): RgbaImage {
  const n = level.width * level.height;
  const pixels = new Uint8Array(n * 4);
  const d = level.data;
  for (let i = 0; i < n; i++) {
    const s = i * 7;
    const a = d[s + 3]!;
    for (let c = 0; c < 3; c++) {
      // dark_cutout keeps the premultiplied colour, so thinning foliage darkens like the game's.
      const value = strategy === 'dark_cutout' ? d[s + c]! : a > 1e-6 ? d[s + c]! / a : d[s + 4 + c]!;
      pixels[i * 4 + c] = encode(value);
    }
    const alpha = Math.min(1, a * alphaScale);
    pixels[i * 4 + 3] = strategy === 'mean' ? Math.round(a * 255) : strategy === 'strict_cutout' ? (alpha >= 0.5 ? 255 : 0) : Math.round(alpha * 255);
  }
  return { width: level.width, height: level.height, pixels };
}
