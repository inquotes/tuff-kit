import type { AssetSource, BlockState } from '../types.ts';
import { biomeColors, type BiomeColors } from './biome.ts';

/** Colour to multiply a tinted face by, as 0xRRGGBB, or -1 when this block doesn't tint that index. Plains biome. */
export type TintResolver = (state: BlockState, tintIndex: number) => number;

/**
 * What one tint index of a block is multiplied by in the world. `white` is the game's blank
 * layer (a constant white multiplier), reported as -1 since it changes nothing.
 */
type Tint = 'grass' | 'foliage' | 'dryFoliage' | 'water' | 'redstone' | 'stem' | 'white' | number;

// 26.3's BlockColors registrations, by tint index, with the in-world colour each one uses.
// Blocks not listed have no colour: any tintindex in their models is drawn untinted.
const TINTS: Readonly<Record<string, readonly Tint[]>> = {
  ...each(['large_fern', 'tall_grass'], ['grass']), // upper half reads the grass colour below it
  ...each(['fern', 'short_grass', 'potted_fern', 'bush'], ['grass']),
  ...each(['grass_block', 'sugar_cane'], ['grass']),
  ...each(['pink_petals', 'wildflowers'], ['white', 'grass']),
  ...each(['spruce_leaves'], [0x619961]),
  ...each(['birch_leaves'], [0x80a755]),
  ...each(['oak_leaves', 'jungle_leaves', 'acacia_leaves', 'dark_oak_leaves', 'vine', 'mangrove_leaves'], ['foliage']),
  ...each(['leaf_litter'], ['dryFoliage']),
  ...each(['water_cauldron'], ['water']),
  // The game registers these with white for block models; their fluid is drawn with the water
  // colour. Neither has a tinted model face, so here they give the fluid colour (see below).
  ...each(['water', 'bubble_column'], ['water']),
  ...each(['redstone_wire'], ['redstone']),
  ...each(['attached_melon_stem', 'attached_pumpkin_stem'], [0xe0c71c]),
  ...each(['melon_stem', 'pumpkin_stem'], ['stem']),
  ...each(['lily_pad'], [0x208030]), // 0x71c35c is the item colour; placed pads use this one
};

/**
 * Resolves tint colours for the plains biome (or `biome`, which must exist in the source's data).
 * Water surfaces, including waterlogged blocks and bubble columns, take the water colour: ask
 * for `minecraft:water` with tint index 0.
 */
export function createTintResolver(source: AssetSource, biome = 'minecraft:plains'): TintResolver {
  const colors = biomeColors(source, biome);
  return (state, tintIndex) => {
    const tints = TINTS[state.name];
    const tint = tints?.[tintIndex];
    return tint === undefined ? -1 : resolve(tint, state, colors);
  };
}

function resolve(tint: Tint, state: BlockState, colors: BiomeColors): number {
  switch (tint) {
    case 'grass':
      return colors.grass;
    case 'foliage':
      return colors.foliage;
    case 'dryFoliage':
      return colors.dryFoliage;
    case 'water':
      return colors.water;
    case 'white':
      return -1;
    case 'redstone':
      return redstoneColor(intProperty(state, 'power'));
    case 'stem':
      return stemColor(intProperty(state, 'age'));
    default:
      return tint;
  }
}

/** Redstone dust by power 0–15, computed in 32-bit floats as the game builds its table. */
export function redstoneColor(power: number): number {
  const p = Math.min(15, Math.max(0, power));
  const f = Math.fround(p / 15);
  const r = Math.fround(Math.fround(f * Math.fround(0.6)) + (f > 0 ? Math.fround(0.4) : Math.fround(0.3)));
  const g = clamp01(Math.fround(Math.fround(Math.fround(f * f) * Math.fround(0.7)) - 0.5));
  const b = clamp01(Math.fround(Math.fround(Math.fround(f * f) * Math.fround(0.6)) - Math.fround(0.7)));
  return (channel(r) << 16) | (channel(g) << 8) | channel(b);
}

/** Melon and pumpkin stems by age 0–7. */
export function stemColor(age: number): number {
  const a = Math.min(7, Math.max(0, age));
  return ((a * 32) << 16) | ((255 - a * 8) << 8) | (a * 4);
}

function channel(v: number): number {
  return Math.floor(Math.fround(v * 255));
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function intProperty(state: BlockState, name: string): number {
  const value = Number.parseInt(state.properties[name] ?? '0', 10);
  return Number.isFinite(value) ? value : 0;
}

function each(ids: readonly string[], tints: readonly Tint[]): Record<string, readonly Tint[]> {
  return Object.fromEntries(ids.map((id) => [`minecraft:${id}`, tints]));
}
