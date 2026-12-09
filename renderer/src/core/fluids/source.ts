/**
 * The generated-geometry sources for fluids and portal surfaces: per-cell parts that read the
 * neighbourhood through the mesher's `CellContext`.
 *
 * - `fluidSource`: water and lava blocks (claiming the cell), and the water of waterlogged and
 *   always-watery blocks (kelp, seagrass, bubble columns), drawn on top of the block's model.
 * - `portalSource`: end portal and end gateway surfaces, as portal quads for the starfield material.
 */

import type { BlockModelResolver } from '../blockstates/BlockModelResolver.ts';
import { TRANSLUCENT, SOLID as SOLID_LAYER } from '../mesh/bake.ts';
import { COVERAGE_WORDS, SIDE_WORDS } from '../mesh/coverage.ts';
import type { CellContext, GeometrySource, SourceContext, StatePart } from '../mesh/sources.ts';
import type { BlockState, BlockVolume } from '../types.ts';
import { blockFacts } from './blockFacts.ts';
import { emitFluid, FluidQuadScratch, type FluidLook, type FluidNeighbourhood } from './fluidGeometry.ts';
import { fluidOf, isFluidBlock, kindOf, WATER } from './fluidState.ts';
import { emitEndGateway, emitEndPortal } from './portal.ts';
import { readBlockTag } from './tags.ts';

const ALL_SIDES = 0x3f;

/** Per-volume lookups by state index. */
interface VolumeTables {
  readonly fluid: Uint8Array;
  readonly facts: Uint8Array;
  /** Bit d: side d fully covered; from the coverage the tables were last given. */
  readonly fullSides: Uint8Array;
  coverage: Uint32Array | undefined;
  readonly indexOf: Map<BlockState, number>;
}

function buildTables(volume: BlockVolume, resolver: BlockModelResolver | undefined, blocksFlow: ReadonlySet<string>): VolumeTables {
  const n = volume.states.length;
  const fluid = new Uint8Array(n);
  const facts = new Uint8Array(n);
  const indexOf = new Map<BlockState, number>();
  volume.states.forEach((state, s) => {
    indexOf.set(state, s);
    fluid[s] = fluidOf(state);
    if (resolver !== undefined) facts[s] = blockFacts(state, resolver.resolve(state), blocksFlow);
  });
  return { fluid, facts, fullSides: new Uint8Array(n), coverage: undefined, indexOf };
}

function refreshCoverage(tables: VolumeTables, coverage: Uint32Array | undefined): void {
  if (tables.coverage === coverage) return;
  tables.coverage = coverage;
  tables.fullSides.fill(0);
  if (coverage === undefined) return;
  for (let s = 0; s < tables.fullSides.length; s++) {
    let mask = 0;
    for (let d = 0; d < 6; d++) {
      let all = -1;
      const base = s * COVERAGE_WORDS + d * SIDE_WORDS;
      for (let w = 0; w < SIDE_WORDS; w++) all &= coverage[base + w]!;
      if (all === -1) mask |= 1 << d;
    }
    tables.fullSides[s] = mask;
  }
}

/**
 * Whether side `side` of the coverage at `base` hides faces from the bottom of the side up to
 * `rows` sixteenths (`coverage.ts` grid: x sides are y × z, z sides x × y, so "rows" are whole
 * words on x sides and the low bits of each 16-bit run on z sides). False when nothing is covered.
 */
export function sideCovers(coverage: Uint32Array, base: number, side: number, rows: number): boolean {
  let any = 0;
  for (let w = 0; w < SIDE_WORDS; w++) any |= coverage[base + w]!;
  if (any === 0) return false;
  const axis = side >> 1; // 0: y, 1: z, 2: x
  const r = axis === 0 ? 16 : Math.min(16, Math.max(0, rows));
  if (axis === 2) {
    // x sides: bit = y * 16 + z, so rows below r are the first r * 16 bits.
    const bits = r * 16;
    for (let w = 0; w < SIDE_WORDS; w++) {
      const need = bits >= (w + 1) * 32 ? -1 : bits <= w * 32 ? 0 : (1 << (bits - w * 32)) - 1;
      if ((coverage[base + w]! & need) !== need) return false;
    }
    return true;
  }
  // z sides (bit = x * 16 + y) and y sides (r = 16).
  const half = r >= 16 ? 0xffff : (1 << r) - 1;
  const need = (half | (half << 16)) | 0;
  for (let w = 0; w < SIDE_WORDS; w++) if ((coverage[base + w]! & need) !== need) return false;
  return true;
}

/** A `FluidNeighbourhood` over the current cell; rebound for each cell. */
class CellNeighbourhood implements FluidNeighbourhood {
  private cell!: CellContext;
  private tables!: VolumeTables;

  bind(cell: CellContext, tables: VolumeTables): void {
    this.cell = cell;
    this.tables = tables;
    refreshCoverage(tables, cell.coverage);
  }

  index(dx: number, dy: number, dz: number): number {
    const cell = this.cell;
    if (cell.stateIndexAt !== undefined) return cell.stateIndexAt(dx, dy, dz);
    return this.tables.indexOf.get(cell.stateAt(dx, dy, dz)) ?? 0;
  }

  fluid(dx: number, dy: number, dz: number): number {
    return this.tables.fluid[this.index(dx, dy, dz)]!;
  }

  facts(dx: number, dy: number, dz: number): number {
    return this.tables.facts[this.index(dx, dy, dz)]!;
  }

  solidRender(dx: number, dy: number, dz: number): boolean {
    return this.tables.fullSides[this.index(dx, dy, dz)] === ALL_SIDES;
  }

  covers(dx: number, dy: number, dz: number, side: number, rows: number): boolean {
    const coverage = this.tables.coverage;
    if (coverage === undefined) return false;
    const s = this.index(dx, dy, dz);
    if (((this.tables.fullSides[s]! >> side) & 1) === 1) return true;
    return sideCovers(coverage, s * COVERAGE_WORDS + side * SIDE_WORDS, side, rows);
  }
}

function tablesCache(resolver: BlockModelResolver | undefined, blocksFlow: ReadonlySet<string>): (volume: BlockVolume) => VolumeTables {
  const cache = new WeakMap<BlockVolume, VolumeTables>();
  return (volume) => {
    let tables = cache.get(volume);
    if (tables === undefined) cache.set(volume, (tables = buildTables(volume, resolver, blocksFlow)));
    return tables;
  };
}

const WATER_STATE: BlockState = { name: 'minecraft:water', properties: {} };

/** Water and lava, and the water in waterlogged blocks. */
export function fluidSource(context: Pick<SourceContext, 'resolver' | 'assets' | 'tint'>): GeometrySource {
  const blocksFlow = readBlockTag(context.assets, 'minecraft:blocks_fluid_flow');
  const tablesFor = tablesCache(context.resolver, blocksFlow);
  const neighbourhood = new CellNeighbourhood();
  const scratch = new FluidQuadScratch();
  const water: FluidLook = {
    still: 'minecraft:block/water_still',
    flowing: 'minecraft:block/water_flow',
    overlay: 'minecraft:block/water_overlay',
    layer: TRANSLUCENT,
    tint: context.tint(WATER_STATE, 0),
    emission: 0,
  };
  const lava: FluidLook = {
    still: 'minecraft:block/lava_still',
    flowing: 'minecraft:block/lava_flow',
    overlay: undefined,
    layer: SOLID_LAYER,
    tint: -1,
    emission: 15,
  };
  const part = (look: FluidLook): StatePart => ({
    kind: 'cell',
    textures: [look.still, look.flowing, ...(look.overlay === undefined ? [] : [look.overlay])],
    emit(cell, out) {
      neighbourhood.bind(cell, tablesFor(cell.volume));
      emitFluid(neighbourhood, look, out, scratch);
    },
  });
  const waterPart = part(water);
  const lavaPart = part(lava);
  return {
    name: 'fluids',
    resolve(state) {
      const code = fluidOf(state);
      if (code === 0) return undefined;
      const fluidPart = kindOf(code) === WATER ? waterPart : lavaPart;
      return isFluidBlock(state) ? { part: fluidPart } : { part: fluidPart, adds: true };
    },
  };
}

/** End portal and end gateway surfaces. */
export function portalSource(): GeometrySource {
  const tablesFor = tablesCache(undefined, new Set());
  const neighbourhood = new CellNeighbourhood();
  const hides = (dx: number, dy: number, dz: number, side: number) => neighbourhood.covers(dx, dy, dz, side, 16);
  const endPortal: StatePart = { kind: 'cell', textures: [], emit: (_cell, out) => emitEndPortal(out) };
  const endGateway: StatePart = {
    kind: 'cell',
    textures: [],
    emit(cell, out) {
      neighbourhood.bind(cell, tablesFor(cell.volume));
      emitEndGateway(hides, out);
    },
  };
  return {
    name: 'portal surfaces',
    resolve(state) {
      if (state.name === 'minecraft:end_portal') return { part: endPortal };
      if (state.name === 'minecraft:end_gateway') return { part: endGateway };
      return undefined;
    },
  };
}
