import type { BlockState } from '../types.ts';
import { DIMMING_BLOCKS, DIMMING_BRIGHT_SHADE, SOLID_BLOCKS } from './blockData.ts';

/**
 * How one block state takes part in lighting, as 26.3 defines it.
 *
 * `occlusion` packs, per side, which quarters of that side block light crossing it: 4 bits per
 * side at bit `4 × side` (sides in Direction order: down, up, north, south, west, east). Light
 * cannot cross between two cells when the two touching sides together cover all four quarters.
 * Quarters are numbered `u + 2v` on the side's two other axes, in world terms: down/up use
 * (x, z), north/south (x, y), west/east (z, y); `u`, `v` = 1 for the upper half of that axis.
 * Only blocks the game marks as using their shape for light (slabs, stairs, snow layers,
 * farmland, pistons…) have any; full cubes block light through their dampening instead.
 */
export interface BlockLight {
  /** Block light the state emits, 0–15. */
  readonly emission: number;
  /** The game's light dampening: 15 for full opaque cubes, 1 for water, leaves and the like, else 0. */
  readonly dampening: number;
  readonly occlusion: number;
  /** A full opaque cube (`isSolidRender`). Ambient occlusion treats non-solid neighbours as light-permeable. */
  readonly solid: boolean;
  /** Ambient-occlusion shade brightness of this block as a neighbour: 0.2 or 1. */
  readonly shade: number;
  /** Drawn at full brightness whatever the light (`emissiveRendering`). */
  readonly emissive: boolean;
}

/** Sides, as bit positions in face masks: the game's Direction order. */
export const DOWN = 0;
export const UP = 1;
export const NORTH = 2;
export const SOUTH = 3;
export const WEST = 4;
export const EAST = 5;

const FULL_SIDE = 0xf;

const names = (text: string): ReadonlySet<string> => new Set(text.split(/\s+/).filter(Boolean));
const SOLID = names(SOLID_BLOCKS);
const DIMMING = names(DIMMING_BLOCKS);
const BRIGHT_SHADE = names(DIMMING_BRIGHT_SHADE);
const FLUIDS = names('water lava bubble_column kelp kelp_plant seagrass tall_seagrass');
const COPPER_GRATE = /^(waxed_)?((exposed|weathered|oxidized)_)?copper_grate$/;

/** Light facts for a 26.3 block state. Blocks the game doesn't define come out as air. */
export function blockLight(state: BlockState): BlockLight {
  const id = state.name.startsWith('minecraft:') ? state.name.slice(10) : state.name;
  const props = state.properties;
  const solid = isSolid(id, props);
  const dampening = solid || id === 'tinted_glass' ? 15 : dimming(id, props);
  return {
    emission: emission(state),
    dampening,
    occlusion: solid && id !== 'snow' ? 0 : lightOcclusion(id, props),
    solid,
    shade: solid || (DIMMING.has(id) && !BRIGHT_SHADE.has(id)) ? 0.2 : 1,
    emissive: id === 'magma_block' || (id.endsWith('sculk_sensor') && props['sculk_sensor_phase'] === 'active'),
  };
}

function isSolid(id: string, props: Readonly<Record<string, string>>): boolean {
  if (SOLID.has(id)) return true;
  if (id.endsWith('_slab')) return props['type'] === 'double';
  if (id === 'snow') return props['layers'] === '8';
  if (id === 'piston' || id === 'sticky_piston') return props['extended'] === 'false';
  return false;
}

function dimming(id: string, props: Readonly<Record<string, string>>): number {
  if (COPPER_GRATE.test(id)) return 0; // lets sky light through even when waterlogged
  if (FLUIDS.has(id) || props['waterlogged'] === 'true' || DIMMING.has(id)) return 1;
  // A multiface block with no faces at all keeps the full-block shape.
  if ((id === 'resin_clump' || id === 'sculk_vein') && !SIDES.some((side) => props[side] === 'true')) return 1;
  return 0;
}

const SIDES = ['down', 'up', 'north', 'south', 'west', 'east'] as const;

// ---------------------------------------------------------------------------
// Emission
// ---------------------------------------------------------------------------

type Props = Readonly<Record<string, string>>;
type Rule = number | ((props: Props) => number);

const lit = (level: number): Rule => (p) => (p['lit'] === 'true' ? level : 0);
const int = (p: Props, key: string): number => Number.parseInt(p[key] ?? '0', 10) || 0;

const EMISSION = new Map<string, Rule>();
const set = (rule: Rule, ...ids: string[]): void => ids.forEach((id) => EMISSION.set(id, rule));

set(15, 'lava', 'fire', 'glowstone', 'jack_o_lantern', 'lava_cauldron', 'end_portal', 'beacon', 'sea_lantern');
set(15, 'end_gateway', 'conduit', 'lantern', 'shroomlight', 'ochre_froglight', 'verdant_froglight', 'pearlescent_froglight');
for (const age of ['', 'exposed_', 'weathered_', 'oxidized_']) {
  set(15, `${age}copper_lantern`, `waxed_${age}copper_lantern`);
}
set(14, 'torch', 'wall_torch', 'copper_torch', 'copper_wall_torch', 'end_rod');
set(11, 'nether_portal');
set(10, 'soul_fire', 'soul_torch', 'soul_wall_torch', 'soul_lantern', 'crying_obsidian');
set(7, 'enchanting_table', 'ender_chest');
set(6, 'sculk_catalyst');
set(5, 'amethyst_cluster');
set(4, 'large_amethyst_bud');
set(3, 'magma_block');
set(2, 'medium_amethyst_bud', 'firefly_bush');
set(1, 'brown_mushroom', 'brewing_stand', 'end_portal_frame', 'dragon_egg', 'small_amethyst_bud', 'sculk_sensor', 'calibrated_sculk_sensor');
set(lit(15), 'redstone_lamp', 'campfire');
set(lit(13), 'furnace', 'smoker', 'blast_furnace');
set(lit(10), 'soul_campfire');
set(lit(9), 'redstone_ore', 'deepslate_redstone_ore');
set(lit(7), 'redstone_torch', 'redstone_wall_torch');
const bulb: Record<string, number> = { '': 15, exposed_: 12, weathered_: 8, oxidized_: 4 };
for (const [age, level] of Object.entries(bulb)) set(lit(level), `${age}copper_bulb`, `waxed_${age}copper_bulb`);
for (const colour of ['', 'white_', 'orange_', 'magenta_', 'light_blue_', 'yellow_', 'lime_', 'pink_', 'gray_', 'light_gray_', 'cyan_', 'purple_', 'blue_', 'brown_', 'green_', 'red_', 'black_']) {
  set((p) => (p['lit'] === 'true' ? 3 * int(p, 'candles') : 0), `${colour}candle`);
  set(lit(3), `${colour}candle_cake`);
}
set((p) => int(p, 'level'), 'light');
set((p) => [0, 3, 7, 11, 15][int(p, 'charges')] ?? 0, 'respawn_anchor');
set((p) => (p['waterlogged'] === 'true' ? 3 + 3 * int(p, 'pickles') : 0), 'sea_pickle');
set((p) => (p['berries'] === 'true' ? 14 : 0), 'cave_vines', 'cave_vines_plant');
set((p) => (SIDES.some((side) => p[side] === 'true') ? 7 : 0), 'glow_lichen');
const TRIAL_SPAWNER: Record<string, number> = { active: 8, ejecting_reward: 8, waiting_for_reward_ejection: 8, waiting_for_players: 4 };
set((p) => TRIAL_SPAWNER[p['trial_spawner_state'] ?? ''] ?? 0, 'trial_spawner');
set((p) => (p['vault_state'] === 'inactive' ? 6 : 12), 'vault');

/** Block light a state emits, 0–15 (26.3's `BlockState.getLightEmission`). */
export function emission(state: BlockState): number {
  const id = state.name.startsWith('minecraft:') ? state.name.slice(10) : state.name;
  const rule = EMISSION.get(id);
  if (rule === undefined) return 0;
  return typeof rule === 'number' ? rule : rule(state.properties);
}

/** Every block id (without namespace) that can emit light in some state. */
export function emittingBlocks(): string[] {
  return [...EMISSION.keys()];
}

// ---------------------------------------------------------------------------
// Light occlusion by shape
// ---------------------------------------------------------------------------

// Shapes made of eighth-blocks, as an 8-bit octant mask: bit x + 2y + 4z (1 = upper half).
const octantsOnSide = (side: number): number => [0x33, 0xcc, 0x0f, 0xf0, 0x55, 0xaa][side]!;
const BOTTOM_HALF = 0x33;
const TOP_HALF = 0xcc;

/** Quarter masks of the six sides of an eighth-block shape. */
function octantOcclusion(octants: number): number {
  let out = 0;
  for (let side = 0; side < 6; side++) {
    let quads = 0;
    for (let o = 0; o < 8; o++) {
      if (!(octants & (1 << o)) || !(octantsOnSide(side) & (1 << o))) continue;
      const x = o & 1, y = (o >> 1) & 1, z = o >> 2;
      quads |= 1 << (side < 2 ? x + 2 * z : side < 4 ? x + 2 * y : z + 2 * y);
    }
    out |= quads << (4 * side);
  }
  return out;
}

const HORIZONTAL: Record<string, number> = { north: NORTH, south: SOUTH, west: WEST, east: EAST };
const ALL_FACING: Record<string, number> = { ...HORIZONTAL, down: DOWN, up: UP };
const LEFT_OF: Record<number, number> = { [NORTH]: WEST, [WEST]: SOUTH, [SOUTH]: EAST, [EAST]: NORTH };
const RIGHT_OF: Record<number, number> = { [NORTH]: EAST, [EAST]: SOUTH, [SOUTH]: WEST, [WEST]: NORTH };
const OPPOSITE = [UP, DOWN, SOUTH, NORTH, EAST, WEST];

function stairOctants(props: Props): number {
  const facing = HORIZONTAL[props['facing'] ?? 'north'] ?? NORTH;
  const top = props['half'] === 'top';
  const base = top ? TOP_HALF : BOTTOM_HALF;
  const step = top ? BOTTOM_HALF : TOP_HALF;
  const front = octantsOnSide(facing);
  let part: number;
  switch (props['shape']) {
    case 'inner_left':
      part = front | octantsOnSide(LEFT_OF[facing]!);
      break;
    case 'inner_right':
      part = front | octantsOnSide(RIGHT_OF[facing]!);
      break;
    case 'outer_left':
      part = front & octantsOnSide(LEFT_OF[facing]!);
      break;
    case 'outer_right':
      part = front & octantsOnSide(RIGHT_OF[facing]!);
      break;
    default:
      part = front;
  }
  return base | (step & part);
}

const side = (s: number, quads = FULL_SIDE): number => quads << (4 * s);

/**
 * Shapes of the blocks that use them for light. Partial sides that aren't whole quarters (the
 * 15/16-high top of farmland, say) count only the quarters they fully cover.
 */
function lightOcclusion(id: string, props: Props): number {
  if (id.endsWith('_stairs')) return octantOcclusion(stairOctants(props));
  if (id.endsWith('_slab')) return octantOcclusion(props['type'] === 'top' ? TOP_HALF : BOTTOM_HALF);
  if (id.endsWith('_shelf')) return side(OPPOSITE[HORIZONTAL[props['facing'] ?? 'north'] ?? NORTH]!);
  if (id === 'snow' && props['layers'] === '8') return 0xffffff;
  switch (id) {
    case 'snow':
    case 'farmland':
    case 'dirt_path':
    case 'sculk_sensor':
    case 'calibrated_sculk_sensor':
    case 'sculk_shrieker':
    case 'stonecutter':
    case 'enchanting_table':
    case 'end_portal_frame':
    case 'daylight_detector':
    case 'lectern': {
      const lowSides = id === 'snow' ? (Number(props['layers']) >= 4 ? LOWER_QUARTERS : 0) : (LOW_SIDES[id] ?? 0);
      return side(DOWN) | (lowSides ? side(NORTH, lowSides) | side(SOUTH, lowSides) | side(WEST, lowSides) | side(EAST, lowSides) : 0);
    }
    case 'piston':
    case 'sticky_piston':
      // Extended (not solid): the 12/16-deep base fills the back half.
      return octantOcclusion(octantsOnSide(OPPOSITE[ALL_FACING[props['facing'] ?? 'north'] ?? NORTH]!));
    case 'piston_head':
      return side(ALL_FACING[props['facing'] ?? 'north'] ?? NORTH);
    default:
      return 0;
  }
}

// Blocks whose sides are covered at least up to half height: the lower two quarters (v = 0).
const LOWER_QUARTERS = 0b0011;
const LOW_SIDES: Record<string, number> = {
  farmland: LOWER_QUARTERS,
  dirt_path: LOWER_QUARTERS,
  sculk_sensor: LOWER_QUARTERS,
  calibrated_sculk_sensor: LOWER_QUARTERS,
  sculk_shrieker: LOWER_QUARTERS,
  stonecutter: LOWER_QUARTERS,
  enchanting_table: LOWER_QUARTERS,
  end_portal_frame: LOWER_QUARTERS,
};
