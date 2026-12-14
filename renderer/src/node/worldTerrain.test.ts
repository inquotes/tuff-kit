import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { deflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { nbt, TAG_COMPOUND, writeNbt } from '../core/nbt/index.ts';
import { readLandscape } from '../core/terrain.ts';
import { worldTerrain } from './worldTerrain.ts';

it('reads a negative Java chunk with a padded five-bit palette, leaving the world unchanged', () => {
  const folder = mkdtempSync(join(tmpdir(), 'studio-world-'));
  try {
    const region = join(folder, 'region');
    mkdirSync(region);
    const path = join(region, 'r.-1.-1.mca');
    const palette = ['air', ...Array(15).fill('dirt'), 'oak_log'].map(name => nbt.compound({
      Name: nbt.string('minecraft:' + name), Properties: nbt.compound({ axis: nbt.string('x') }),
    }));
    const data = new BigInt64Array(Math.ceil(4096 / 12));
    const index = 8 * 256 + 8 * 16 + 8;
    data[Math.floor(index / 12)] = 16n << BigInt(index % 12 * 5);
    const payload = deflateSync(writeNbt(nbt.compound({
      DataVersion: nbt.int(3953), sections: nbt.list(TAG_COMPOUND, [nbt.compound({
        Y: nbt.byte(-1), block_states: nbt.compound({ palette: nbt.list(TAG_COMPOUND, palette), data: nbt.longArray(data) }),
      })]),
    }), { gzip: false }));
    const original = Buffer.alloc(12288);
    original.writeUInt32BE(2 * 256 + 1, 1023 * 4);
    original.writeUInt32BE(payload.length + 1, 8192);
    original[8196] = 2;
    payload.copy(original, 8197);
    writeFileSync(path, original);
    const { field } = readLandscape(worldTerrain(folder, 'grove', -8, -8, -8, 2));
    expect(field.origin).toEqual([-2,-9,-2]);
    expect(field.size).toEqual([5,64,5]);
    expect(field.states[field.cells[2 + 5 * (2 + 8 * 5)]!]).toEqual({ name: 'minecraft:oak_log', properties: { axis: 'x' } });
    expect(field.cells.filter(Boolean)).toHaveLength(1);
    expect(() => worldTerrain(region, 'missing', -24, -8, -8, 2)).toThrow(/Unexplored chunk/);
    expect(readFileSync(path).equals(original)).toBe(true);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
