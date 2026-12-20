import type { Photo } from './photo.ts';
import type { BlockVolume } from './types.ts';

/** Conservative starting points for new scenes. Count placed blocks, not
 * palette entries. One decorative material alone cannot imply immersion. */
export function suggestedLocation(build: BlockVolume): Photo['landscape'] {
  const counts = new Uint32Array(build.states.length);
  for (const i of build.cells) counts[i]!++;
  let total = 0, ice = 0, clay = 0, sand = 0, marine = 0, aquatic = 0, water = 0;
  for (const [i, { name }] of build.states.entries()) {
    const n = counts[i]!;
    if (!n || /^minecraft:(air|cave_air|void_air)$/.test(name)) continue;
    total += n;
    if (/^minecraft:(ice|packed_ice|blue_ice|snow_block)$/.test(name)) ice += n;
    if (/^minecraft:([a-z_]+_)?terracotta$/.test(name)) clay += n;
    if (/^minecraft:(smooth_)?red_sand(stone)?$/.test(name)) sand += n;
    if (/prismarine|:sea_lantern$/.test(name)) marine += n;
    if (/coral|:kelp|:seagrass|:sea_pickle|:bubble_column/.test(name)) aquatic += n;
    if (/^minecraft:(water|bubble_column)$/.test(name)) water += n;
  }
  if (ice >= 16 && ice >= total * .18) return 'glacier';
  if (sand >= 8 && clay >= 8 && sand + clay >= total * .32) return 'badlands';
  if (water >= 8 && aquatic >= 4 && marine + aquatic >= total * .18) return 'ocean';
  return 'meadow';
}
