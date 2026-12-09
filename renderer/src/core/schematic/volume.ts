import { NO_REGION, type BlockEntity, type BlockState, type BlockVolume, type Entity, type Schematic, type Vec3 } from '../types.ts';
import { MAX_CELLS, SchematicError } from './litematic.ts';

const AIR: BlockState = { name: 'minecraft:air', properties: {} };

/**
 * Merges all Regions of a Schematic into one dense grid with one state table.
 * Where Regions overlap, the Region later in the file wins every cell it covers,
 * air included, and block entities from the Region that lost a cell are dropped.
 */
export function buildVolume(schematic: Schematic): BlockVolume {
  const { regions } = schematic;
  if (regions.length >= NO_REGION) throw new SchematicError(`Too many Regions (${regions.length}) to merge`);
  const warnings = [...schematic.warnings];

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const r of regions) {
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a]!, r.origin[a]!);
      max[a] = Math.max(max[a]!, r.origin[a]! + r.size[a]!);
    }
  }
  const origin: Vec3 = regions.length > 0 ? [min[0]!, min[1]!, min[2]!] : [0, 0, 0];
  const size: Vec3 = regions.length > 0 ? [max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!] : [0, 0, 0];
  const [sx, sy, sz] = size;
  if (sx * sy * sz > MAX_CELLS) {
    throw new SchematicError(`The Regions span ${size.join('×')} cells, too large to merge into one volume`);
  }

  const table = new StateTable();
  const cells = new Uint32Array(sx * sy * sz);
  const none = NO_REGION; // a local: module bindings can be slow to read in a hot loop
  const regionOf = new Uint16Array(sx * sy * sz).fill(none);
  // Per earlier Region: cells the current Region took over from it, and how many of those changed.
  const overlapped = new Float64Array(regions.length);
  const differed = new Float64Array(regions.length);

  regions.forEach((r, ri) => {
    const remap = Uint32Array.from(r.states, (s) => table.indexOf(s));
    const src = r.cells;
    const [rx, ry, rz] = r.size;
    const ox = r.origin[0] - origin[0];
    const oy = r.origin[1] - origin[1];
    const oz = r.origin[2] - origin[2];
    overlapped.fill(0);
    differed.fill(0);
    for (let y = 0; y < ry; y++) {
      for (let z = 0; z < rz; z++) {
        const s0 = z * rx + y * rx * rz;
        const d0 = ox + (oz + z) * sx + (oy + y) * sx * sz;
        for (let x = 0; x < rx; x++) {
          const dst = d0 + x;
          const state = remap[src[s0 + x]!]!;
          const prev = regionOf[dst]!;
          if (prev !== none) {
            overlapped[prev]!++;
            if (cells[dst] !== state) differed[prev]!++;
          }
          cells[dst] = state;
          regionOf[dst] = ri;
        }
      }
    }
    for (let p = 0; p < ri; p++) {
      if (overlapped[p]! === 0) continue;
      const earlier = regions[p]!.name;
      warnings.push(
        `Regions "${earlier}" and "${r.name}" overlap in ${overlapped[p]} cells; their contents differ in ${differed[p]} of them. "${r.name}", later in the file, wins.`,
      );
    }
  });

  const blockEntities = new Map<number, BlockEntity>();
  const entities: Entity[] = [];
  regions.forEach((r, ri) => {
    const ox = r.origin[0] - origin[0];
    const oy = r.origin[1] - origin[1];
    const oz = r.origin[2] - origin[2];
    for (const be of r.blockEntities) {
      const pos: Vec3 = [be.pos[0] + ox, be.pos[1] + oy, be.pos[2] + oz];
      const index = pos[0] + pos[2] * sx + pos[1] * sx * sz;
      if (regionOf[index] === ri) blockEntities.set(index, { pos, nbt: be.nbt });
    }
    for (const e of r.entities) {
      entities.push({ id: e.id, pos: [e.pos[0] + ox, e.pos[1] + oy, e.pos[2] + oz], nbt: e.nbt });
    }
  });

  return {
    origin,
    size,
    states: table.states,
    cells,
    regionOf,
    regionNames: regions.map((r) => r.name),
    blockEntities,
    entities,
    warnings,
  };
}

/** Deduplicates block states by name and properties; air is always index 0. */
class StateTable {
  readonly states: BlockState[] = [AIR];
  private readonly byKey = new Map<string, number>([[keyOf(AIR), 0]]);

  indexOf(state: BlockState): number {
    const key = keyOf(state);
    let index = this.byKey.get(key);
    if (index === undefined) {
      index = this.states.length;
      this.states.push(state);
      this.byKey.set(key, index);
    }
    return index;
  }
}

function keyOf(state: BlockState): string {
  const props = Object.keys(state.properties)
    .sort()
    .map((k) => `${k}=${state.properties[k]}`)
    .join(',');
  return `${state.name}[${props}]`;
}
