import { TERRAIN_CELLS } from '../../core/landscapes.ts';
import { gzipSync, gunzipSync } from 'fflate';
import type { BlockVolume } from '../../core/types.ts';
import type { TuffkitApi } from '../../preload/api.ts';

// The generator palette fits in one byte. Cache block IDs, not GPU resources or lighting.
export function packTerrain(field: BlockVolume): Uint8Array {
  const { size, states, regionNames, origin, cells } = field;
  const header = new TextEncoder().encode(JSON.stringify({ size, states, regionNames, origin }) + '\n');
  const raw = new Uint8Array(header.length + cells.length);
  raw.set(header);
  raw.set(cells, header.length);
  return gzipSync(raw, { level: 1 });
}

export function unpackTerrain(bytes: Uint8Array): BlockVolume {
  const lengthHint = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(bytes.byteLength - 4, true);
  if (!lengthHint || lengthHint > TERRAIN_CELLS + 100_000) throw new Error('Invalid terrain cache size.');
  const raw = gunzipSync(bytes, { out: new Uint8Array(lengthHint) });
  const start = raw.indexOf(10);
  const { size, states, regionNames, origin } = JSON.parse(new TextDecoder().decode(raw.subarray(0, start)));
  const length = raw.length - start - 1;
  if (start < 0 || !Array.isArray(states) || states.length > 256 || size[0] * size[1] * size[2] !== length ||
      !Array.isArray(origin) || !Array.isArray(regionNames)) throw new Error('Invalid terrain cache.');
  return { size, states, regionNames, origin: [origin[0], origin[1], origin[2]], cells: Uint32Array.from(raw.subarray(start + 1)),
    regionOf: new Uint16Array(length), blockEntities: new Map(), entities: [], warnings: [] };
}

export async function prepareTerrain(api: TuffkitApi, schematic: Uint8Array) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', schematic.slice().buffer));
  const id = Array.from(hash, n => n.toString(16).padStart(2, '0')).join('');
  const entries = await api.terrainCache(id).catch(() => []);
  const cache = new Map(entries.map(e => [e.key, e.bytes]));
  return (scene: string, create: () => BlockVolume) => {
    const key = 'v2-' + scene.replaceAll('/', '-');
    const hit = cache.get(key);
    if (hit) {
      try { return unpackTerrain(hit); } catch { cache.delete(key); }
    }
    const field = create();
    if (field.states.length <= 256 && field.cells.length <= TERRAIN_CELLS) {
      const bytes = packTerrain(field);
      if (cache.size >= 32) cache.delete(cache.keys().next().value!);
      cache.set(key, bytes);
      void api.terrainCache(id, { key, bytes }).catch(() => {});
    }
    return field;
  };
}
