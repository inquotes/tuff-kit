/**
 * Hand-kept Family lines for the blocks the name rules in `families.ts` get wrong or can't know.
 *
 * One line per block: `'<block name without minecraft:>': '<Family id>'`. To move a block to
 * another Family, add or change its line. A key also catches every block whose name reduces
 * through it on the way to its material: `mud_bricks` carries `mud_brick_slab`, `mud_brick_stairs`
 * and `mud_brick_wall` with it, and `bamboo` carries `potted_bamboo`. To move just one shaped block,
 * name that block itself. `pnpm catalog --why <block>` shows the names a block reduces through.
 */
export const FAMILY_OVERRIDES: Readonly<Record<string, string>> = {
  // Materials the names don't spell out.
  bricks: 'brick',
  mud_bricks: 'mud_brick', // with its slab, stairs and wall; mud itself is wet dirt
  packed_mud: 'mud_brick',
  prismarine: 'prismarine', // prismarine bricks join prismarine by the rules…
  dark_prismarine: 'dark_prismarine', // …but dark prismarine is its own material
  gilded_blackstone: 'blackstone',
  petrified_oak_slab: 'oak',
  heavy_weighted_pressure_plate: 'iron',
  light_weighted_pressure_plate: 'gold',
  pointed_dripstone: 'dripstone',
  sulfur_spike: 'sulfur',
  potent_sulfur: 'sulfur',
  resin_clump: 'resin',
  amethyst_cluster: 'amethyst',
  large_amethyst_bud: 'amethyst',
  medium_amethyst_bud: 'amethyst',
  small_amethyst_bud: 'amethyst',
  frosted_ice: 'ice',
  wet_sponge: 'sponge',
  coarse_dirt: 'dirt',
  rooted_dirt: 'dirt',
  sculk_vein: 'sculk',
  jack_o_lantern: 'pumpkin',
  muddy_mangrove_roots: 'mangrove_roots',

  // One thing in several block forms.
  trapped_chest: 'chest',
  sticky_piston: 'piston',
  piston_head: 'piston',
  moving_piston: 'piston',
  water_cauldron: 'cauldron',
  lava_cauldron: 'cauldron',
  powder_snow_cauldron: 'cauldron',
  candle_cake: 'cake', // and every dyed candle cake
  glow_item_frame: 'item_frame',
  bubble_column: 'water',
  cave_air: 'air',
  void_air: 'air',
  chain_command_block: 'command_block',
  repeating_command_block: 'command_block',

  // Plants: crops and tall forms join the plant; `bamboo` the plant must not land in the bamboo wood.
  bamboo: 'bamboo_plant',
  bamboo_sapling: 'bamboo_plant',
  tall_seagrass: 'seagrass',
  large_fern: 'fern',
  tall_grass: 'short_grass',
  tall_dry_grass: 'short_dry_grass',
  torchflower_crop: 'torchflower',
  pitcher_crop: 'pitcher_plant',
  big_dripleaf_stem: 'big_dripleaf',
  potted_azalea_bush: 'azalea',
  potted_flowering_azalea_bush: 'flowering_azalea',

  // Keep `_block` in the id where dropping it would leave a meaningless word.
  note_block: 'note_block',
  command_block: 'command_block',
  structure_block: 'structure_block',
  test_block: 'test_block',
  test_instance_block: 'test_instance_block',
  grass_block: 'grass_block', // `grass` would read as the plant
};
