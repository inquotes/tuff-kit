import { openSync, closeSync, readSync } from 'node:fs';
import { join, basename } from 'node:path';
import { unzipSync } from 'node:zlib';
import { isCompound, parseNbt } from '../core/nbt/index.ts';
import { terrainBytes } from '../core/terrain.ts';
import type { BlockState, NbtCompound } from '../core/types.ts';

function chunk(dir: string, x: number, z: number): NbtCompound {
  const path = join(dir, 'r.' + Math.floor(x / 32) + '.' + Math.floor(z / 32) + '.mca');
  const file = openSync(path, 'r');
  try {
    function read(pos: number, length: number) {
      const data = Buffer.alloc(length);
      if (readSync(file, data, 0, length, pos) !== length) throw new Error('Truncated region file.');
      return data;
    }
    const loc = read(4 * ((x & 31) + (z & 31) * 32), 4);
    const offset = loc.readUIntBE(0, 3) * 4096;
    if (offset < 8192) throw new Error('Unexplored chunk. Choose an area already visited in Minecraft.');
    const header = read(offset, 5);
    const length = header.readUInt32BE() - 1;
    if (length < 1 || length + 5 > loc[3]! * 4096) throw new Error('Invalid or external chunk.');
    const type = header[4];
    if (type !== 1 && type !== 2 && type !== 3) throw new Error('Choose a world with gzip, zlib or uncompressed chunks.');
    const data = read(offset + 5, length);
    return parseNbt(type === 3 ? data : unzipSync(data, { maxOutputLength: 16 * 1024 * 1024 })).value;
  } finally { closeSync(file); }
}

/** Take a read-only snapshot of modern Java Anvil terrain. Y is the supporting block, not feet. */
export function worldTerrain(folder: string, name: string, x: number, y: number, z: number, radius = 80) {
  if (![x,y,z].every(n => Number.isSafeInteger(n) && Math.abs(n) <= 30_000_000) ||
      !Number.isInteger(radius) || radius < 1 || radius > 80) throw new Error('Invalid world coordinates.');
  const dir = basename(folder) === 'region' ? folder : join(folder, 'region');
  const width = radius * 2 + 1, height = 64;
  const cells = new Uint32Array(width * width * height);
  const states: BlockState[] = [{ name: 'minecraft:air', properties: {} }];
  const ids = new Map<string, number>();
  function stateId(entry: unknown) {
    if (!entry || typeof entry !== 'object' || !('Name' in entry) || typeof entry.Name !== 'string') throw new Error('Invalid block palette.');
    if (/^minecraft:(cave_air|air|void_air)$/.test(entry.Name)) return 0;
    const properties: Record<string, string> = {};
    if ('Properties' in entry && entry.Properties && typeof entry.Properties === 'object') {
      for (const [k,v] of Object.entries(entry.Properties)) if (typeof v === 'string') properties[k] = v;
    }
    const state = { name: entry.Name, properties };
    const key = JSON.stringify(state);
    if (!ids.has(key)) ids.set(key, states.push(state) - 1);
    return ids.get(key)!;
  }
  const left = x - radius, back = z - radius, bottom = y - 8;
  let dataVersion = 0;
  for (let cx = Math.floor(left / 16); cx <= Math.floor((x + radius) / 16); cx++) {
    for (let cz = Math.floor(back / 16); cz <= Math.floor((z + radius) / 16); cz++) {
      try {
        const root = chunk(dir, cx, cz);
        if (!Array.isArray(root.sections)) throw new Error('Expected Java 1.18+ block sections.');
        if (typeof root.DataVersion === 'number') dataVersion = Math.max(dataVersion, root.DataVersion);
        const dx = cx * 16 - left, dz = cz * 16 - back;
        for (const section of root.sections) {
          if (!isCompound(section) || typeof section.Y !== 'number' || !isCompound(section.block_states)) continue;
          const dy = section.Y * 16 - bottom;
          if (dy + 16 <= 0 || dy >= height) continue;
          const { palette, data } = section.block_states;
          if (!Array.isArray(palette) || !palette.length || palette.length > 4096) throw new Error('Invalid section.');
          const lut = palette.map(stateId);
          if (lut.length === 1 && !lut[0]) continue;
          const bits = Math.max(4, Math.ceil(Math.log2(lut.length)));
          const per = Math.floor(64 / bits);
          const words = data instanceof BigInt64Array ? data : undefined;
          if (lut.length > 1 && (!words || words.length < Math.ceil(4096 / per))) throw new Error('Missing block data.');
          const mask = BigInt((1 << bits) - 1);
          for (let j = Math.max(0, -dy); j < Math.min(16, height - dy); j++) {
            for (let k = Math.max(0, -dz); k < Math.min(16, width - dz); k++) {
              for (let i = Math.max(0, -dx); i < Math.min(16, width - dx); i++) {
                const index = j * 256 + k * 16 + i;
                // Anvil pads each long independently, unlike a Litematic bit stream.
                const value = lut.length === 1 ? 0 : Number((words![Math.floor(index / per)]! >> BigInt(index % per * bits)) & mask);
                const id = lut[value];
                if (id === undefined) throw new Error('Invalid block index.');
                cells[dx + i + width * (dz + k + width * (dy + j))] = id;
              }
            }
          }
        }
      } catch (e) { throw new Error('Chunk ' + cx + ', ' + cz + ' — ' + (e as Error).message); }
    }
  }
  if (!cells.some(Boolean)) throw new Error('No blocks found. Check the ground height.');
  return terrainBytes(name, { landscape: 'meadow', field: {
    origin: [-radius, -9, -radius], size: [width, height, width], states, cells,
    regionOf: new Uint16Array(cells.length), regionNames: [name], blockEntities: new Map(), entities: [], warnings: [],
  } }, dataVersion);
}
