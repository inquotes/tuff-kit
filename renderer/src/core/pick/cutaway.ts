import type { BlockVolume } from '../types.ts';
import { buildMask } from './mask.ts';

// Inclusive endpoints in merged volume cells, even for negative Region offsets.
type CellBox = readonly [number, number, number, number, number, number];
export interface Cutaway {
  layers?: readonly [number, number];
  hiddenRegions?: string[];
  keep?: CellBox[];
  hide?: CellBox[];
}

/** A Viewer mask, plus the bounds to frame. The original states and entity data stay in place. */
export function cutaway(volume: BlockVolume, selection: Cutaway) {
  if (!selection || typeof selection !== 'object' || Array.isArray(selection)) throw Error('Expected a cutaway selection.');
  for (const [key, value] of Object.entries(selection)) {
    if (!['layers', 'hiddenRegions', 'keep', 'hide'].includes(key) || !Array.isArray(value)) {
      throw Error('Check cutaway selection field: ' + key);
    }
  }
  const [sx, sy, sz] = volume.size;
  const layers = selection.layers ?? [0, sy - 1];
  const [minY, maxY] = layers;
  if (layers.length !== 2 || !layers.every(Number.isInteger) || minY < 0 || minY > maxY || maxY >= sy) {
    throw Error('Check cutaway layers against this Version.');
  }
  const hiddenRegions = new Set((selection.hiddenRegions ?? []).map(name => {
    const index = volume.regionNames.indexOf(name);
    if (index < 0) throw Error(`Missing Region "${name}". Check this Version.`);
    return index;
  }));
  const base = buildMask(volume, { minY, maxY, hiddenRegions });
  const hidden = new Uint8Array(volume.cells.length);
  const mark = (boxes: CellBox[], value: number) => {
    for (const box of boxes) {
      const [x0, y0, z0, x1, y1, z1] = box;
      if (box.length !== 6 || !box.every(Number.isInteger) || x0 < 0 || y0 < 0 || z0 < 0 ||
          x1 >= sx || y1 >= sy || z1 >= sz || x0 > x1 || y0 > y1 || z0 > z1) {
        throw Error(`Check cutaway box [${box}] against this Version.`);
      }
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          const row = (y * sz + z) * sx;
          hidden.fill(value, row + x0, row + x1 + 1);
        }
      }
    }
  };
  if (selection.keep) {
    hidden.fill(1);
    mark(selection.keep, 0);
  }
  mark(selection.hide ?? [], 1);
  if (base) for (let i = 0; i < base.length; i++) if (base[i]) hidden[i] = 1;

  const min: [number, number, number] = [sx, sy, sz], max: [number, number, number] = [0, 0, 0];
  function include(x: number, y: number, z: number) {
    if (x < 0 || x >= sx || z < 0 || z >= sz) return;
    if (hidden[(y * sz + z) * sx + x] !== 0) return;
    min[0] = Math.min(min[0], x);
    min[1] = Math.min(min[1], y);
    min[2] = Math.min(min[2], z);
    max[0] = Math.max(max[0], x + 1);
    max[1] = Math.max(max[1], y + 1);
    max[2] = Math.max(max[2], z + 1);
  }
  for (let i = 0; i < volume.cells.length; i++) {
    if (volume.cells[i]) include(i % sx, Math.floor(i / (sx * sz)), Math.floor(i / sx) % sz);
  }
  for (const { pos: [x, y, z] } of volume.entities) include(Math.floor(x), Math.floor(y), Math.floor(z));
  if (!max[0]) throw Error('Empty cutaway. Adjust the visible geometry.');
  return { hidden, min, max };
}
