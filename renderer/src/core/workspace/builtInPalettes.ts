import { TARGET_VERSION } from '../targetVersion.ts';
import type { Palette } from './palette.ts';

// The prefix is valid in a Brief but can't be a Workspace file slug. A local
// palette with the same short name can therefore never change an existing Build.
function builtIn(slug: string, families: string[]) {
  return Object.freeze({
    name: `builtin:${slug}`,
    title: slug.split('-').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' '),
    version: TARGET_VERSION,
    families: Object.freeze(families),
    strict: false,
  });
}

export const BUILT_IN_PALETTES = [
  builtIn('mosswood', ['dark_oak', 'spruce', 'tuff', 'cobblestone', 'moss', 'oak_leaves', 'oak', 'lantern']),
  builtIn('dune-market', ['mangrove', 'mud_brick', 'red_sandstone', 'orange_terracotta', 'acacia', 'yellow_terracotta', 'sandstone', 'white_wool']),
  builtIn('tidal-glass', ['dark_prismarine', 'warped', 'oxidized_copper', 'prismarine', 'light_blue_stained_glass', 'sea_lantern', 'quartz']),
  builtIn('ember-forge', ['blackstone', 'basalt', 'deepslate', 'nether_brick', 'red_nether_brick', 'copper', 'magma', 'shroomlight']),
  builtIn('cherry-frost', ['purpur', 'amethyst', 'cherry_leaves', 'pink_stained_glass', 'cherry', 'pale_oak', 'calcite', 'snow']),
] as const satisfies readonly Palette[];

export function builtInPalette(name: string) {
  return BUILT_IN_PALETTES.find((palette) => palette.name === name);
}
