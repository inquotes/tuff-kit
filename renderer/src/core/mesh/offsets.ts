/**
 * Random per-position model offsets for plants (`BlockBehaviour.offsetType`), read from the 26.3
 * game's code: which blocks have one, whether it is horizontal only (XZ) or also vertical (XYZ),
 * and the limits (`getMaxHorizontalOffset` 0.25 unless overridden, `getMaxVerticalOffset` 0.2).
 */

import { positionSeed } from '../blockstates/random.ts';

export interface BlockOffset {
  readonly vertical: boolean;
  readonly maxHorizontal: number;
  readonly maxVertical: number;
}

const XZ = ['allium', 'azure_bluet', 'bamboo', 'bamboo_sapling', 'blue_orchid', 'closed_eyeblossom', 'cornflower',
  'crimson_roots', 'dandelion', 'golden_dandelion', 'hanging_roots', 'large_fern', 'lilac', 'lily_of_the_valley',
  'mangrove_propagule', 'nether_sprouts', 'open_eyeblossom', 'orange_tulip', 'oxeye_daisy', 'peony', 'pink_tulip',
  'pitcher_plant', 'poppy', 'red_tulip', 'rose_bush', 'sunflower', 'tall_grass', 'tall_seagrass', 'torchflower',
  'warped_roots', 'white_tulip', 'wither_rose'];
const XYZ = ['fern', 'short_dry_grass', 'short_grass', 'tall_dry_grass'];

const OFFSETS = new Map<string, BlockOffset>();
for (const name of XZ) OFFSETS.set(`minecraft:${name}`, { vertical: false, maxHorizontal: 0.25, maxVertical: 0.2 });
for (const name of XYZ) OFFSETS.set(`minecraft:${name}`, { vertical: true, maxHorizontal: 0.25, maxVertical: 0.2 });
// Speleothems keep within their base column (SpeleothemBlock: 2/16).
for (const name of ['pointed_dripstone', 'sulfur_spike']) OFFSETS.set(`minecraft:${name}`, { vertical: false, maxHorizontal: 0.125, maxVertical: 0.2 });
OFFSETS.set('minecraft:small_dripleaf', { vertical: true, maxHorizontal: 0.25, maxVertical: 0.1 });

export function offsetOf(name: string): BlockOffset | undefined {
  return OFFSETS.get(name);
}

/**
 * The offset of a block at Schematic position (x, y, z), written to `out[0..2]` in blocks
 * (`BlockState.getOffset`). Only x and z feed the seed, so both halves of a tall plant agree.
 */
export function blockOffset(offset: BlockOffset, x: number, z: number, out: Float32Array | number[]): void {
  // Bits 0–11 of `Mth.getSeed(x, 0, z)`; positionSeed keeps its low 48 bits.
  const seed = positionSeed(x, 0, z);
  const low = seed % 4096;
  const h = offset.maxHorizontal;
  out[0] = clamp(((low & 15) / 15 - 0.5) * 0.5, -h, h);
  out[1] = offset.vertical ? (((low >> 4) & 15) / 15 - 1) * offset.maxVertical : 0;
  out[2] = clamp((((low >> 8) & 15) / 15 - 0.5) * 0.5, -h, h);
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
