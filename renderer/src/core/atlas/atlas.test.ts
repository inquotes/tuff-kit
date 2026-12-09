import { encode, type ImageData } from 'fast-png';
import { strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { memorySource } from '../assets/stack.ts';
import { buildAtlas, classifyAlpha, decodePng, type Atlas, type RgbaImage } from './index.ts';

type Rgba = readonly [number, number, number, number];

/** A width×height RGBA8 PNG where pixel (x, y) gets `colour(x, y)`. */
function png(width: number, height: number, colour: (x: number, y: number) => Rgba): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(colour(x, y), (y * width + x) * 4);
  return encode({ width, height, data, channels: 4, depth: 8 });
}

const solid = (c: Rgba) => () => c;
const RED: Rgba = [255, 0, 0, 255];
const GREEN: Rgba = [0, 255, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];

function textures(files: Record<string, Uint8Array | object>) {
  const out: Record<string, Uint8Array> = {};
  for (const [name, value] of Object.entries(files)) {
    const path = `assets/minecraft/textures/${name}`;
    out[path] = value instanceof Uint8Array ? value : strToU8(JSON.stringify(value));
  }
  return memorySource(out, 'test');
}

function pixel(image: RgbaImage, x: number, y: number): number[] {
  const i = (y * image.width + x) * 4;
  return [...image.pixels.subarray(i, i + 4)];
}

function atlasPixel(atlas: Atlas, id: string, x: number, y: number, level = 0): number[] {
  const rect = atlas.rects.get(id)!;
  return pixel(atlas.levels[level]!, (rect.x >> level) + x, (rect.y >> level) + y);
}

describe('decodePng', () => {
  it('decodes RGBA8 and RGB8', () => {
    expect(pixel(decodePng(png(2, 2, solid([1, 2, 3, 4]))), 1, 1)).toEqual([1, 2, 3, 4]);
    const rgb = encode({ width: 1, height: 1, data: new Uint8Array([9, 8, 7]), channels: 3, depth: 8 });
    expect(pixel(decodePng(rgb), 0, 0)).toEqual([9, 8, 7, 255]);
  });

  it('decodes greyscale at 1 and 8 bits, and grey + alpha', () => {
    const grey1 = encode({ width: 9, height: 1, data: new Uint8Array([0b10000000, 0b10000000]), channels: 1, depth: 1 });
    const decoded = decodePng(grey1);
    expect(pixel(decoded, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(pixel(decoded, 1, 0)).toEqual([0, 0, 0, 255]);
    expect(pixel(decoded, 8, 0)).toEqual([255, 255, 255, 255]);
    const grey8 = encode({ width: 1, height: 1, data: new Uint8Array([77]), channels: 1, depth: 8 });
    expect(pixel(decodePng(grey8), 0, 0)).toEqual([77, 77, 77, 255]);
    const greyAlpha = encode({ width: 1, height: 1, data: new Uint8Array([77, 10]), channels: 2, depth: 8 });
    expect(pixel(decodePng(greyAlpha), 0, 0)).toEqual([77, 77, 77, 10]);
  });

  it('decodes 16-bit RGBA', () => {
    const data = new Uint16Array([0xffff, 0x8000, 0x00ff, 0x1234]);
    expect(pixel(decodePng(encode({ width: 1, height: 1, data, channels: 4, depth: 16 })), 0, 0)).toEqual([255, 128, 0, 0x12]);
  });

  it('decodes palettes with transparency at sub-byte depth', () => {
    const image: ImageData = {
      width: 3,
      height: 1,
      depth: 2,
      channels: 1,
      data: new Uint8Array([0b00_01_10_00]),
      // fast-png's encoder writes tRNS correctly only when opaque entries come last.
      palette: [
        [10, 20, 30, 0],
        [70, 80, 90, 128],
        [40, 50, 60, 255],
      ],
    };
    const decoded = decodePng(encode(image));
    expect(pixel(decoded, 0, 0)).toEqual([10, 20, 30, 0]);
    expect(pixel(decoded, 1, 0)).toEqual([70, 80, 90, 128]);
    expect(pixel(decoded, 2, 0)).toEqual([40, 50, 60, 255]);
  });
});

describe('classifyAlpha', () => {
  it('tells opaque, cutout and translucent apart', () => {
    expect(classifyAlpha(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]))).toBe('opaque');
    expect(classifyAlpha(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 0]))).toBe('cutout');
    expect(classifyAlpha(new Uint8Array([1, 2, 3, 0, 4, 5, 6, 200]))).toBe('translucent');
  });
});

describe('buildAtlas', () => {
  it('uses the first frame of animated textures, honouring frames and frame size', () => {
    const strip = png(16, 48, (_, y) => [y < 16 ? RED : y < 32 ? GREEN : BLUE][0]!);
    const grid = png(16, 16, (x, y) => [Math.floor(x / 8) * 100, Math.floor(y / 4) * 50, 0, 255]);
    const source = textures({
      'block/plain_strip.png': strip,
      'block/plain_strip.png.mcmeta': { animation: {} },
      'block/ordered.png': strip,
      'block/ordered.png.mcmeta': { animation: { frametime: 2, frames: [{ index: 2, time: 5 }, 0, 1] } },
      'block/grid.png': grid,
      'block/grid.png.mcmeta': { animation: { width: 8, height: 4, frames: [3] } },
      'block/tall_still.png': strip,
      'block/tall_still.png.mcmeta': { texture: { mipmap_strategy: 'mean' } },
    });
    const atlas = buildAtlas(source, ['block/plain_strip', 'block/ordered', 'block/grid', 'block/tall_still']);
    expect(atlas.rects.get('block/plain_strip')).toMatchObject({ width: 16, height: 16 });
    expect(atlasPixel(atlas, 'block/plain_strip', 5, 15)).toEqual([...RED]);
    expect(atlasPixel(atlas, 'block/ordered', 0, 0)).toEqual([...BLUE]);
    expect(atlas.rects.get('block/grid')).toMatchObject({ width: 8, height: 4 });
    // Frame 3 of a 2-column grid of 8×4 frames is at (8, 4).
    expect(atlasPixel(atlas, 'block/grid', 0, 0)).toEqual([100, 50, 0, 255]);
    expect(atlas.rects.get('block/tall_still')).toMatchObject({ width: 16, height: 48 });
  });

  it('packs mixed sizes without overlap and with matching UVs', () => {
    const sizes: Record<string, [number, number]> = {
      a: [16, 16],
      b: [32, 32],
      c: [64, 16],
      d: [16, 16],
      e: [8, 8],
      f: [3, 5],
    };
    const files: Record<string, Uint8Array> = {};
    Object.entries(sizes).forEach(([name, [w, h]], i) => {
      files[`block/${name}.png`] = png(w, h, (x, y) => [i * 40, x, y, 255]);
    });
    const atlas = buildAtlas(textures(files), Object.keys(sizes).map((n) => `block/${n}`));
    expect(atlas.missing).toEqual([]);

    const rects = [...atlas.rects.values()];
    for (const r of rects) {
      expect(r.x % 8).toBe(0);
      expect(r.y % 8).toBe(0);
      expect(r.u0).toBeCloseTo(r.x / atlas.width);
      expect(r.v0).toBeCloseTo(r.y / atlas.height);
      expect(r.u1).toBeLessThanOrEqual(1);
      expect(r.v1).toBeLessThanOrEqual(1);
    }
    // Slots (tile + 8 px gutter on each side) must not overlap.
    const slot = (r: (typeof rects)[number]) => ({
      x0: r.x - 8,
      y0: r.y - 8,
      x1: Math.round(r.u1 * atlas.width) + 8,
      y1: Math.round(r.v1 * atlas.height) + 8,
    });
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = slot(rects[i]!);
        const b = slot(rects[j]!);
        expect(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0, JSON.stringify([a, b])).toBe(true);
      }
    }
    Object.entries(sizes).forEach(([name, [w, h]], i) => {
      const id = `block/${name}`;
      expect(atlas.rects.get(id)).toMatchObject({ width: w, height: h });
      if (name !== 'f') expect(atlasPixel(atlas, id, w - 1, h - 1)).toEqual([i * 40, w - 1, h - 1, 255]);
    });
    // 3×5 is upscaled ×8 to stay mipmappable: its rect covers 24×40 atlas pixels.
    const f = atlas.rects.get('block/f')!;
    expect(Math.round((f.u1 - f.u0) * atlas.width)).toBe(24);
    expect(Math.round((f.v1 - f.v0) * atlas.height)).toBe(40);
    expect(atlasPixel(atlas, 'block/f', 23, 39)).toEqual([5 * 40, 2, 4, 255]);
  });

  it('extrudes edges into gutters and keeps tiles apart at every mip level', () => {
    const atlas = buildAtlas(textures({ 'block/r.png': png(16, 16, solid(RED)), 'block/b.png': png(16, 16, solid(BLUE)) }), [
      'block/r',
      'block/b',
    ]);
    expect(atlas.levels.map((l) => [l.width, l.height])).toEqual([
      [atlas.width, atlas.height],
      [atlas.width / 2, atlas.height / 2],
      [atlas.width / 4, atlas.height / 4],
      [atlas.width / 8, atlas.height / 8],
    ]);
    for (const [id, colour] of [['block/r', RED], ['block/b', BLUE]] as const) {
      for (let k = 0; k <= 3; k++) {
        const g = 8 >> k;
        const size = 16 >> k;
        for (let y = -g; y < size + g; y++) {
          for (let x = -g; x < size + g; x++) expect(atlasPixel(atlas, id, x, y, k)).toEqual([...colour]);
        }
      }
    }
  });

  it('classifies alpha per texture', () => {
    const atlas = buildAtlas(
      textures({
        'block/stone.png': png(16, 16, solid(RED)),
        'block/leaves.png': png(16, 16, (x) => (x % 2 ? [0, 0, 0, 0] : GREEN)),
        'block/glass.png': png(16, 16, solid([200, 200, 255, 100])),
      }),
      ['block/stone', 'block/leaves', 'block/glass'],
    );
    expect(Object.fromEntries(atlas.alpha)).toEqual({ 'block/stone': 'opaque', 'block/leaves': 'cutout', 'block/glass': 'translucent' });
  });

  it('keeps sparse cutout textures visible in smaller mip levels', () => {
    // One opaque pixel per 2×2 block: plain averaging would give alpha 64 and fail a 0.5 alpha test.
    const sparse = png(16, 16, (x, y) => (x % 2 === 0 && y % 2 === 0 ? GREEN : [0, 0, 0, 0]));
    const atlas = buildAtlas(textures({ 'block/sparse.png': sparse }), ['block/sparse']);
    expect(atlasPixel(atlas, 'block/sparse', 3, 3, 1)[3]).toBeGreaterThanOrEqual(128);
    expect(atlasPixel(atlas, 'block/sparse', 3, 3, 1).slice(0, 3)).toEqual([0, 255, 0]);
  });

  it('substitutes the checker for missing textures and lists them', () => {
    const atlas = buildAtlas(textures({ 'block/stone.png': png(16, 16, solid(RED)) }), [
      'block/stone',
      'block/nope',
      'block/stone',
      'block/also_nope',
    ]);
    expect(atlas.missing).toEqual(['block/nope', 'block/also_nope']);
    expect(atlas.rects.get('block/nope')).toBe(atlas.rects.get('block/also_nope'));
    expect(atlas.alpha.get('block/nope')).toBe('opaque');
    expect(atlasPixel(atlas, 'block/nope', 0, 0)).toEqual([0, 0, 0, 255]);
    expect(atlasPixel(atlas, 'block/nope', 8, 0)).toEqual([0xf8, 0, 0xf8, 255]);
    expect(atlasPixel(atlas, 'block/nope', 0, 8)).toEqual([0xf8, 0, 0xf8, 255]);
    expect(atlasPixel(atlas, 'block/nope', 15, 15)).toEqual([0, 0, 0, 255]);
  });

  it('builds a 1×1 atlas level chain when asked for no mipmaps', () => {
    const atlas = buildAtlas(textures({ 'block/stone.png': png(16, 16, solid(RED)) }), ['block/stone'], { mipLevels: 0 });
    expect(atlas.levels).toHaveLength(1);
    expect(atlas.rects.get('block/stone')).toMatchObject({ x: 1, y: 1 });
  });
});
