/**
 * Builds `.litematic` bytes in code for tests, packing block states the way
 * Litematica does (straddling longs) with plain BigInt arithmetic, independently of
 * the reader's word-pair decoding.
 */
import { TAG_COMPOUND, TAG_DOUBLE } from '../nbt/parse.ts';
import { nbt, writeNbt, type Tagged } from '../nbt/test-writer.ts';
import type { Vec3 } from '../types.ts';

export interface TestBlock {
  name: string;
  properties?: Record<string, string>;
}

export interface TestRegion {
  name: string;
  /** As written to the file: may be negative. */
  position: Vec3;
  size: Vec3;
  table: TestBlock[];
  /** Table index per cell in normalised (minimum-corner) order. */
  cells: ArrayLike<number>;
  /** Positions relative to the minimum corner, as Litematica writes them. */
  blockEntities?: { pos: Vec3; id: string; /** More of the block entity's data. */ nbt?: Record<string, Tagged> }[];
  /** Positions relative to `position`, as Litematica writes them. */
  entities?: { pos: Vec3; id: string; /** More of the entity's data (block_pos, Rotation, Item, …). */ nbt?: Record<string, Tagged> }[];
}

export function packStates(cells: ArrayLike<number>, bits: number): bigint[] {
  const longs = new Array<bigint>(Math.ceil((cells.length * bits) / 64)).fill(0n);
  for (let i = 0; i < cells.length; i++) {
    const bit = BigInt(i * bits);
    const v = BigInt(cells[i]!);
    const w = Number(bit / 64n);
    const o = bit % 64n;
    longs[w] = longs[w]! | ((v << o) & 0xffffffffffffffffn);
    if (o + BigInt(bits) > 64n) longs[w + 1] = longs[w + 1]! | (v >> (64n - o));
  }
  return longs.map((l) => BigInt.asIntN(64, l));
}

const vec = ([x, y, z]: Vec3): Tagged => nbt.compound({ x: nbt.int(x), y: nbt.int(y), z: nbt.int(z) });

export function regionTag(r: TestRegion): Tagged {
  const bits = Math.max(2, Math.ceil(Math.log2(r.table.length)));
  return nbt.compound({
    Position: vec(r.position),
    Size: vec(r.size),
    BlockStatePalette: nbt.list(
      TAG_COMPOUND,
      r.table.map((b) =>
        nbt.compound({
          Name: nbt.string(b.name),
          ...(b.properties
            ? { Properties: nbt.compound(Object.entries(b.properties).map(([k, v]) => [k, nbt.string(v)])) }
            : {}),
        }),
      ),
    ),
    BlockStates: nbt.longArray(packStates(r.cells, bits)),
    TileEntities: nbt.list(
      TAG_COMPOUND,
      (r.blockEntities ?? []).map((b) =>
        nbt.compound({ ...b.nbt, id: nbt.string(b.id), x: nbt.int(b.pos[0]), y: nbt.int(b.pos[1]), z: nbt.int(b.pos[2]) }),
      ),
    ),
    Entities: nbt.list(
      TAG_COMPOUND,
      (r.entities ?? []).map((e) =>
        nbt.compound({ ...e.nbt, id: nbt.string(e.id), Pos: nbt.list(TAG_DOUBLE, e.pos.map((c) => nbt.double(c))) }),
      ),
    ),
    PendingBlockTicks: nbt.list(TAG_COMPOUND, []),
    PendingFluidTicks: nbt.list(TAG_COMPOUND, []),
  });
}

export function litematic(regions: TestRegion[], options: { name?: string; version?: number; regionCount?: number; dataVersion?: number } = {}): Uint8Array {
  return writeNbt(
    nbt.compound({
      MinecraftDataVersion: nbt.int(options.dataVersion ?? 5023),
      Version: nbt.int(options.version ?? 7),
      SubVersion: nbt.int(1),
      Metadata: nbt.compound({
        Name: nbt.string(options.name ?? 'Test'),
        Author: nbt.string('tests'),
        Description: nbt.string('built in code'),
        RegionCount: nbt.int(options.regionCount ?? regions.length),
      }),
      Regions: nbt.compound(regions.map((r) => [r.name, regionTag(r)])),
    }),
    { gzip: true },
  );
}
