import { expect, it } from 'vitest';
import { TAG_COMPOUND } from '../nbt/parse.ts';
import { nbt, writeNbt } from '../nbt/test-writer.ts';
import { parseLitematic } from './litematic.ts';
import { buildVolume } from './volume.ts';

/** Packs with 32-bit words (little-endian stream) for speed; correctness is covered elsewhere. */
function packFast(cells: Uint32Array, bits: number): BigInt64Array {
  const longs = new BigInt64Array(Math.ceil((cells.length * bits) / 64));
  const words = new Uint32Array(longs.buffer);
  for (let i = 0; i < cells.length; i++) {
    const bit = i * bits;
    const w = Math.floor(bit / 32);
    const o = bit % 32;
    words[w]! |= cells[i]! << o;
    if (o + bits > 32) words[w + 1]! |= cells[i]! >>> (32 - o);
  }
  return longs;
}

it('parses and merges a few million cells quickly', () => {
  const [sx, sy, sz] = [160, 160, 160]; // 4.1M cells
  const tableLength = 40; // 6 bits
  const cells = new Uint32Array(sx * sy * sz);
  let s = 7;
  for (let n = 0; n < 100_000; n++) {
    s = (s * 1103515245 + 12345) >>> 0;
    cells[s % cells.length] = 1 + (s % (tableLength - 1));
  }
  const table = Array.from({ length: tableLength }, (_, i) =>
    nbt.compound({ Name: nbt.string(i === 0 ? 'minecraft:air' : `minecraft:b${i}`) }),
  );
  const half = (x: number) => nbt.compound({ x: nbt.int(x), y: nbt.int(0), z: nbt.int(0) });
  const region = (name: string, x: number) =>
    nbt.compound({
      Position: half(x),
      Size: nbt.compound({ x: nbt.int(sx), y: nbt.int(sy), z: nbt.int(sz) }),
      BlockStatePalette: nbt.list(TAG_COMPOUND, table),
      BlockStates: { type: 12, value: packFast(cells, 6) },
      TileEntities: nbt.list(TAG_COMPOUND, []),
      Entities: nbt.list(TAG_COMPOUND, []),
    });
  const bytes = writeNbt(
    nbt.compound({
      Version: nbt.int(7),
      MinecraftDataVersion: nbt.int(5023),
      Metadata: nbt.compound({ Name: nbt.string('perf') }),
      // Two Regions overlapping by half, so the merge does overlap bookkeeping too.
      Regions: nbt.compound({ a: region('a', 0), b: region('b', sx / 2) }),
    }),
    { gzip: true },
  );

  const runs: number[][] = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    const schematic = parseLitematic(bytes);
    const t1 = performance.now();
    const volume = buildVolume(schematic);
    const t2 = performance.now();
    runs.push([t1 - t0, t2 - t1]);
    expect(volume.size).toEqual([sx * 1.5, sy, sz]);
  }
  const best = runs.reduce((a, b) => (a[0]! + a[1]! <= b[0]! + b[1]! ? a : b));
  console.log(
    `2 Regions × ${(cells.length / 1e6).toFixed(1)}M cells (${(bytes.length / 1024).toFixed(0)} KiB gzipped): ` +
      `parseLitematic ${best[0]!.toFixed(1)} ms, buildVolume ${best[1]!.toFixed(1)} ms (best of 5; first run ${runs[0]!.map((t) => t.toFixed(1)).join(' + ')} ms)`,
  );
  expect(best[0]! + best[1]!).toBeLessThan(1000);
});
