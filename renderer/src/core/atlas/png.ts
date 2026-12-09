import { decode, type DecodedPng } from 'fast-png';
import { assetPath } from '../assets/files.ts';
import type { AssetSource } from '../types.ts';

/** 8-bit RGBA pixels, row by row from the top of the image, not premultiplied. */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

/**
 * Reads a texture (`minecraft:block/stone`, `minecraft:colormap/grass`) as RGBA.
 * Undefined when the source has no such texture.
 */
export function decodeTexture(source: AssetSource, textureId: string): RgbaImage | undefined {
  const path = assetPath(textureId, 'texture');
  const bytes = source.read(path);
  if (!bytes) return undefined;
  try {
    return decodePng(bytes);
  } catch (error) {
    throw new Error(`${source.label}: can't decode ${path} (${(error as Error).message})`);
  }
}

/** Decodes any PNG colour type and bit depth to RGBA8, applying tRNS transparency. */
export function decodePng(bytes: Uint8Array): RgbaImage {
  const png = decode(bytes);
  const { width, height } = png;
  if (png.depth === 8 && png.channels === 4 && !png.palette) {
    return { width, height, pixels: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.length) };
  }
  const out = new Uint8Array(width * height * 4);
  const sample = sampler(png);
  const maxValue = (1 << png.depth) - 1;
  const scale = (v: number) => (png.depth === 8 ? v : png.depth === 16 ? v >> 8 : Math.round((v * 255) / maxValue));
  const key = png.transparency;

  for (let y = 0, o = 0; y < height; y++) {
    for (let x = 0; x < width; x++, o += 4) {
      if (png.palette) {
        const colour = png.palette[sample(x, y, 0)] ?? [0, 0, 0, 0];
        out[o] = colour[0]!;
        out[o + 1] = colour[1]!;
        out[o + 2] = colour[2]!;
        out[o + 3] = colour[3] ?? 255;
        continue;
      }
      switch (png.channels) {
        case 1: {
          const g = sample(x, y, 0);
          out[o] = out[o + 1] = out[o + 2] = scale(g);
          out[o + 3] = key && key.length === 1 && key[0] === g ? 0 : 255;
          break;
        }
        case 2:
          out[o] = out[o + 1] = out[o + 2] = scale(sample(x, y, 0));
          out[o + 3] = scale(sample(x, y, 1));
          break;
        case 3: {
          const r = sample(x, y, 0);
          const g = sample(x, y, 1);
          const b = sample(x, y, 2);
          out[o] = scale(r);
          out[o + 1] = scale(g);
          out[o + 2] = scale(b);
          out[o + 3] = key && key.length === 3 && key[0] === r && key[1] === g && key[2] === b ? 0 : 255;
          break;
        }
        default:
          for (let c = 0; c < 4; c++) out[o + c] = scale(sample(x, y, c));
      }
    }
  }
  return { width, height, pixels: out };
}

/** Raw sample values (palette index, or a channel at the PNG's own bit depth). */
function sampler(png: DecodedPng): (x: number, y: number, channel: number) => number {
  const { data, width, channels, depth } = png;
  if (depth >= 8) return (x, y, c) => data[(y * width + x) * channels + c]!;
  // Sub-byte depths are packed, each row starting on a byte boundary.
  const rowBytes = Math.ceil((width * channels * depth) / 8);
  const mask = (1 << depth) - 1;
  return (x, y, c) => {
    const bit = (x * channels + c) * depth;
    const byte = data[y * rowBytes + (bit >> 3)]!;
    return (byte >> (8 - depth - (bit & 7))) & mask;
  };
}
