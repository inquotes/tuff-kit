/**
 * Which blocks hide their neighbours' faces, and which skip faces against their own kind, as
 * 26.3 decides it. Read from the game's code (`Blocks`, `BlockBehaviour.Properties`,
 * `HalfTransparentBlock`, `IronBarsBlock`, `MangroveRootsBlock`, `PowderSnowBlock`): it is not
 * in any JSON file.
 *
 * A block "occludes" unless its properties say `noOcclusion()` or `noCollision()` (which also
 * clears `canOcclude`); a block that doesn't occlude never hides a neighbour's face, whatever its
 * shape. For blocks that do occlude, the shape that hides faces is derived from the baked model
 * (see `coverage.ts`).
 */

import type { BlockState } from '../types.ts';

// Generated from the 26.3 client jar's `Blocks` class: every blockstate name whose block can't
// occlude is matched by a suffix below or listed by name. Ends-with on the path, no namespace.
export const NON_OCCLUDING_SUFFIXES: readonly string[] = [
  '_door', '_trapdoor', '_leaves', '_sapling', '_button', '_pressure_plate', '_sign', '_bed',
  '_candle', '_stained_glass', '_stained_glass_pane', '_banner', '_shulker_box', '_coral',
  '_coral_fan', '_coral_wall_fan', '_torch', '_bars', '_chain', '_grate', '_golem_statue',
  'lightning_rod', '_fungus', '_tulip', '_vines', '_vines_plant',
];

export const NON_OCCLUDING_NAMES: readonly string[] = [
  'activator_rail', 'air', 'allium', 'amethyst_cluster', 'attached_melon_stem',
  'attached_pumpkin_stem', 'azalea', 'azure_bluet', 'bamboo', 'barrier', 'beacon', 'beetroots',
  'big_dripleaf_stem', 'blue_orchid', 'brewing_stand', 'brown_mushroom', 'bubble_column', 'bush',
  'cactus_flower', 'campfire', 'candle', 'carrots', 'cauldron', 'cave_air', 'chorus_flower',
  'chorus_plant', 'closed_eyeblossom', 'cobweb', 'cocoa', 'conduit', 'copper_lantern',
  'cornflower', 'creeper_head', 'crimson_roots', 'dandelion', 'dead_bush', 'decorated_pot',
  'detector_rail', 'dragon_egg', 'dragon_head', 'dried_ghast', 'end_gateway', 'end_portal',
  'end_rod', 'exposed_copper_lantern', 'fern', 'fire', 'firefly_bush', 'flower_pot',
  'flowering_azalea', 'frogspawn', 'frosted_ice', 'glass', 'glass_pane', 'glow_lichen',
  'golden_dandelion', 'hanging_roots', 'honey_block', 'hopper', 'ice', 'kelp', 'kelp_plant',
  'ladder', 'lantern', 'large_amethyst_bud', 'large_fern', 'lava', 'lava_cauldron', 'leaf_litter',
  'lever', 'light', 'lilac', 'lily_of_the_valley', 'lily_pad', 'mangrove_propagule',
  'mangrove_roots', 'medium_amethyst_bud', 'melon_stem', 'moving_piston', 'nether_portal',
  'nether_sprouts', 'nether_wart', 'open_eyeblossom', 'oxeye_daisy', 'oxidized_copper_lantern',
  'pale_hanging_moss', 'pale_moss_carpet', 'peony', 'piglin_head', 'pink_petals', 'pitcher_crop',
  'pitcher_plant', 'player_head', 'pointed_dripstone', 'poppy', 'potatoes', 'powder_snow',
  'powder_snow_cauldron', 'powered_rail', 'pumpkin_stem', 'rail', 'red_mushroom', 'red_shrub',
  'redstone_wire', 'resin_clump', 'rose_bush', 'scaffolding', 'sculk_vein', 'sea_pickle',
  'seagrass', 'shelf_mushroom', 'short_dry_grass', 'short_grass', 'shulker_box', 'skeleton_skull',
  'slime_block', 'small_amethyst_bud', 'small_dripleaf', 'sniffer_egg', 'soul_campfire',
  'soul_fire', 'soul_lantern', 'spawner', 'spore_blossom', 'structure_void', 'sugar_cane',
  'sulfur_spike', 'sunflower', 'sweet_berry_bush', 'tall_dry_grass', 'tall_grass', 'tall_seagrass',
  'test_instance_block', 'tinted_glass', 'torch', 'torchflower', 'torchflower_crop',
  'trial_spawner', 'tripwire', 'tripwire_hook', 'turtle_egg', 'vault', 'vine', 'void_air',
  'warped_roots', 'water', 'water_cauldron', 'waxed_copper_lantern',
  'waxed_exposed_copper_lantern', 'waxed_oxidized_copper_lantern',
  'waxed_weathered_copper_lantern', 'weathered_copper_lantern', 'wheat', 'wildflowers',
  'wither_rose', 'wither_skeleton_skull', 'zombie_head',
];

const NON_OCCLUDING = new Set(NON_OCCLUDING_NAMES);

/** Whether a block of this name can hide its neighbours' faces (`BlockBehaviour.canOcclude`). */
export function canOcclude(name: string): boolean {
  if (!name.startsWith('minecraft:')) return true;
  const path = name.slice('minecraft:'.length);
  if (NON_OCCLUDING.has(path) || path.startsWith('potted_')) return false;
  for (const suffix of NON_OCCLUDING_SUFFIXES) if (path.endsWith(suffix)) return false;
  return true;
}

/** How a block skips faces against neighbours of its own kind (`Block.skipRendering` overrides). */
export type SelfCull =
  /** Never (the default `Block.skipRendering`). */
  | { readonly kind: 'none' }
  /** Against the same block, any side (`HalfTransparentBlock`: glass, stained and tinted glass, ice, slime, honey, copper grates; also powder snow). */
  | { readonly kind: 'same-block' }
  /** Panes and bars (`IronBarsBlock`). */
  | { readonly kind: 'bars' }
  /** Mangrove roots against mangrove roots, up and down only. */
  | { readonly kind: 'vertical-same-block' };

const SAME_BLOCK = new Set([
  'glass', 'tinted_glass', 'ice', 'frosted_ice', 'blue_ice', 'slime_block', 'honey_block', 'powder_snow',
]);

export function selfCullOf(name: string): SelfCull {
  if (!name.startsWith('minecraft:')) return { kind: 'none' };
  const path = name.slice('minecraft:'.length);
  if (SAME_BLOCK.has(path) || path.endsWith('_stained_glass') || /^(waxed_)?((exposed|weathered|oxidized)_)?copper_grate$/.test(path)) {
    return { kind: 'same-block' };
  }
  if (path === 'glass_pane' || path.endsWith('_stained_glass_pane') || path === 'iron_bars' || path.endsWith('copper_bars')) {
    return { kind: 'bars' };
  }
  if (path === 'mangrove_roots') return { kind: 'vertical-same-block' };
  return { kind: 'none' };
}

/** `BlockTags.BARS` in 26.3: iron bars and every copper bars. Glass panes are not in it. */
export function isInBarsTag(name: string): boolean {
  return name === 'minecraft:iron_bars' || /^minecraft:(waxed_)?((exposed|weathered|oxidized)_)?copper_bars$/.test(name);
}

/** The four horizontal connection flags of a pane or bars state, bit per direction index (north 2 … east 5). */
export function barsConnections(state: BlockState): number {
  let mask = 0;
  const p = state.properties;
  if (p['north'] === 'true') mask |= 1 << 2;
  if (p['south'] === 'true') mask |= 1 << 3;
  if (p['west'] === 'true') mask |= 1 << 4;
  if (p['east'] === 'true') mask |= 1 << 5;
  return mask;
}
