/**
 * What the fluid renderer asks of a neighbouring block, beyond its fluid and its face shapes
 * (those come from the mesher's side coverage):
 *
 * - `SOLID`: the legacy `BlockState.isSolid()` (`BlockStateBase.calculateSolid`): forced on or
 *   off by the block's properties, else a non-empty collision shape whose bounding box averages
 *   at least 0.7291666 per axis or is at least one block tall. A neighbour that is not solid and
 *   holds no fluid pulls a corner of the surface down to 0; a solid one is left out.
 * - `OVERLAY`: a `HalfTransparentBlock` or `LeavesBlock`, against which water sides use
 *   `water_overlay`.
 * - `BLOCKS_FLOW`: in the `blocks_fluid_flow` tag (read from the game's data at run time).
 * - `ICE`: an `IceBlock` (ice, frosted ice), never a solid face for falling fluid.
 *
 * Collision shapes live in Java code, so the bounding box is taken from the block's model, and
 * the force/no-collision lists below were read from the 26.3 jar's `Blocks` class.
 */

import type { BlockModels } from '../blockstates/BlockModelResolver.ts';
import { apply } from '../mesh/matrix.ts';
import { placementMatrix } from '../mesh/rotation.ts';
import type { BlockState } from '../types.ts';

export const SOLID = 1;
export const OVERLAY = 2;
export const BLOCKS_FLOW = 4;
export const ICE = 8;

/** `Properties.forceSolidOn()` in 26.3's `Blocks` (some via a copied base block). */
const FORCE_SOLID_ON = new Set([
  'cobweb', 'moving_piston', 'cake', 'turtle_egg', 'dried_ghast', 'conduit', 'bamboo_sapling', 'bamboo', 'bell',
  'amethyst_cluster', 'sculk_vein', 'pointed_dripstone', 'sulfur_spike',
]);
const FORCE_SOLID_ON_PATTERN = /(_sign|_pressure_plate|_fence|_fence_gate|_lantern|^lantern|_chain)$|^dead_\w+_coral/;

/** `Properties.forceSolidOff()`. */
const FORCE_SOLID_OFF = new Set(['ladder', 'snow', 'end_rod', 'chorus_plant', 'chorus_flower', 'azalea', 'flowering_azalea', 'big_dripleaf']);

/** `Properties.noCollision()` (blockstate names), besides the patterns below. */
const NO_COLLISION = new Set([
  'air', 'cave_air', 'void_air', 'structure_void', 'light', 'water', 'lava', 'bubble_column', 'end_portal', 'end_gateway',
  'nether_portal', 'fire', 'soul_fire', 'allium', 'azure_bluet', 'blue_orchid', 'cornflower', 'dandelion', 'golden_dandelion',
  'lily_of_the_valley', 'oxeye_daisy', 'poppy', 'torchflower', 'wither_rose', 'closed_eyeblossom', 'open_eyeblossom', 'lilac',
  'peony', 'rose_bush', 'sunflower', 'pitcher_plant', 'pitcher_crop', 'torchflower_crop', 'wheat', 'carrots', 'potatoes',
  'beetroots', 'melon_stem', 'pumpkin_stem', 'attached_melon_stem', 'attached_pumpkin_stem', 'sweet_berry_bush', 'nether_wart',
  'brown_mushroom', 'red_mushroom', 'crimson_fungus', 'warped_fungus', 'crimson_roots', 'warped_roots', 'nether_sprouts',
  'hanging_roots', 'short_grass', 'tall_grass', 'fern', 'large_fern', 'dead_bush', 'bush', 'firefly_bush', 'short_dry_grass',
  'tall_dry_grass', 'red_shrub', 'cactus_flower', 'leaf_litter', 'pink_petals', 'wildflowers', 'seagrass', 'tall_seagrass',
  'kelp', 'kelp_plant', 'sugar_cane', 'vine', 'glow_lichen', 'sculk_vein', 'resin_clump', 'cave_vines', 'cave_vines_plant',
  'weeping_vines', 'weeping_vines_plant', 'twisting_vines', 'twisting_vines_plant', 'pale_hanging_moss', 'spore_blossom',
  'small_dripleaf', 'big_dripleaf_stem', 'mangrove_propagule', 'frogspawn', 'rail', 'powered_rail', 'detector_rail',
  'activator_rail', 'redstone_wire', 'lever', 'tripwire', 'tripwire_hook', 'scaffolding',
]);
const NO_COLLISION_PATTERN = /(_button|_sapling|_tulip|_torch|^torch|_coral|_coral_fan|_coral_wall_fan|_banner)$/;

/** Built-in blocks with no JSON geometry whose collision box makes them solid (chests: 14/16, shulker boxes, pots). */
const SOLID_WITHOUT_MODEL = /(chest|shulker_box|decorated_pot)$/;

const OVERLAY_NAMES = new Set(['glass', 'tinted_glass', 'ice', 'frosted_ice', 'blue_ice', 'slime_block', 'honey_block']);
const OVERLAY_PATTERN = /(_stained_glass|_leaves|copper_grate)$/;

/** Facts about one block state, as flags. */
export function blockFacts(state: BlockState, models: BlockModels, blocksFlow: ReadonlySet<string>): number {
  let flags = 0;
  if (blocksFlow.has(state.name)) flags |= BLOCKS_FLOW;
  if (!state.name.startsWith('minecraft:')) return flags | (models.kind === 'unknown' || isSolidShape(models) ? SOLID : 0);
  const path = state.name.slice('minecraft:'.length);
  if (OVERLAY_NAMES.has(path) || OVERLAY_PATTERN.test(path)) flags |= OVERLAY;
  if (path === 'ice' || path === 'frosted_ice') flags |= ICE;
  if (isSolid(path, models)) flags |= SOLID;
  return flags;
}

function isSolid(path: string, models: BlockModels): boolean {
  if (FORCE_SOLID_ON.has(path) || FORCE_SOLID_ON_PATTERN.test(path)) return true;
  if (FORCE_SOLID_OFF.has(path)) return false;
  if (NO_COLLISION.has(path) || NO_COLLISION_PATTERN.test(path)) return false;
  if (models.kind === 'unknown') return true;
  const bounds = modelBounds(models);
  if (bounds === undefined) return SOLID_WITHOUT_MODEL.test(path);
  return solidBounds(bounds);
}

function isSolidShape(models: BlockModels): boolean {
  const bounds = modelBounds(models);
  return bounds !== undefined && solidBounds(bounds);
}

/** `calculateSolid`'s size test: mean edge ≥ 0.7291666 or height ≥ 1. */
export function solidBounds(b: readonly number[]): boolean {
  const sx = b[3]! - b[0]!;
  const sy = b[4]! - b[1]!;
  const sz = b[5]! - b[2]!;
  return (sx + sy + sz) / 3 >= 0.7291666666666666 || sy >= 1;
}

/**
 * The box around every element of the first alternative of each part, after the placement
 * rotation, in block units: `[minX, minY, minZ, maxX, maxY, maxZ]`. Undefined without elements.
 */
export function modelBounds(models: BlockModels): number[] | undefined {
  if (models.kind !== 'block') return undefined;
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const part of models.parts) {
    const { model, placement } = part[0];
    if (model.elements.length === 0) continue;
    const m = placementMatrix(placement);
    for (const element of model.elements) {
      for (let corner = 0; corner < 8; corner++) {
        const x = (corner & 1 ? element.to[0] : element.from[0]) / 16 - 0.5;
        const y = (corner & 2 ? element.to[1] : element.from[1]) / 16 - 0.5;
        const z = (corner & 4 ? element.to[2] : element.from[2]) / 16 - 0.5;
        const p = apply(m, x, y, z);
        for (let a = 0; a < 3; a++) {
          box[a] = Math.min(box[a]!, p[a]! + 0.5);
          box[a + 3] = Math.max(box[a + 3]!, p[a]! + 0.5);
        }
      }
    }
  }
  return box[0] === Infinity ? undefined : box;
}
