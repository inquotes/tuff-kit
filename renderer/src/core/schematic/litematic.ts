import type { BlockEntity, BlockState, Entity, NbtCompound, NbtValue, Region, Schematic, Vec3 } from '../types.ts';
import { compoundKeys, isCompound, parseNbt } from '../nbt/index.ts';
import { bitsPerEntry, unpackEntries } from './unpack.ts';

export class SchematicError extends Error {
  override name = 'SchematicError';
}

const SUPPORTED_VERSIONS = [6, 7];

/** Largest grid we agree to allocate (1 GiB of cells); far beyond any real build. */
export const MAX_CELLS = 1 << 28;

/**
 * Reads a Litematica `.litematic` Schematic (format Version 6 or 7).
 *
 * v6 and v7 share one layout; they differ in what the game data inside it looks
 * like: v7 is written by Litematica for Minecraft 1.20.5+ (item data components),
 * v6 by older versions or by its "downgrade" save for 1.20.4 (item `tag`/`Count`).
 * Block-entity and entity NBT is passed through untouched either way.
 */
export function parseLitematic(bytes: Uint8Array): Schematic {
  const root = parseNbt(bytes).value;
  const warnings: string[] = [];

  const version = root['Version'];
  if (typeof version !== 'number') throw new SchematicError('Not a Litematica Schematic: it has no format Version');
  if (!SUPPORTED_VERSIONS.includes(version)) {
    throw new SchematicError(`Unsupported Litematica format Version ${version} (only 6 and 7 can be read)`);
  }

  const dataVersion = optionalInt(root, 'MinecraftDataVersion');
  if (dataVersion === undefined) warnings.push('The Schematic does not say which Minecraft version saved it (no MinecraftDataVersion).');

  const metadata = root['Metadata'];
  const meta = isCompound(metadata) ? metadata : {};
  if (!isCompound(metadata)) warnings.push('The Schematic has no Metadata; name, author and description are empty.');

  const regionsTag = root['Regions'];
  if (!isCompound(regionsTag)) throw new SchematicError('Invalid Schematic: Regions is missing or not a compound');

  const regions: Region[] = [];
  for (const name of compoundKeys(regionsTag)) {
    const tag = regionsTag[name];
    if (!isCompound(tag)) {
      warnings.push(`Region "${name}" is not a compound and was skipped.`);
      continue;
    }
    regions.push(readRegion(name, tag, warnings));
  }

  const declared = optionalInt(meta, 'RegionCount');
  if (declared !== undefined && declared !== regions.length) {
    warnings.push(`Metadata says the Schematic has ${declared} Regions, but ${regions.length} were read.`);
  }

  // SubVersion 1 marks Litematica's fix that rewrites SleepingX/Y/Z (beds) to
  // Region-relative positions; older v7 files may still hold world positions there.
  const subVersion = optionalInt(root, 'SubVersion') ?? 0;
  if (version === 7 && subVersion < 1 && regions.some((r) => r.entities.some((e) => 'SleepingX' in e.nbt))) {
    warnings.push('Sleeping entities were saved before Litematica fixed their bed positions; their SleepingX/Y/Z may be world coordinates.');
  }

  return {
    name: optionalString(meta, 'Name') ?? '',
    author: optionalString(meta, 'Author') ?? '',
    description: optionalString(meta, 'Description') ?? '',
    formatVersion: version,
    dataVersion: dataVersion ?? 0,
    regions,
    warnings,
  };
}

function readRegion(name: string, tag: NbtCompound, warnings: string[]): Region {
  const where = `Region "${name}"`;
  const position = readVec(tag, 'Position', where);
  const fileSize = readVec(tag, 'Size', where);

  // Litematica's Size may be negative on any axis: the Region then extends from
  // Position towards smaller coordinates, Position being its far corner on that axis.
  const size: Vec3 = [Math.abs(fileSize[0]), Math.abs(fileSize[1]), Math.abs(fileSize[2])];
  const origin: Vec3 = [
    fileSize[0] < 0 ? position[0] + fileSize[0] + 1 : position[0],
    fileSize[1] < 0 ? position[1] + fileSize[1] + 1 : position[1],
    fileSize[2] < 0 ? position[2] + fileSize[2] + 1 : position[2],
  ];
  if (size[0] === 0 || size[1] === 0 || size[2] === 0) throw new SchematicError(`Invalid Schematic: ${where} has a zero Size`);
  const volume = size[0] * size[1] * size[2];
  if (volume > MAX_CELLS) throw new SchematicError(`${where} is too large to load (${size.join('×')} cells)`);

  const states = readStateTable(tag, where);
  const cells = readCells(tag, states.length, volume, where, warnings);

  // Block entities are stored relative to the Region's minimum corner (the same
  // coordinates as the cells); entities relative to Position, the corner the
  // Region was drawn from, which is not the minimum corner on a negative axis.
  const entityShift: Vec3 = [position[0] - origin[0], position[1] - origin[1], position[2] - origin[2]];

  return {
    name,
    origin,
    size,
    states,
    cells,
    blockEntities: readBlockEntities(tag, size, where, warnings),
    entities: readEntities(tag, entityShift, where, warnings),
  };
}

function readStateTable(tag: NbtCompound, where: string): BlockState[] {
  const list = tag['BlockStatePalette'];
  if (!Array.isArray(list) || list.length === 0) {
    throw new SchematicError(`Invalid Schematic: ${where} has no Block-state table (BlockStatePalette)`);
  }
  return list.map((entry, i) => {
    if (!isCompound(entry) || typeof entry['Name'] !== 'string') {
      throw new SchematicError(`Invalid Schematic: ${where} Block-state table entry ${i} has no Name`);
    }
    const name = entry['Name'].includes(':') ? entry['Name'] : `minecraft:${entry['Name']}`;
    const properties: Record<string, string> = {};
    const props = entry['Properties'];
    if (isCompound(props)) {
      for (const key of compoundKeys(props)) properties[key] = String(props[key]);
    }
    return { name, properties };
  });
}

function readCells(tag: NbtCompound, tableLength: number, volume: number, where: string, warnings: string[]): Uint32Array {
  const longs = tag['BlockStates'];
  if (!(longs instanceof BigInt64Array)) {
    throw new SchematicError(`Invalid Schematic: ${where} has no BlockStates long array`);
  }
  const bits = bitsPerEntry(tableLength);
  const needed = Math.ceil((volume * bits) / 64);
  if (longs.length < needed) {
    throw new SchematicError(
      `Invalid Schematic: ${where} BlockStates holds ${longs.length} longs, but ${volume} cells of ${bits} bits need ${needed}`,
    );
  }
  if (longs.length > needed) warnings.push(`${where} has ${longs.length - needed} more BlockStates longs than its size needs; they were ignored.`);

  const cells = unpackEntries(longs, bits, volume);
  let bad = 0;
  // Entries can't point past a table that fills its bit width.
  for (let i = 0; tableLength < 1 << bits && i < volume; i++) {
    if (cells[i]! >= tableLength) {
      cells[i] = 0;
      bad++;
    }
  }
  if (bad > 0) warnings.push(`${where} has ${bad} cells pointing past its Block-state table; they were read as entry 0.`);
  return cells;
}

function readBlockEntities(tag: NbtCompound, size: Vec3, where: string, warnings: string[]): BlockEntity[] {
  const out: BlockEntity[] = [];
  let skipped = 0;
  for (const nbt of listOfCompounds(tag['TileEntities'])) {
    const x = nbt['x'];
    const y = nbt['y'];
    const z = nbt['z'];
    if (
      typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number' ||
      x < 0 || y < 0 || z < 0 || x >= size[0] || y >= size[1] || z >= size[2]
    ) {
      skipped++;
      continue;
    }
    out.push({ pos: [x, y, z], nbt });
  }
  if (skipped > 0) warnings.push(`${where} has ${skipped} block entities without a position inside the Region; they were dropped.`);
  return out;
}

function readEntities(tag: NbtCompound, shift: Vec3, where: string, warnings: string[]): Entity[] {
  const out: Entity[] = [];
  let skipped = 0;
  for (const nbt of listOfCompounds(tag['Entities'])) {
    const id = nbt['id'];
    const pos = nbt['Pos'];
    if (typeof id !== 'string' || !Array.isArray(pos) || pos.length !== 3 || !pos.every((c) => typeof c === 'number')) {
      skipped++;
      continue;
    }
    const [x, y, z] = pos as number[];
    out.push({ id, pos: [x! + shift[0], y! + shift[1], z! + shift[2]], nbt });
  }
  if (skipped > 0) warnings.push(`${where} has ${skipped} entities without an id or position; they were dropped.`);
  return out;
}


function listOfCompounds(v: NbtValue | undefined): NbtCompound[] {
  return Array.isArray(v) ? v.filter(isCompound) : [];
}

function optionalInt(c: NbtCompound, key: string): number | undefined {
  const v = c[key];
  return typeof v === 'number' ? v : undefined;
}

function optionalString(c: NbtCompound, key: string): string | undefined {
  const v = c[key];
  return typeof v === 'string' ? v : undefined;
}

function readVec(c: NbtCompound, key: string, where: string): Vec3 {
  const v = c[key];
  if (isCompound(v)) {
    const { x, y, z } = v;
    if (typeof x === 'number' && typeof y === 'number' && typeof z === 'number') return [x, y, z];
  }
  throw new SchematicError(`Invalid Schematic: ${where} has no valid ${key} {x, y, z}`);
}
