import type { BlockVolume } from './types.ts';
import type { Environment } from './environment.ts';

const groundBlock = /^minecraft:(?:(?:[a-z_]+_)?terracotta|(?:red_)?sand(?:stone)?|gravel|dirt|coarse_dirt|stone|grass_block|rooted_dirt|mud|clay|andesite|granite|snow_block|packed_ice|blue_ice|deepslate|tuff|podzol|moss_block|mycelium|netherrack|basalt|blackstone)$/;

/** Sample only the perimeter. Air, masonry, plants and overhangs end a stack.
 * Requiring broad coverage and a varied grade avoids raising ordinary foundations.
 * In the field, layer zero is immediately below the Build. */
export function groundProfile(build: BlockVolume, mode: Environment['ground']) {
  if (mode === 'level') return undefined;
  const [w, h, d] = build.size;
  const edges = new Map<number, number>();
  let supported = 0, low = h, high = 0;
  function sample(x: number, z: number) {
    const i = x + z * w;
    if (edges.has(i)) return;
    let y = 0;
    for (; y < h; y++) {
      const name = build.states[build.cells[i + y * w * d]!]!.name;
      if (groundBlock.test(name)) continue;
      if (y && /^minecraft:smooth_(?:red_)?sandstone$/.test(name)) y++;
      break;
    }
    edges.set(i, y);
    if (y) {
      supported++;
      low = Math.min(low, y);
      high = Math.max(high, y);
    }
  }
  for (let x = 0; x < w; x++) { sample(x, 0); sample(x, d - 1); }
  for (let z = 1; z < d - 1; z++) { sample(0, z); sample(w - 1, z); }
  if (!supported || (mode === 'auto' && (supported < edges.size * .6 || high === low))) return undefined;
  return {
    high,
    at(x: number, z: number) {
      const u = Math.max(0, Math.min(w - 1, x)), v = Math.max(0, Math.min(d - 1, z));
      return edges.get(u + w * v) ?? 0;
    },
  };
}

export function smooth(t: number) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

export function blendHeight(rim: number, dist: number, height: number, span = 10) {
  return Math.round(rim + (height - rim) * smooth((dist - 1) / span));
}
