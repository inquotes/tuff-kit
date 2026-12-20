import { buildVolume, parseLitematic, writeLitematic } from './schematic/index.ts';
import { landscapes, type Photo } from './photo.ts';
import { landscapeReach, TERRAIN_CELLS } from './landscapes.ts';
import type { BlockVolume, Vec3 } from './types.ts';

export interface Terrain {
  field: BlockVolume;
  landscape: Photo['landscape'];
}

/** The anchor is the centre of the clearing at the feet of the Build. Only scenery is written. */
export function terrainBytes(name: string, terrain: Terrain, dataVersion: number): Uint8Array {
  const { field, landscape } = terrain;
  return writeLitematic({ name, author: 'tuff-kit', description: 'tuff-kit terrain/' + landscape, dataVersion,
    regions: [{ name, size: field.size, origin: field.origin, states: field.states, cells: field.cells }] });
}

export function readLandscape(bytes: Uint8Array, ground?: number): Terrain & { dataVersion: number } {
  const schematic = parseLitematic(bytes);
  const extent = [0,1,2].map(axis => {
    let min = Infinity, max = -Infinity;
    for (const r of schematic.regions) {
      min = Math.min(min, r.origin[axis]!);
      max = Math.max(max, r.origin[axis]! + r.size[axis]!);
    }
    return max - min;
  });
  if (!schematic.regions.length || extent.reduce((n, dim) => n * dim, 1) > TERRAIN_CELLS) {
    throw new Error('Landscape must contain 1 to 12,000,000 cells.');
  }
  const field = buildVolume(schematic);
  const [w,h,d] = field.size;
  const kind = schematic.description.split('tuff-kit terrain/')[1] as Photo['landscape'] | undefined;
  const anchored = schematic.description.startsWith('tuff-kit terrain/') && kind && Object.hasOwn(landscapes, kind);
  const surface = ground ?? 0;
  if (!Number.isInteger(surface) || surface < 0 || surface >= h) throw new Error('Ground layer is outside the Schematic.');
  const origin: Vec3 = anchored && ground === undefined ? field.origin : [-Math.floor(w / 2), -1 - surface, -Math.floor(d / 2)];
  return { field: { ...field, origin, blockEntities: new Map(), entities: [] },
    landscape: anchored ? kind! : 'meadow', dataVersion: schematic.dataVersion };
}

/** Carve only the footprint in a temporary copy. Rotate the whole mesh so directional blocks stay intact. */
export function placeTerrain(source: BlockVolume, size: Vec3, photo: Photo) {
  const [w,h,d] = source.size;
  const [ox,oy,oz] = source.origin;
  const [width,,depth] = size;
  const cx = Math.floor(width / 2), cz = Math.floor(depth / 2);
  const angle = -photo.rotation * Math.PI / 180;
  const cos = Math.round(Math.cos(angle)), sin = Math.round(Math.sin(angle));
  const x0 = cx + (ox - photo.east) * cos + (oz - photo.south) * sin;
  const z0 = cz + (oz - photo.south) * cos - (ox - photo.east) * sin;
  const cells = source.cells.slice();
  let covered = 0;
  const states = [...source.states];
  const fill = states.push({ name: 'minecraft:grass_block', properties: { snowy: 'false' } }) - 1;
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
    const bx = x0 + (x + .5) * cos + (z + .5) * sin;
    const bz = z0 + (z + .5) * cos - (x + .5) * sin;
    if (bx < 0 || bx >= width || bz < 0 || bz >= depth) continue;
    covered++;
    const offset = x + w * z;
    for (let y = Math.max(0, -oy); y < h; y++) cells[offset + y * w * d] = 0;
    const ground = offset + (-oy - 1) * w * d;
    if (!cells[ground]) cells[ground] = fill;
  }
  if (covered !== width * depth || oy >= 0 || -oy > h) throw new Error('The Build extends outside this landscape. Adjust placement or choose a larger one.');
  const field = { ...source, states, cells, origin: [x0, oy, z0] as Vec3 };
  // Wide Builds may put the camera beyond a fixed snapshot. Extend the ground outside
  // the source bounds, after checking the entire Build fits the original clearing.
  const reach = landscapeReach(size, photo, true);
  const left = Math.max(0, reach.west + ox - photo.east);
  const back = Math.max(0, reach.north + oz - photo.south);
  const sx = left + Math.max(w, photo.east + reach.east - ox + 1);
  const sz = back + Math.max(d, photo.south + reach.south - oz + 1);
  if ((sx === w && sz === d) || sx * h * sz > TERRAIN_CELLS) return { field, angle };
  const padded = new Uint32Array(sx * h * sz);
  const surface = (-oy - 1) * sx * sz;
  padded.fill(fill, surface, surface + sx * sz);
  for (let y = 0; y < h; y++) for (let z = 0; z < d; z++) {
    const row = w * (z + y * d);
    padded.set(cells.subarray(row, row + w), left + sx * (back + z + y * sz));
  }
  const origin: Vec3 = [x0 - left * cos - back * sin, oy, z0 - back * cos + left * sin];
  return { field: { ...field, origin, size: [sx,h,sz] as Vec3, cells: padded, regionOf: new Uint16Array(padded.length) }, angle };
}
