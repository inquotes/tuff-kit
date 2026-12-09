import { encode } from 'fast-png';

/**
 * Encodes pixels read back from WebGL (RGBA, bottom row first, premultiplied alpha)
 * as a PNG. Opaque output drops the alpha channel.
 */
export function encodeReadback(pixels: Uint8Array, width: number, height: number, transparent: boolean): Uint8Array {
  const channels = transparent ? 4 : 3;
  const out = new Uint8Array(width * height * channels);
  for (let row = 0; row < height; row++) {
    const src = (height - 1 - row) * width * 4;
    const dst = row * width * channels;
    for (let x = 0; x < width; x++) {
      const s = src + x * 4;
      const d = dst + x * channels;
      const alpha = pixels[s + 3]!;
      if (transparent) {
        const scale = alpha === 0 ? 0 : 255 / alpha;
        out[d] = Math.min(255, Math.round(pixels[s]! * scale));
        out[d + 1] = Math.min(255, Math.round(pixels[s + 1]! * scale));
        out[d + 2] = Math.min(255, Math.round(pixels[s + 2]! * scale));
        out[d + 3] = alpha;
      } else {
        out[d] = pixels[s]!;
        out[d + 1] = pixels[s + 1]!;
        out[d + 2] = pixels[s + 2]!;
      }
    }
  }
  return encode({ width, height, data: out, channels, depth: 8 });
}
