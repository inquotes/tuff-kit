import { encode } from 'fast-png';
import { crop, readTextureMeta } from '../../../core/atlas/meta.ts';
import type { RgbaImage } from '../../../core/atlas/png.ts';
import { BlockModelResolver } from '../../../core/blockstates/BlockModelResolver.ts';
import { Pose, TexturePixels } from '../../../core/builtin/boxes.ts';
import { createItemRenderer } from '../../../core/items/index.ts';
import type { CellQuad } from '../../../core/mesh/sources.ts';
import { createTintResolver } from '../../../core/tint/index.ts';
import type { AssetSource } from '../../../core/types.ts';

const SIZE = 64;

/** Render the same GUI model as the item baker without opening an Electron window. */
export function iconRenderer(assets: AssetSource) {
  const renderer = createItemRenderer({ assets, resolver: new BlockModelResolver(assets), tint: createTintResolver(assets) });
  const textures = new TexturePixels(assets);
  return async (id: string) => {
    const stack = { id: 'minecraft:' + id, count: 1, components: {} };
    const { images } = await renderer.prepare([stack]);
    const { fallbacks } = renderer.inspect(stack, 'gui');
    if (fallbacks.length) throw Error(fallbacks.join(', '));
    const bounds = renderer.bounds(stack, 'gui');
    if (!bounds) throw Error('No GUI model');
    const { min, max } = bounds;
    const zoom = (SIZE - 4) / Math.max(max[0] - min[0], max[1] - min[1]);
    const cx = (min[0] + max[0]) / 2;
    const cy = (min[1] + max[1]) / 2;
    const depth = new Float32Array(SIZE * SIZE).fill(-Infinity);
    const data = new Uint8Array(SIZE * SIZE * 4);
    const frames = new Map<string, RgbaImage>();
    for (const quad of renderer.bake(stack, 'gui', Pose.IDENTITY)) {
      const id = quad.texture;
      if (!frames.has(id)) {
        const image = images.get(id) ?? textures.get(id);
        if (!image) throw Error('No texture for ' + id);
        const frame = readTextureMeta(assets, id, image.width, image.height).frame;
        frames.set(id, frame ? crop(image, frame.x, frame.y, frame.width, frame.height) : image);
      }
      drawFace(quad, frames.get(id)!, data, depth, zoom, cx, cy);
    }
    return encode({ width: SIZE, height: SIZE, data });
  };
}

/** Orthographic projection of a model quad. Invert its two edge vectors to sample UVs and depth. */
function drawFace(quad: CellQuad, image: RgbaImage, data: Uint8Array, depth: Float32Array, zoom: number, cx: number, cy: number) {
  const { positions: p, uvs, color, shade } = quad;
  const ax = p[3]! - p[0]!, ay = p[4]! - p[1]!;
  const bx = p[9]! - p[0]!, by = p[10]! - p[1]!;
  const area = ax * by - ay * bx;
  if (area < 1e-9) return;
  for (let y = 0; y < SIZE; y++) {
    const dy = cy + (SIZE / 2 - y - 0.5) / zoom - p[1]!;
    for (let x = 0; x < SIZE; x++) {
      const dx = cx + (x + 0.5 - SIZE / 2) / zoom - p[0]!;
      const a = (dx * by - dy * bx) / area;
      const b = (ax * dy - ay * dx) / area;
      if (a < 0 || b < 0 || a > 1 || b > 1) continue;
      const index = y * SIZE + x;
      const z = p[2]! + a * (p[5]! - p[2]!) + b * (p[11]! - p[2]!);
      if (z < depth[index]!) continue;
      const sample = (axis: number, size: number) => {
        const uv = (1-a-b) * uvs[axis]! + a * uvs[axis+2]! + b * uvs[axis+6]!;
        return Math.min(size-1, Math.max(0, Math.floor(uv * size)));
      };
      const offset = (sample(1, image.height) * image.width + sample(0, image.width)) * 4;
      const alpha = image.pixels[offset+3]!;
      if (!alpha) continue;
      depth[index] = z;
      for (let c = 0; c < 3; c++) {
        const tint = (color >> (16 - 8 * c)) & 255;
        data[index*4+c] = Math.round(image.pixels[offset+c]! * tint / 255 * (0.4 + 0.6 * shade / 255));
      }
      data[index*4+3] = alpha;
    }
  }
}
