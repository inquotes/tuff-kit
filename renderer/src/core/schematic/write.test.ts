import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  getTagged, nbt, parseNbt, parseTaggedNbt, TAG_COMPOUND, TAG_DOUBLE, TAG_INT, TAG_LIST, TAG_LONG_ARRAY, untag, writeNbt,
  type Tagged, type TaggedCompound,
} from '../nbt/index.ts';
import type { BlockState, NbtCompound, Region, Schematic, Vec3 } from '../types.ts';
import { parseLitematic } from './litematic.ts';
import { packEntries } from './pack.ts';
import { packStates } from './test-litematic.ts';
import { unpackEntries } from './unpack.ts';
import { litematicTag, writeLitematic, type RegionInput, type SchematicInput } from './write.ts';

const samples = fileURLToPath(new URL('../../../samples/', import.meta.url));
const MOSSFARM = `${samples}mossfarm/mossfarm.litematic`;
const MIS012 = `${samples}local/mis012/mis012.litematic`;

/** The block state at every cell, so Schematics compare whatever order their Block-state tables are in. */
function blocksOf(region: Pick<Region, 'states' | 'cells'>): string[] {
  return Array.from(region.cells, (c) => {
    const s = region.states[c]!;
    const props = Object.keys(s.properties).sort().map((k) => `${k}=${s.properties[k]}`);
    return props.length ? `${s.name}[${props.join(',')}]` : s.name;
  });
}

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const base = { name: 'Cottage v001', author: 'tuff-kit', description: 'a test', timeCreated: 1_765_000_000_000, dataVersion: 5023 };

describe('packEntries', () => {
  it('packs like an independent BigInt packer and unpacks back, for every width', () => {
    const rand = seeded(7);
    for (let bits = 2; bits <= 20; bits++) {
      const cells = Array.from({ length: 1000 + bits }, () => Math.floor(rand() * 2 ** bits));
      const packed = packEntries(cells, bits);
      expect(Array.from(packed)).toEqual(packStates(cells, bits));
      expect(Array.from(unpackEntries(packed, bits, cells.length))).toEqual(cells);
    }
  });

  it('rejects values that do not fit', () => {
    expect(() => packEntries([4], 2)).toThrow(/does not fit/);
  });
});

describe('writeLitematic', () => {
  it('round-trips several Regions, properties, >2^n states, a block entity and an entity', () => {
    // 37 states (+ air) need 6 bits: 64 is not a multiple of 6, so entries straddle longs.
    const states = Array.from({ length: 37 }, (_, i) =>
      i % 2 ? { name: `minecraft:wool_${i}` } : { name: 'oak_stairs', properties: { half: i % 4 ? 'top' : 'bottom', facing: ['north', 'south', 'east', 'west'][i % 4]!, n: String(i) } },
    );
    const rand = seeded(3);
    const size: Vec3 = [5, 4, 7];
    const cells = Array.from({ length: 140 }, (_, i) => (i < states.length ? i : Math.floor(rand() * states.length)));
    const chestAt: Vec3 = [1, 3, 6]; // cell 136, past the cells that use every state once
    cells[chestAt[0] + chestAt[2] * 5 + chestAt[1] * 35] = 0;
    const chest = { name: 'minecraft:chest', properties: { facing: 'north', type: 'single', waterlogged: 'false' } };
    const input: SchematicInput = {
      ...base,
      regions: [
        {
          name: 'main',
          size,
          states: [chest, ...states],
          cells: cells.map((c, i) => (i === chestAt[0] + chestAt[2] * 5 + chestAt[1] * 35 ? 0 : c + 1)),
          blockEntities: [
            {
              pos: chestAt,
              id: 'minecraft:chest',
              nbt: nbt.compound({
                Items: nbt.list(TAG_COMPOUND, [nbt.compound({ Slot: nbt.byte(3), id: nbt.string('minecraft:stone'), count: nbt.int(12) })]),
              }),
            },
          ],
          entities: [{ pos: [2.5, 1, 3.5], id: 'minecraft:armor_stand', nbt: nbt.compound({ Invisible: nbt.byte(1) }) }],
        },
        { name: 'roof', origin: [-2, 4, 1], size: [3, 1, 2], states: [{ name: 'stone' }, { name: 'air' }], cells: [0, 1, 0, 0, 1, 0] },
        { name: 'empty', origin: [10, 0, 0], size: [2, 2, 2], states: [] },
      ],
    };
    const schematic = parseLitematic(writeLitematic(input));

    expect(schematic).toMatchObject({ name: 'Cottage v001', author: 'tuff-kit', description: 'a test', formatVersion: 7, dataVersion: 5023, warnings: [] });
    expect(schematic.regions.map((r) => [r.name, r.origin, r.size])).toEqual([
      ['main', [0, 0, 0], [5, 4, 7]],
      ['roof', [-2, 4, 1], [3, 1, 2]],
      ['empty', [10, 0, 0], [2, 2, 2]],
    ]);
    const main = schematic.regions[0]!;
    const inputStates = input.regions[0]!.states.map((s): BlockState => ({ name: s.name.includes(':') ? s.name : `minecraft:${s.name}`, properties: s.properties ?? {} }));
    expect(blocksOf(main)).toEqual(blocksOf({ states: inputStates, cells: Uint32Array.from(input.regions[0]!.cells!) }));
    expect(main.states.length).toBe(39); // air + chest + 37
    expect(main.blockEntities).toEqual([
      { pos: [1, 3, 6], nbt: { id: 'minecraft:chest', x: 1, y: 3, z: 6, Items: [{ Slot: 3, id: 'minecraft:stone', count: 12 }] } },
    ]);
    expect(main.entities).toEqual([{ id: 'minecraft:armor_stand', pos: [2.5, 1, 3.5], nbt: { id: 'minecraft:armor_stand', Pos: [2.5, 1, 3.5], Invisible: 1 } }]);
    expect(blocksOf(schematic.regions[1]!)).toEqual(['minecraft:stone', 'minecraft:air', 'minecraft:stone', 'minecraft:stone', 'minecraft:air', 'minecraft:stone']);
    expect(blocksOf(schematic.regions[2]!)).toEqual(Array(8).fill('minecraft:air'));

    const root = parseTaggedNbt(writeLitematic(input)).value;
    const meta = getTagged(root, 'Metadata') as TaggedCompound;
    expect(untag(meta)).toEqual({
      Name: 'Cottage v001', Author: 'tuff-kit', Description: 'a test', RegionCount: 3,
      TotalVolume: 140 + 6 + 8, TotalBlocks: 140 + 4, TimeCreated: 1_765_000_000_000n, TimeModified: 1_765_000_000_000n,
      EnclosingSize: { x: 14, y: 5, z: 7 },
    });
    // The block entity keeps its tag types.
    const tile = (getTagged(getTagged(getTagged(root, 'Regions') as TaggedCompound, 'main') as TaggedCompound, 'TileEntities') as { value: TaggedCompound[] }).value[0]!;
    const item = (getTagged(tile, 'Items') as { value: TaggedCompound[] }).value[0]!;
    expect(item.value.map(([k, v]) => [k, v.type])).toEqual([['Slot', 1], ['id', 8], ['count', 3]]);
  });

  it('builds the Block-state table with air first, unused entries dropped and duplicates merged', () => {
    const tag = litematicTag({
      ...base,
      regions: [{ name: 'r', size: [4, 1, 1], states: [{ name: 'dirt' }, { name: 'unused' }, { name: 'minecraft:dirt' }, { name: 'stone', properties: { b: '1', a: '2' } }, { name: 'air' }], cells: [3, 0, 2, 4] }],
    });
    const region = getTagged(getTagged(tag, 'Regions') as TaggedCompound, 'r') as TaggedCompound;
    expect(untag(getTagged(region, 'BlockStatePalette')!)).toEqual([
      { Name: 'minecraft:air' },
      { Name: 'minecraft:dirt' },
      { Name: 'minecraft:stone', Properties: { a: '2', b: '1' } },
    ]);
    // 3 entries still take the minimum of 2 bits: cells 2,1,1,0 -> 0b00_01_01_10.
    expect(Array.from((getTagged(region, 'BlockStates') as { value: BigInt64Array }).value)).toEqual([0b00010110n]);
    expect(untag(getTagged(getTagged(tag, 'Metadata') as TaggedCompound, 'TotalBlocks')!)).toBe(3);
  });

  it('is deterministic and gzips with the header Java writes', () => {
    const input: SchematicInput = { ...base, regions: [{ name: 'r', size: [2, 2, 2], states: [{ name: 'stone' }], cells: [0, 0, 0, 0, 0, 0, 0, 0] }] };
    const a = writeLitematic(input);
    const b = writeLitematic({ ...input, regions: input.regions.map((r) => ({ ...r })) });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(Array.from(a.subarray(0, 10))).toEqual([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]);
  });

  it('rejects invalid input with a message naming the Region', () => {
    const r: RegionInput = { name: 'r', size: [2, 1, 1], states: [{ name: 'stone' }], cells: [0, 0] };
    const write = (region: Partial<RegionInput>, extra: Partial<SchematicInput> = {}) => () =>
      writeLitematic({ ...base, regions: [{ ...r, ...region }], ...extra });
    expect(write({ cells: [0] })).toThrow(/Region "r" has 1 cells, but its size 2×1×1 needs 2/);
    expect(write({ cells: [0, 1] })).toThrow(/cell 1 refers to state 1/);
    expect(write({ size: [0, 1, 1], cells: [] })).toThrow(/size must be an integer of at least 1/);
    expect(write({ size: [-2, 1, 1] })).toThrow(/size must be an integer of at least 1/);
    expect(write({ states: [{ name: 'Stone Bricks' }] })).toThrow(/invalid ID/);
    expect(write({ blockEntities: [{ pos: [2, 0, 0], id: 'chest' }] })).toThrow(/outside the Region/);
    expect(write({ blockEntities: [{ pos: [0, 0, 0], id: 'chest' }, { pos: [0, 0, 0], id: 'chest' }] })).toThrow(/two block entities/);
    expect(() => writeLitematic({ ...base, regions: [r, r] })).toThrow(/Two Regions are named "r"/);
    expect(() => writeLitematic({ ...base, regions: [] })).toThrow(/without Regions/);
    expect(write({ blockEntities: [{ pos: [0, 0, 0], id: 'chest', nbt: nbt.compound({ n: nbt.byte(300) }) }] })).toThrow(/byte 300 .* at Regions\.r\.TileEntities\[0\]\.n/);
  });
});

// ---------------------------------------------------------------------------
// Real files saved by Litematica: write them back and compare.
// ---------------------------------------------------------------------------

/** A Schematic read from a file, as writer input: blocks from `parseLitematic`, block entities and entities typed. */
function inputFrom(bytes: Uint8Array): SchematicInput {
  const schematic = parseLitematic(bytes);
  const root = parseTaggedNbt(bytes).value;
  const regionsTag = getTagged(root, 'Regions') as TaggedCompound;
  const meta = untag(getTagged(root, 'Metadata') as TaggedCompound);
  return {
    name: schematic.name,
    author: schematic.author,
    description: schematic.description,
    timeCreated: Number(meta['TimeCreated']),
    timeModified: Number(meta['TimeModified']),
    dataVersion: schematic.dataVersion,
    regions: schematic.regions.map((region): RegionInput => {
      const tag = getTagged(regionsTag, region.name) as TaggedCompound;
      const list = (key: string) => (getTagged(tag, key) as { value: TaggedCompound[] }).value;
      expect(list('TileEntities').length).toBe(region.blockEntities.length);
      expect(list('Entities').length).toBe(region.entities.length);
      return {
        name: region.name,
        origin: region.origin,
        size: region.size,
        states: region.states,
        cells: region.cells,
        blockEntities: region.blockEntities.map((be, i) => ({ pos: be.pos, id: be.nbt['id'] as string, nbt: list('TileEntities')[i]! })),
        entities: region.entities.map((e, i) => ({ pos: e.pos, id: e.id, nbt: list('Entities')[i]! })),
      };
    }),
  };
}

/**
 * A typed tree with compound keys sorted, for comparing files whose writers ordered
 * keys differently (Java's CompoundTag is a HashMap). Tag types are kept.
 */
function canonical(tag: Tagged): unknown {
  switch (tag.type) {
    case TAG_COMPOUND:
      return { type: tag.type, value: [...tag.value].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => [k, canonical(v)]) };
    case TAG_LIST:
      return { type: tag.type, elementType: tag.elementType, value: tag.value.map(canonical) };
    case TAG_LONG_ARRAY:
      return { type: tag.type, value: Array.from(tag.value) };
    default:
      return { type: tag.type, value: ArrayBuffer.isView(tag.value) ? Array.from(tag.value as Int8Array) : tag.value };
  }
}

/**
 * Brings what Litematica may legitimately write differently to the writer's form:
 * a negative Size (the Region drawn from its far corner, which moves Position and the
 * entities' Pos) and the Block-state table's order (which changes the packed longs).
 * Everything else must match tag for tag.
 */
function normaliseRegion(tag: TaggedCompound): TaggedCompound {
  const region = parseLitematic(writeLitematicRaw(tag));
  const r = region.regions[0]!;
  const position = getTagged(tag, 'Position') as TaggedCompound;
  const pos = (k: string) => (getTagged(position, k) as { value: number }).value;
  const shift = [pos('x') - r.origin[0], pos('y') - r.origin[1], pos('z') - r.origin[2]];
  // Table sorted by its own text, cells remapped to it.
  const table = r.states.map((s, i) => ({ i, key: JSON.stringify([s.name, Object.entries(s.properties).sort()]) }));
  table.sort((a, b) => (a.i === 0 ? -1 : b.i === 0 ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const remap = new Uint32Array(table.length);
  table.forEach((t, at) => (remap[t.i] = at));
  const paletteTag = getTagged(tag, 'BlockStatePalette') as { value: Tagged[] };
  return nbt.compound(
    tag.value.map(([k, v]): [string, Tagged] => {
      switch (k) {
        case 'Position': return [k, nbt.compound({ x: nbt.int(r.origin[0]), y: nbt.int(r.origin[1]), z: nbt.int(r.origin[2]) })];
        case 'Size': return [k, nbt.compound({ x: nbt.int(r.size[0]), y: nbt.int(r.size[1]), z: nbt.int(r.size[2]) })];
        case 'BlockStatePalette': return [k, nbt.list(TAG_COMPOUND, table.map((t) => paletteTag.value[t.i]!))];
        case 'BlockStates': return [k, nbt.longArray(packEntries(r.cells.map((c) => remap[c]!), Math.max(2, Math.ceil(Math.log2(table.length)))))];
        case 'Entities':
          return [k, nbt.list(TAG_COMPOUND, (v as { value: TaggedCompound[] }).value.map((e) => nbt.compound(e.value.map(([ek, ev]): [string, Tagged] => {
            if (ek !== 'Pos') return [ek, ev];
            return [ek, nbt.list(TAG_DOUBLE, (ev as { value: { value: number }[] }).value.map((c, a) => nbt.double(c.value + shift[a]!)))];
          }))))];
        default: return [k, v];
      }
    }),
  );
}

/** One Region's tag wrapped as a minimal Schematic, to reuse the reader's normalisation. */
function writeLitematicRaw(region: TaggedCompound): Uint8Array {
  return writeNbt(nbt.compound({ Version: nbt.int(7), Regions: nbt.compound({ r: region }) }));
}

function normaliseDocument(root: TaggedCompound): unknown {
  return canonical(
    nbt.compound(
      root.value.map(([k, v]): [string, Tagged] =>
        k === 'Regions' ? [k, nbt.compound((v as TaggedCompound).value.map(([n, r]) => [n, normaliseRegion(r as TaggedCompound)]))] : [k, v],
      ),
    ),
  );
}

function comparable(s: Schematic): unknown {
  return {
    ...s,
    warnings: [],
    regions: s.regions.map((r) => ({
      ...r,
      states: undefined,
      cells: undefined,
      blocks: blocksOf(r),
      // Pos inside the NBT is relative to the file's Position, which a negative Size moves.
      entities: r.entities.map((e) => ({ ...e, nbt: { ...e.nbt, Pos: undefined } })),
    })),
  };
}

describe.each([
  ['mossfarm (saved by Litematica, negative Size, block entities and entities)', MOSSFARM],
  ['mis012 (Litematica file rewritten by another tool)', MIS012],
])('%s', (_label, file) => {
  it.skipIf(!existsSync(file))('reads, writes and reads back the same Schematic', () => {
    const bytes = readFileSync(file);
    const first = parseLitematic(bytes);
    const written = writeLitematic(inputFrom(bytes));
    const second = parseLitematic(written);
    expect(comparable(second)).toEqual(comparable(first));
    // Writing what was read back gives the same bytes again.
    expect(Buffer.from(writeLitematic(inputFrom(written))).equals(Buffer.from(written))).toBe(true);
  });

  it.skipIf(!existsSync(file))('writes the same tags with the same types as the file', () => {
    const bytes = readFileSync(file);
    const original = parseTaggedNbt(bytes).value;
    const written = parseTaggedNbt(writeLitematic(inputFrom(bytes))).value;
    expect(normaliseDocument(written)).toEqual(normaliseDocument(original));

    // The comparison does see a changed tag type deep inside a block entity.
    const tiles = (root: TaggedCompound) => (getTagged((getTagged(root, 'Regions') as TaggedCompound).value[0]![1] as TaggedCompound, 'TileEntities') as { value: TaggedCompound[] }).value;
    const tile = tiles(written)[0]!;
    const [key, value] = tile.value.find(([, v]) => v.type === TAG_INT)!;
    tile.value = tile.value.map(([k, v]): [string, Tagged] => (k === key ? [k, nbt.long(BigInt((value as { value: number }).value))] : [k, v]));
    expect(normaliseDocument(written)).not.toEqual(normaliseDocument(original));
  });

  it.skipIf(!existsSync(file))('computes the Metadata totals Litematica saved', () => {
    const bytes = readFileSync(file);
    const meta = parseNbt(bytes).value['Metadata'] as NbtCompound;
    const ours = untag(getTagged(litematicTag(inputFrom(bytes)), 'Metadata') as TaggedCompound);
    for (const key of ['TotalBlocks', 'TotalVolume', 'EnclosingSize', 'RegionCount']) expect([key, ours[key]]).toEqual([key, meta[key]]);
  });
});

describe('tag types', () => {
  it.skipIf(!existsSync(MOSSFARM))('match those of a file saved by Litematica', () => {
    const types = (c: TaggedCompound) => Object.fromEntries(c.value.map(([k, v]) => [k, v.type]));
    const written = litematicTag({ ...base, regions: [{ name: 'r', size: [1, 1, 1], states: [] }] });
    const original = parseTaggedNbt(readFileSync(MOSSFARM)).value;
    expect(types(written)).toEqual(types(original));
    expect(types(getTagged(written, 'Metadata') as TaggedCompound)).toEqual(types(getTagged(original, 'Metadata') as TaggedCompound));
    const region = (root: TaggedCompound) => (getTagged(root, 'Regions') as TaggedCompound).value[0]![1] as TaggedCompound;
    expect(types(region(written))).toEqual(types(region(original)));
    // Empty lists are written with element type END, as Minecraft does.
    expect((getTagged(region(written), 'PendingBlockTicks') as { elementType: number }).elementType).toBe(0);
    expect((getTagged(region(original), 'PendingBlockTicks') as { elementType: number }).elementType).toBe(0);
  });
});
