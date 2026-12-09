/**
 * Writes Litematica `.litematic` Schematics (format Version 7, SubVersion 1, as
 * Litematica writes for Minecraft 1.20.5 and later, 26.3 included).
 *
 * The layout matches files Litematica itself saved, tag for tag (see write.test.ts):
 * the same tags with the same tag types, empty lists of element type END, a
 * Block-state table with air at index 0, BlockStates packed at
 * max(2, ceil(log2(table size))) bits with entries straddling longs, and gzip with
 * Java's header. Output is deterministic: nothing is read from the clock.
 */
import type { Vec3 } from '../types.ts';
import { nbt, TAG_COMPOUND, TAG_DOUBLE, writeNbt, type Tagged, type TaggedCompound } from '../nbt/index.ts';
import { MAX_CELLS, SchematicError } from './litematic.ts';
import { packEntries } from './pack.ts';
import { bitsPerEntry } from './unpack.ts';

/** Litematica's format `Version` and `SubVersion` that this writes: the newest the reader supports. */
export const LITEMATIC_VERSION = 7;
export const LITEMATIC_SUB_VERSION = 1;

/** A block state to place, e.g. `{ name: 'spruce_stairs', properties: { facing: 'north', half: 'bottom' } }`. */
export interface BlockStateInput {
  /** Block ID; `minecraft:` is added when the namespace is left out. */
  readonly name: string;
  /** Property values; leave out for blocks without properties. Missing properties take the game's defaults. */
  readonly properties?: Readonly<Record<string, string>>;
}

/** A block entity: data for the block at `pos` (a chest's items, a sign's text…). */
export interface BlockEntityInput {
  /** Cell in the Region, from its minimum corner. */
  readonly pos: Vec3;
  /** Block-entity type ID (`minecraft:chest`). */
  readonly id: string;
  /** The rest of its data, typed (built with `nbt.*`). `id`, `x`, `y` and `z` are written from the fields above. */
  readonly nbt?: TaggedCompound;
}

export interface EntityInput {
  /** Position in blocks (fractional) from the Region's minimum corner. */
  readonly pos: Vec3;
  /** Entity type ID (`minecraft:armor_stand`). */
  readonly id: string;
  /** The rest of its data, typed. `id` and `Pos` are written from the fields above. */
  readonly nbt?: TaggedCompound;
}

export interface RegionInput {
  /** Unique within the Schematic. */
  readonly name: string;
  /** The Region's minimum corner in Schematic coordinates. Default [0, 0, 0]. */
  readonly origin?: Vec3;
  /** Width (x), height (y) and depth (z) in blocks, all positive. */
  readonly size: Vec3;
  /**
   * The blocks the cells refer to. Any order, duplicates and unused entries allowed:
   * the written Block-state table puts air first, then the used entries in this order.
   */
  readonly states: readonly BlockStateInput[];
  /**
   * Index into `states` for each cell, at `x + z * size[0] + y * size[0] * size[2]`
   * (the same layout as a read Region's cells). Leave out for a Region of air.
   */
  readonly cells?: ArrayLike<number>;
  readonly blockEntities?: readonly BlockEntityInput[];
  readonly entities?: readonly EntityInput[];
}

export interface SchematicInput {
  /** Shown by Litematica in game, e.g. "Cottage v001". */
  readonly name: string;
  readonly author?: string;
  readonly description?: string;
  /** Milliseconds since 1970 (UTC). Default 0. Passed in, never read from the clock, so output is deterministic. */
  readonly timeCreated?: number;
  /** Milliseconds since 1970 (UTC). Default `timeCreated`. */
  readonly timeModified?: number;
  /** Minecraft data version of the Target version (5023 for 26.3); read it with `readClientJarVersion`. */
  readonly dataVersion: number;
  readonly regions: readonly RegionInput[];
}

const AIR = 'minecraft:air';
/** Blocks Litematica doesn't count in TotalBlocks (`BlockState.isAir()`). */
const AIR_BLOCKS = new Set([AIR, 'minecraft:cave_air', 'minecraft:void_air']);
const ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;

/** Serialises a Schematic to `.litematic` bytes (gzipped NBT). Throws a `SchematicError` on invalid input. */
export function writeLitematic(input: SchematicInput): Uint8Array {
  return writeNbt(litematicTag(input), { gzip: true });
}

/** The NBT document `writeLitematic` writes, before serialising. */
export function litematicTag(input: SchematicInput): TaggedCompound {
  if (input.regions.length === 0) throw new SchematicError('Cannot write a Schematic without Regions');
  checkInt(input.dataVersion, 'dataVersion', 0);
  const timeCreated = input.timeCreated ?? 0;
  const timeModified = input.timeModified ?? timeCreated;
  checkInt(timeCreated, 'timeCreated');
  checkInt(timeModified, 'timeModified');

  const names = new Set<string>();
  const regions: [string, Tagged][] = [];
  let totalBlocks = 0;
  let totalVolume = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const region of input.regions) {
    if (names.has(region.name)) throw new SchematicError(`Two Regions are named "${region.name}"`);
    names.add(region.name);
    const written = regionTag(region);
    regions.push([region.name, written.tag]);
    totalBlocks += written.blocks;
    totalVolume += written.volume;
    const origin = region.origin ?? [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a]!, origin[a]!);
      max[a] = Math.max(max[a]!, origin[a]! + region.size[a]!);
    }
  }
  if (totalVolume > 0x7fffffff) throw new SchematicError(`The Schematic's total volume (${totalVolume}) is too large`);

  return nbt.compound([
    ['MinecraftDataVersion', nbt.int(input.dataVersion)],
    ['Version', nbt.int(LITEMATIC_VERSION)],
    ['SubVersion', nbt.int(LITEMATIC_SUB_VERSION)],
    [
      'Metadata',
      nbt.compound([
        ['Name', nbt.string(input.name)],
        ['Author', nbt.string(input.author ?? '')],
        ['Description', nbt.string(input.description ?? '')],
        ['RegionCount', nbt.int(input.regions.length)],
        ['TotalVolume', nbt.int(totalVolume)],
        ['TotalBlocks', nbt.int(totalBlocks)],
        ['TimeCreated', nbt.long(BigInt(timeCreated))],
        ['TimeModified', nbt.long(BigInt(timeModified))],
        ['EnclosingSize', vec([max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!])],
      ]),
    ],
    ['Regions', nbt.compound(regions)],
  ]);
}

function regionTag(region: RegionInput): { tag: Tagged; blocks: number; volume: number } {
  const where = `Region "${region.name}"`;
  const origin = region.origin ?? [0, 0, 0];
  for (let a = 0; a < 3; a++) {
    checkInt(origin[a]!, `${where} origin`);
    checkInt(region.size[a]!, `${where} size`, 1);
  }
  const [sx, sy, sz] = region.size;
  const volume = sx * sy * sz;
  if (volume > MAX_CELLS) throw new SchematicError(`${where} is too large to write (${region.size.join('×')} cells)`);
  const cells = region.cells;
  if (cells !== undefined && cells.length !== volume) {
    throw new SchematicError(`${where} has ${cells.length} cells, but its size ${region.size.join('×')} needs ${volume}`);
  }

  // Block-state table: air first, then each used entry once, in the order given.
  const keys = region.states.map((s, i) => stateKey(s, `${where} state ${i}`));
  const used = new Uint8Array(region.states.length);
  if (cells !== undefined) {
    for (let i = 0; i < volume; i++) {
      const c = cells[i]!;
      if (!(Number.isInteger(c) && c >= 0 && c < used.length)) {
        throw new SchematicError(`${where} cell ${i} refers to state ${c}, but there are ${used.length} states`);
      }
      used[c] = 1;
    }
  }
  const tableIndex = new Map<string, number>([[AIR, 0]]);
  const table: BlockStateInput[] = [{ name: AIR }];
  const remap = new Uint32Array(region.states.length);
  const airLike = new Uint8Array(region.states.length);
  region.states.forEach((state, i) => {
    airLike[i] = AIR_BLOCKS.has(namespaced(state.name)) ? 1 : 0;
    if (!used[i]) return;
    const key = keys[i]!;
    let at = tableIndex.get(key);
    if (at === undefined) {
      at = table.length;
      tableIndex.set(key, at);
      table.push(state);
    }
    remap[i] = at;
  });

  const packed = new Uint32Array(volume);
  let blocks = 0;
  if (cells !== undefined) {
    for (let i = 0; i < volume; i++) {
      const c = cells[i]!;
      packed[i] = remap[c]!;
      if (!airLike[c]) blocks++;
    }
  }

  const blockEntities: Tagged[] = [];
  const taken = new Set<number>();
  for (const be of region.blockEntities ?? []) {
    const [x, y, z] = be.pos;
    if (![x, y, z].every(Number.isInteger) || x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) {
      throw new SchematicError(`${where} has a block entity (${be.id}) at ${be.pos.join(', ')}, outside the Region`);
    }
    const cell = x + z * sx + y * sx * sz;
    if (taken.has(cell)) throw new SchematicError(`${where} has two block entities at ${be.pos.join(', ')}`);
    taken.add(cell);
    blockEntities.push(
      nbt.compound([
        ['id', nbt.string(checkId(be.id, `${where} block entity`))],
        ['x', nbt.int(x)],
        ['y', nbt.int(y)],
        ['z', nbt.int(z)],
        ...without(be.nbt, ['id', 'x', 'y', 'z']),
      ]),
    );
  }

  const entities: Tagged[] = (region.entities ?? []).map((e) => {
    if (!e.pos.every(Number.isFinite)) throw new SchematicError(`${where} has an entity (${e.id}) at a position that is not a number`);
    return nbt.compound([
      ['id', nbt.string(checkId(e.id, `${where} entity`))],
      ['Pos', nbt.list(TAG_DOUBLE, e.pos.map((c) => nbt.double(c)))],
      ...without(e.nbt, ['id', 'Pos']),
    ]);
  });

  const tag = nbt.compound([
    ['BlockStatePalette', nbt.list(TAG_COMPOUND, table.map(stateTag))],
    ['BlockStates', nbt.longArray(packEntries(packed, bitsPerEntry(table.length)))],
    ['TileEntities', nbt.list(TAG_COMPOUND, blockEntities)],
    ['PendingBlockTicks', nbt.list(TAG_COMPOUND, [])],
    ['PendingFluidTicks', nbt.list(TAG_COMPOUND, [])],
    ['Entities', nbt.list(TAG_COMPOUND, entities)],
    ['Position', vec(origin)],
    ['Size', vec(region.size)],
  ]);
  return { tag, blocks, volume };
}

function stateTag(state: BlockStateInput): Tagged {
  const props = Object.keys(state.properties ?? {}).sort();
  const entries: [string, Tagged][] = [['Name', nbt.string(namespaced(state.name))]];
  if (props.length > 0) entries.push(['Properties', nbt.compound(props.map((k) => [k, nbt.string(state.properties![k]!)]))]);
  return nbt.compound(entries);
}

/** Two entries with the same key are the same block state. */
function stateKey(state: BlockStateInput, where: string): string {
  const name = checkId(namespaced(state.name), where);
  const props = state.properties ?? {};
  const parts = Object.keys(props)
    .sort()
    .map((k) => {
      const v = props[k];
      if (typeof v !== 'string' || v === '' || !/^[a-z0-9_]+$/.test(k)) {
        throw new SchematicError(`${where} (${name}) has an invalid property ${k}=${String(v)}`);
      }
      return `${k}=${v}`;
    });
  return parts.length > 0 ? `${name}[${parts.join(',')}]` : name;
}

function namespaced(id: string): string {
  return id.includes(':') ? id : `minecraft:${id}`;
}

function checkId(id: string, where: string): string {
  const full = namespaced(id);
  if (!ID.test(full)) throw new SchematicError(`${where} has an invalid ID "${id}"`);
  return full;
}

function checkInt(n: number, what: string, min = -0x80000000): void {
  if (!Number.isSafeInteger(n) || n < min) throw new SchematicError(`${what} must be an integer${min > -0x80000000 ? ` of at least ${min}` : ''}, not ${n}`);
}

function without(tag: TaggedCompound | undefined, keys: string[]): [string, Tagged][] {
  return (tag?.value ?? []).filter(([k]) => !keys.includes(k));
}

function vec([x, y, z]: Vec3): Tagged {
  return nbt.compound([
    ['x', nbt.int(x)],
    ['y', nbt.int(y)],
    ['z', nbt.int(z)],
  ]);
}
