import { describe, expect, it } from 'vitest';
import { familyId, familyOf, familyTrace, shapedBase, type NamingContext } from './families.ts';

const BLOCKS = [
  'stone', 'stone_stairs', 'stone_slab', 'stone_button', 'stone_bricks', 'stone_brick_stairs', 'stone_brick_slab',
  'stone_brick_wall', 'mossy_stone_bricks', 'cracked_stone_bricks', 'chiseled_stone_bricks', 'smooth_stone',
  'smooth_stone_slab', 'infested_stone', 'cobblestone', 'cobblestone_stairs', 'cobblestone_wall', 'mossy_cobblestone',
  'mossy_cobblestone_slab', 'diorite', 'polished_diorite', 'polished_diorite_slab', 'deepslate', 'cobbled_deepslate',
  'polished_deepslate', 'deepslate_bricks', 'cracked_deepslate_tiles', 'deepslate_tiles', 'deepslate_tile_wall',
  'deepslate_iron_ore', 'iron_ore', 'tuff', 'polished_tuff', 'tuff_bricks', 'chiseled_tuff_bricks',
  'spruce_planks', 'spruce_log', 'stripped_spruce_log', 'spruce_wood', 'stripped_spruce_wood', 'spruce_stairs',
  'spruce_slab', 'spruce_fence', 'spruce_fence_gate', 'spruce_door', 'spruce_trapdoor', 'spruce_sign',
  'spruce_wall_sign', 'spruce_hanging_sign', 'spruce_button', 'spruce_pressure_plate', 'spruce_leaves',
  'spruce_sapling', 'potted_spruce_sapling', 'dark_oak_planks', 'dark_oak_log', 'oak_planks', 'oak_log',
  'crimson_planks', 'crimson_stem', 'crimson_hyphae', 'crimson_nylium', 'crimson_fungus',
  'white_concrete', 'white_concrete_powder', 'white_concrete_slab', 'white_wool', 'white_carpet', 'white_terracotta',
  'white_glazed_terracotta', 'white_stained_glass', 'white_stained_glass_pane', 'white_wall_banner', 'white_banner',
  'light_blue_wool', 'blue_wool', 'red_sandstone', 'cut_red_sandstone', 'sandstone',
  'bricks', 'brick_slab', 'nether_bricks', 'nether_brick_fence', 'red_nether_bricks', 'prismarine',
  'prismarine_bricks', 'prismarine_brick_slab', 'dark_prismarine', 'quartz_block', 'quartz_pillar', 'smooth_quartz',
  'copper_block', 'cut_copper', 'waxed_cut_copper_stairs', 'exposed_copper', 'waxed_exposed_copper_door',
  'copper_ore', 'copper_torch', 'copper_wall_torch', 'raw_copper_block', 'lightning_rod', 'oxidized_lightning_rod',
  'torch', 'wall_torch', 'poppy', 'potted_poppy', 'kelp', 'kelp_plant', 'iron_block', 'iron_bars', 'iron_door',
  'note_block', 'snow', 'snow_block',
];

const context: NamingContext = {
  blocks: new Set(BLOCKS),
  woods: ['spruce', 'dark_oak', 'oak', 'crimson'],
  overrides: { bricks: 'brick', dark_prismarine: 'dark_prismarine', note_block: 'note_block' },
};
const fam = (name: string) => familyOf(name, context);

describe('Family name rules', () => {
  it('woods take planks, logs, stripped logs, wood and every shape, but not leaves or saplings', () => {
    for (const n of ['spruce_planks', 'spruce_log', 'stripped_spruce_log', 'spruce_wood', 'stripped_spruce_wood', 'spruce_stairs',
      'spruce_slab', 'spruce_fence', 'spruce_fence_gate', 'spruce_door', 'spruce_trapdoor', 'spruce_sign', 'spruce_wall_sign',
      'spruce_hanging_sign', 'spruce_button', 'spruce_pressure_plate']) {
      expect(fam(n), n).toBe('spruce');
    }
    expect(fam('spruce_leaves')).toBe('spruce_leaves');
    expect(fam('spruce_sapling')).toBe('spruce_sapling');
    expect(fam('potted_spruce_sapling')).toBe('spruce_sapling');
    expect(fam('dark_oak_log')).toBe('dark_oak');
    expect(fam('oak_log')).toBe('oak');
  });

  it('nether woods take stems and hyphae but not nylium or fungi', () => {
    expect(fam('crimson_stem')).toBe('crimson');
    expect(fam('crimson_hyphae')).toBe('crimson');
    expect(fam('crimson_nylium')).toBe('crimson_nylium');
    expect(fam('crimson_fungus')).toBe('crimson_fungus');
  });

  it('Stone and Cobblestone are two Families', () => {
    for (const n of ['stone', 'stone_stairs', 'stone_button', 'stone_bricks', 'stone_brick_wall', 'mossy_stone_bricks',
      'cracked_stone_bricks', 'chiseled_stone_bricks', 'smooth_stone', 'smooth_stone_slab', 'infested_stone']) {
      expect(fam(n), n).toBe('stone');
    }
    for (const n of ['cobblestone', 'cobblestone_wall', 'mossy_cobblestone', 'mossy_cobblestone_slab']) expect(fam(n), n).toBe('cobblestone');
  });

  it('polished, cut, chiseled, cracked, cobbled, bricks and tiles join their material', () => {
    expect(fam('polished_diorite_slab')).toBe('diorite');
    for (const n of ['cobbled_deepslate', 'polished_deepslate', 'deepslate_bricks', 'cracked_deepslate_tiles', 'deepslate_tile_wall']) {
      expect(fam(n), n).toBe('deepslate');
    }
    for (const n of ['polished_tuff', 'tuff_bricks', 'chiseled_tuff_bricks']) expect(fam(n), n).toBe('tuff');
    expect(fam('cut_red_sandstone')).toBe('red_sandstone');
    expect(fam('quartz_pillar')).toBe('quartz');
    expect(fam('smooth_quartz')).toBe('quartz');
  });

  it('ores are each their own Family', () => {
    expect(fam('iron_ore')).toBe('iron_ore');
    expect(fam('deepslate_iron_ore')).toBe('deepslate_iron_ore');
  });

  it('dyed blocks are colour plus material', () => {
    expect(fam('white_concrete_powder')).toBe('white_concrete');
    expect(fam('white_concrete_slab')).toBe('white_concrete');
    expect(fam('white_carpet')).toBe('white_wool');
    expect(fam('white_stained_glass_pane')).toBe('white_stained_glass');
    expect(fam('white_glazed_terracotta')).toBe('white_glazed_terracotta');
    expect(fam('white_wall_banner')).toBe('white_banner');
    expect(fam('light_blue_wool')).toBe('light_blue_wool');
    expect(fam('blue_wool')).toBe('blue_wool');
    expect(fam('red_sandstone')).toBe('red_sandstone'); // a colour word, but not a dyed block
  });

  it('bricks need a block to fall back to; overrides win and carry shaped forms', () => {
    expect(fam('nether_bricks')).toBe('nether_brick');
    expect(fam('nether_brick_fence')).toBe('nether_brick');
    expect(fam('red_nether_bricks')).toBe('red_nether_brick');
    expect(fam('brick_slab')).toBe('brick');
    expect(fam('prismarine_brick_slab')).toBe('prismarine');
    expect(fam('dark_prismarine')).toBe('dark_prismarine');
    expect(familyOf('brick_slab', { ...context, overrides: { ...context.overrides, brick_slab: 'stone' } })).toBe('stone');
  });

  it('copper: one Family per oxidation stage, waxed joining its stage', () => {
    expect(fam('copper_block')).toBe('copper');
    expect(fam('waxed_cut_copper_stairs')).toBe('copper');
    expect(fam('lightning_rod')).toBe('copper');
    expect(fam('exposed_copper')).toBe('exposed_copper');
    expect(fam('waxed_exposed_copper_door')).toBe('exposed_copper');
    expect(fam('oxidized_lightning_rod')).toBe('oxidized_copper');
    expect(fam('copper_ore')).toBe('copper_ore');
    expect(fam('raw_copper_block')).toBe('raw_copper');
    expect(fam('copper_wall_torch')).toBe('copper_torch');
  });

  it('wall-mounted, potted and _plant forms join the plain block; _block drops from the id', () => {
    expect(fam('wall_torch')).toBe('torch');
    expect(fam('potted_poppy')).toBe('poppy');
    expect(fam('kelp_plant')).toBe('kelp');
    expect(fam('iron_bars')).toBe('iron');
    expect(fam('iron_door')).toBe('iron');
    expect(fam('snow_block')).toBe('snow');
    expect(fam('snow')).toBe('snow');
    expect(fam('note_block')).toBe('note_block');
    expect(fam('minecraft:stone_slab')).toBe('stone');
  });

  it('traces the reduction', () => {
    expect(familyTrace('cracked_stone_bricks', context)).toEqual({ family: 'stone', steps: ['cracked_stone_bricks', 'stone_bricks', 'stone'] });
    expect(familyId('nether_bricks')).toBe('nether_brick');
    expect(familyId('deepslate_tiles')).toBe('deepslate_tile');
    expect(familyId('quartz_block')).toBe('quartz');
  });

  it('finds the full block a shaped block is cut from', () => {
    const base = (n: string) => shapedBase(n, context, fam);
    expect(base('spruce_stairs')).toBe('spruce_planks');
    expect(base('spruce_wall_sign')).toBe('spruce_planks');
    expect(base('stone_brick_slab')).toBe('stone_bricks');
    expect(base('cobblestone_wall')).toBe('cobblestone');
    expect(base('white_carpet')).toBe('white_wool');
    expect(base('white_stained_glass_pane')).toBe('white_stained_glass');
    expect(base('white_concrete_slab')).toBe('white_concrete');
    expect(base('iron_door')).toBe('iron_block');
    expect(base('waxed_cut_copper_stairs')).toBeUndefined(); // no waxed_cut_copper block in this list
  });
});
