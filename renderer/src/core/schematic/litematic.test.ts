import { describe, expect, it } from 'vitest';
import { NbtError } from '../nbt/index.ts';
import { TAG_COMPOUND } from '../nbt/parse.ts';
import { nbt, writeNbt } from '../nbt/test-writer.ts';
import type { Region, Vec3 } from '../types.ts';
import { parseLitematic, SchematicError } from './litematic.ts';
import { litematic, regionTag, type TestBlock, type TestRegion } from './test-litematic.ts';
import { bitsPerEntry, unpackEntries } from './unpack.ts';

const blocks = (n: number): TestBlock[] => [
  { name: 'minecraft:air' },
  ...Array.from({ length: n - 1 }, (_, i) => ({ name: `minecraft:block_${i}`, properties: { i: String(i) } })),
];

/** Deterministic pseudo-random table indices. */
function randomCells(count: number, tableLength: number, seed = 1): number[] {
  let s = seed;
  return Array.from({ length: count }, () => {
    s = (s * 1103515245 + 12345) >>> 0;
    return (s >>> 8) % tableLength;
  });
}

const cellAt = (r: Region, [x, y, z]: Vec3) => r.cells[x + z * r.size[0] + y * r.size[0] * r.size[2]]!;

describe('bitsPerEntry / unpackEntries', () => {
  it('uses at least 2 bits, then ceil(log2(n))', () => {
    expect([1, 2, 3, 4, 5, 16, 17, 256, 257, 342].map(bitsPerEntry)).toEqual([2, 2, 2, 2, 3, 4, 5, 8, 9, 9]);
  });
});

describe('parseLitematic', () => {
  it('reads metadata and all Regions in file order, integer-like names included', () => {
    const one = (name: string, position: Vec3): TestRegion => ({
      name, position, size: [1, 1, 1], table: blocks(2), cells: [1],
    });
    const s = parseLitematic(litematic([one('b', [0, 0, 0]), one('2', [5, 0, 0]), one('1', [9, 0, 0])]));
    expect(s.regions.map((r) => r.name)).toEqual(['b', '2', '1']);
    expect(s.regions.map((r) => r.origin)).toEqual([[0, 0, 0], [5, 0, 0], [9, 0, 0]]);
    expect(s).toMatchObject({
      name: 'Test', author: 'tests', description: 'built in code', formatVersion: 7, dataVersion: 5023, warnings: [],
    });
  });

  it.each([[2], [1], [17], [342]])('decodes a Block-state table of %i entries', (n) => {
    const size: Vec3 = [7, 5, 9];
    const cells = randomCells(7 * 5 * 9, n, n);
    const s = parseLitematic(litematic([{ name: 'r', position: [0, 0, 0], size, table: blocks(n), cells }]));
    const r = s.regions[0]!;
    expect(r.states).toHaveLength(n);
    expect(Array.from(r.cells)).toEqual(cells);
    if (n === 17) expect(r.states[16]).toEqual({ name: 'minecraft:block_15', properties: { i: '15' } });
  });

  it('decodes entries that end exactly on a long boundary and ones that straddle it', () => {
    // 5-bit entries: entry 12 occupies bits 60..64 (straddles), entry 64 ends at bit 320 (long 4/5 boundary).
    const longs = BigInt64Array.from([0n, 0n, 0n, 0n, 0n, 0n]);
    const words = new Uint32Array(longs.buffer);
    const set = (index: number, v: number) => {
      for (let b = 0; b < 5; b++) if ((v >> b) & 1) words[(index * 5 + b) >> 5]! |= 1 << ((index * 5 + b) & 31);
    };
    set(12, 0b10111);
    set(63, 0b11001);
    set(64, 0b00110);
    const out = unpackEntries(longs, 5, 70);
    expect([out[11], out[12], out[13], out[63], out[64]]).toEqual([0, 0b10111, 0, 0b11001, 0b00110]);
  });

  describe('negative Size', () => {
    const size: Vec3 = [3, 4, 5];
    const cells = Array.from({ length: 60 }, (_, i) => i % 17);
    // In normalised coordinates: a chest at (2, 3, 4) and a minecart in cell (0, 1, 3).
    cells[2 + 4 * 3 + 3 * 15] = 16;
    cells[0 + 3 * 3 + 1 * 15] = 15;

    for (const signs of [[1, 1, 1], [-1, 1, 1], [1, -1, 1], [1, 1, -1], [-1, -1, -1]] as Vec3[]) {
      it(`normalises Size ${signs.map((s) => (s < 0 ? '-' : '+')).join('')}`, () => {
        const position: Vec3 = [10, 20, 30];
        const origin = position.map((p, a) => (signs[a]! < 0 ? p - size[a]! + 1 : p)) as unknown as Vec3;
        const entityLocal: Vec3 = [0.5, 1.0625, 3.5];
        const region: TestRegion = {
          name: 'r',
          position,
          size: size.map((n, a) => n * signs[a]!) as unknown as Vec3,
          table: blocks(17),
          cells,
          blockEntities: [{ pos: [2, 3, 4], id: 'minecraft:chest' }],
          entities: [{ pos: entityLocal.map((c, a) => c + origin[a]! - position[a]!) as unknown as Vec3, id: 'minecraft:minecart' }],
        };
        const r = parseLitematic(litematic([region])).regions[0]!;
        expect(r.origin).toEqual(origin);
        expect(r.size).toEqual(size);
        expect(Array.from(r.cells)).toEqual(cells);
        expect(r.blockEntities.map((b) => b.pos)).toEqual([[2, 3, 4]]);
        expect(cellAt(r, r.blockEntities[0]!.pos)).toBe(16);
        expect(r.entities[0]!.id).toBe('minecraft:minecart');
        expect(r.entities[0]!.pos).toEqual(entityLocal);
        expect(cellAt(r, r.entities[0]!.pos.map(Math.floor) as unknown as Vec3)).toBe(15);
      });
    }
  });

  it('rejects unsupported versions, naming the version found', () => {
    const region: TestRegion = { name: 'r', position: [0, 0, 0], size: [1, 1, 1], table: blocks(1), cells: [0] };
    expect(() => parseLitematic(litematic([region], { version: 5 }))).toThrow('Unsupported Litematica format Version 5');
    expect(() => parseLitematic(litematic([region], { version: 8 }))).toThrow(/Version 8 \(only 6 and 7/);
    expect(parseLitematic(litematic([region], { version: 6 })).formatVersion).toBe(6);
    expect(() => parseLitematic(writeNbt(nbt.compound({ x: nbt.int(1) })))).toThrow(/no format Version/);
  });

  it('reports truncated input', () => {
    const region: TestRegion = { name: 'r', position: [0, 0, 0], size: [8, 8, 8], table: blocks(17), cells: randomCells(512, 17) };
    const bytes = litematic([region]);
    expect(() => parseLitematic(bytes.subarray(0, bytes.length >> 1))).toThrow(NbtError);
  });

  it('rejects a BlockStates array too short for the Region', () => {
    const tag = regionTag({ name: 'r', position: [0, 0, 0], size: [4, 4, 4], table: blocks(17), cells: randomCells(64, 17) });
    if (tag.type !== TAG_COMPOUND) throw new Error();
    const entries = tag.value.map(([k, v]): [string, typeof v] => (k === 'BlockStates' ? [k, nbt.longArray([1n, 2n])] : [k, v]));
    const bytes = writeNbt(nbt.compound({ Version: nbt.int(7), Regions: nbt.compound({ r: nbt.compound(entries) }) }));
    expect(() => parseLitematic(bytes)).toThrow(SchematicError);
    expect(() => parseLitematic(bytes)).toThrow(/holds 2 longs, but 64 cells of 5 bits need 5/);
  });

  it('warns about indices past the table, stray block entities and a wrong RegionCount', () => {
    const s = parseLitematic(
      litematic(
        [{
          name: 'r', position: [0, 0, 0], size: [2, 1, 1], table: blocks(3), cells: [3, 1],
          blockEntities: [{ pos: [5, 0, 0], id: 'minecraft:chest' }],
        }],
        { regionCount: 2 },
      ),
    );
    expect(Array.from(s.regions[0]!.cells)).toEqual([0, 1]);
    expect(s.regions[0]!.blockEntities).toEqual([]);
    expect(s.warnings).toHaveLength(3);
    expect(s.warnings.join('\n')).toMatch(/1 cells pointing past.*\n.*1 block entities.*\n.*says the Schematic has 2 Regions, but 1/);
  });

  it('adds the minecraft namespace when a name has none', () => {
    const s = parseLitematic(litematic([{ name: 'r', position: [0, 0, 0], size: [1, 1, 1], table: [{ name: 'stone' }], cells: [0] }]));
    expect(s.regions[0]!.states[0]!.name).toBe('minecraft:stone');
  });
});
