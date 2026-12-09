/**
 * Meshing a whole BlockVolume: every block's baked quads, culled against its neighbours and lit
 * as the game does, written into per-layer typed arrays.
 *
 * `VolumeMesher` does the per-state work once (baking, coverage, tints, light facts) and the
 * light field once per load (`light()`); it can then mesh the volume as often as needed, e.g.
 * each time the visibility mask changes. Light follows the mask: hidden cells count as air, so a
 * room or cave the cut opens up is lit as if it had been dug out (the purpose of cutting is to see
 * inside). Light fields for recent masks are kept, so stepping back and forth is cheap.
 *
 * Lighting (see `lighting.ts`): JSON-model quads get the game's smooth lighting with ambient
 * occlusion unless the block emits light or its first model part has `ambientocclusion: false`,
 * which take flat lighting; per-cell quads take the light of their own cell like block entities,
 * or smooth light when they ask for it (`CellQuad.lighting`).
 */

import { pickWeighted } from '../blockstates/random.ts';
import type { ModelAlternative } from '../blockstates/BlockModelResolver.ts';
import { buildLightTables, computeLight, type LightField, type LightTables } from '../light/index.ts';
import { MISSING_TEXTURE } from '../models/index.ts';
import type { BlockVolume, ResolvedModel, Vec3 } from '../types.ts';
import { bakeModel, CARDINAL_SHADE, QUAD_FLOATS, SHADE_BYTES, type BakedModel, type TextureLookup } from './bake.ts';
import { LayerWriter, LITTLE_ENDIAN, packRgba, type MeshBuffers } from './buffers.ts';
import { addCoverage, COVERAGE_WORDS, emptySides, fullSides, SIDE_WORDS, sideWithin } from './coverage.ts';
import { DOWN, EAST, NORTH, OPPOSITE, SOUTH, UP, WEST } from './directions.ts';
import {
  AO_BY_DARK,
  AO_REMAP,
  AO_WEIGHT_INDEX,
  as8Bit,
  CELL_DARK,
  CELL_EMISSIVE,
  CELL_SOLID,
  CellLight,
  paddedLight,
  scaleChannel,
  SHAPE_BOUNDARY,
  SHAPE_FLAT,
  SHAPE_PARTIAL,
  smoothWeightedBlend,
  withEmission,
} from './lighting.ts';
import { barsConnections, canOcclude, isInBarsTag, selfCullOf } from './occlusion.ts';
import { blockOffset, offsetOf, type BlockOffset } from './offsets.ts';
import type { CellContext, CellQuad, QuadSink, StatePart } from './sources.ts';
import { MISSING_CUBE } from '../models/missing.ts';
import { PortalWriter } from '../fluids/portal.ts';
import type { TintResolver } from '../tint/index.ts';

export type { TintResolver } from '../tint/index.ts';

/** Baked models by the alternative they came from; valid for one texture lookup (atlas). */
export type BakeCache = Map<ModelAlternative | string, BakedModel>;

export interface VolumeMesherOptions {
  /** Reuse bakes across loads that share an atlas. */
  readonly bakeCache?: BakeCache;
  /** Geometry not tied to a cell (entities, see `src/core/entities`), baked once and re-emitted by every `mesh`. */
  readonly entities?: readonly FreeQuads[];
}

/** Quads in volume coordinates, lit flat from one cell like the game lights an entity. */
export interface FreeQuads {
  /** Cell index (as `volume.cells`) whose mask byte hides these quads; -1 for never hidden. */
  readonly hiddenBy: number;
  /** Volume cell whose light they take; clamped to the one-cell border around the volume. */
  readonly lightCell: Vec3;
  /** Sky and block light (0–15) used instead of the cell's. */
  readonly light?: readonly [sky: number, block: number];
  /** Block light raised to at least this. */
  readonly minBlockLight?: number;
  readonly quads: readonly CellQuad[];
}

export interface MeshOptions {
  /** One byte per cell, non-zero = hidden: no geometry, and counts as air for its neighbours' culling and occlusion. */
  readonly hidden?: Uint8Array;
}

/** Self-cull rule codes. */
const SELF_NONE = 0;
const SELF_SAME = 1;
const SELF_BARS = 2;
const SELF_VERTICAL = 3;

interface RandomPart {
  readonly multipart: boolean;
  readonly alternatives: readonly { readonly weight: number; readonly baked: BakedModel }[];
}

type CellPart = Extract<StatePart, { kind: 'cell' }>;

const UNKNOWN_MODEL: ResolvedModel = { id: 'tuff-kit:unknown_block', elements: MISSING_CUBE, ambientOcclusion: true, textures: { particle: MISSING_TEXTURE } };

/** Directional shade as the float `ARGB.scaleRGB` multiplies by. */
const SHADE_F32 = Float32Array.from(CARDINAL_SHADE);

// Per-quad scratch, reused (no allocation in the loop).
const LIGHT4 = new Int32Array(4);
const DARK4 = new Uint8Array(4);
const VERTEX_LIGHT = new Int32Array(4);

/** Byte budget for light fields kept for recent masks (each: its mask plus a padded light grid). */
const MASKED_LIGHT_BUDGET = 96 * 1024 * 1024;
const MASKED_LIGHT_MAX = 16;

interface MaskedLight {
  readonly hash: number;
  readonly mask: Uint8Array;
  readonly light: Uint8Array;
}

export class VolumeMesher {
  readonly volume: BlockVolume;
  private readonly textures: TextureLookup;
  private readonly entities: readonly FreeQuads[] | undefined;
  /** Per state: models drawn the same at every position (single-alternative parts). */
  private readonly fixed: (readonly BakedModel[] | undefined)[] = [];
  /** Per state: parts that pick an alternative per position. */
  private readonly random: (readonly RandomPart[] | undefined)[] = [];
  private readonly cellParts: (readonly CellPart[] | undefined)[] = [];
  /** Per state: 1 when anything is drawn. */
  private readonly draws: Uint8Array;
  /** Per state × 6 sides × 8 words. */
  private readonly coverage: Uint32Array;
  private readonly solid: Uint8Array;
  private readonly emptySide: Uint8Array;
  private readonly selfCull: Uint8Array;
  private readonly blockId: Int32Array;
  private readonly bars: Uint8Array;
  private readonly barsTag: Uint8Array;
  private readonly offsets: (BlockOffset | undefined)[] = [];
  /** Per state: packed RGBA vertex colour by (tintIndex + 1) × 6 + shade direction (flat lighting, no AO). */
  private readonly colors: Uint32Array[] = [];
  /** Per state: the same × 5 + number of dark AO samples (0–4), for full faces with ambient occlusion. */
  private readonly colorsAO: Uint32Array[] = [];
  /** Per state: the tint colour by tintIndex + 1 (0xRRGGBB, or -1 for none). */
  private readonly tints: Int32Array[] = [];
  /** Per state: 1 when its first model part asks for ambient occlusion. */
  private readonly modelAO: Uint8Array;
  /** Per state: 1 when it was drawn as an Unknown block. */
  private readonly unknown: Uint8Array;

  // Light facts, filled by `light()`.
  private tables: LightTables | undefined;
  private field: LightField | undefined;
  private baseLight: Uint8Array | undefined;
  /** Per state: CELL_* flags. */
  private stateFlags: Uint8Array = new Uint8Array(0);
  /** Per state: 1 for smooth lighting with AO (model asks for it and the block emits no light). */
  private smoothAO: Uint8Array = new Uint8Array(0);
  /** Per state: whether inset faces flat in their axis still count as on the boundary (`isCollisionShapeFullBlock`, approximated). */
  private fullCollision: Uint8Array = new Uint8Array(0);
  private emission: Uint8Array = new Uint8Array(0);
  /** Padded flags of the whole volume without a mask, kept for re-meshing without one. */
  private unmaskedFlags: Uint8Array | undefined;
  /** Padded light for recent masks, most recently used last. */
  private maskedLights: MaskedLight[] = [];
  /** Light fields computed for masks so far (for tests and the console). */
  maskedLightComputations = 0;

  constructor(volume: BlockVolume, parts: readonly (readonly StatePart[])[], textures: TextureLookup, tint: TintResolver, options: VolumeMesherOptions = {}) {
    if (!LITTLE_ENDIAN) throw new Error('The mesher assumes a little-endian machine');
    this.volume = volume;
    this.textures = textures;
    this.entities = options.entities;
    const n = volume.states.length;
    this.draws = new Uint8Array(n);
    this.coverage = new Uint32Array(n * COVERAGE_WORDS);
    this.solid = new Uint8Array(n);
    this.emptySide = new Uint8Array(n).fill(0x3f);
    this.selfCull = new Uint8Array(n);
    this.blockId = new Int32Array(n);
    this.bars = new Uint8Array(n);
    this.barsTag = new Uint8Array(n);
    this.modelAO = new Uint8Array(n);
    this.unknown = new Uint8Array(n);
    const cache = options.bakeCache ?? new Map();
    const bake = (key: ModelAlternative | string, model: ResolvedModel, placement: ModelAlternative['placement']): BakedModel => {
      let baked = cache.get(key);
      if (baked === undefined) {
        baked = bakeModel(model, placement, textures);
        cache.set(key, baked);
      }
      return baked;
    };
    const blockIds = new Map<string, number>();

    for (let s = 0; s < n; s++) {
      const state = volume.states[s]!;
      const fixed: BakedModel[] = [];
      const random: RandomPart[] = [];
      const cells: CellPart[] = [];
      let firstAO: boolean | undefined;
      for (const part of parts[s] ?? []) {
        if (part.kind === 'model') {
          firstAO ??= part.models.parts[0]?.[0]?.model.ambientOcclusion ?? true;
          for (const alternatives of part.models.parts) {
            if (alternatives.length === 1) fixed.push(bake(alternatives[0], alternatives[0].model, alternatives[0].placement));
            else {
              random.push({
                multipart: part.models.multipart,
                alternatives: alternatives.map((alt) => ({ weight: alt.weight, baked: bake(alt, alt.model, alt.placement) })),
              });
            }
          }
        } else if (part.kind === 'unknown') {
          firstAO ??= true;
          this.unknown[s] = 1;
          fixed.push(bake('\0unknown', UNKNOWN_MODEL, { model: UNKNOWN_MODEL.id, x: 0, y: 0, z: 0, uvlock: false }));
        } else if (part.kind === 'cell') {
          cells.push(part);
        }
      }
      this.modelAO[s] = firstAO === false ? 0 : 1;
      if (fixed.length > 0) this.fixed[s] = fixed;
      if (random.length > 0) this.random[s] = random;
      if (cells.length > 0) this.cellParts[s] = cells;
      if (fixed.length + random.length + cells.length > 0) this.draws[s] = 1;

      // What the block hides of its neighbours: its opaque geometry, if the block can occlude.
      if (canOcclude(state.name)) {
        const offset = s * COVERAGE_WORDS;
        for (const model of fixed) addCoverage(model, this.coverage, offset);
        for (const part of random) addCoverage(part.alternatives[0]!.baked, this.coverage, offset);
        this.emptySide[s] = emptySides(this.coverage, offset);
        this.solid[s] = fullSides(this.coverage, offset) === 0x3f ? 1 : 0;
      }

      const rule = selfCullOf(state.name).kind;
      this.selfCull[s] = rule === 'same-block' ? SELF_SAME : rule === 'bars' ? SELF_BARS : rule === 'vertical-same-block' ? SELF_VERTICAL : SELF_NONE;
      let id = blockIds.get(state.name);
      if (id === undefined) blockIds.set(state.name, (id = blockIds.size));
      this.blockId[s] = id;
      if (rule === 'bars') {
        this.bars[s] = barsConnections(state);
        this.barsTag[s] = isInBarsTag(state.name) ? 1 : 0;
      }
      this.offsets[s] = offsetOf(state.name);

      // Vertex colours: gray(shade) × tint (flat), and gray(ao) scaled by shade × tint (smooth), per tint index used.
      let maxTint = -1;
      const models = [...fixed, ...random.flatMap((p) => p.alternatives.map((a) => a.baked))];
      for (const model of models) for (let q = 0; q < model.quadCount; q++) maxTint = Math.max(maxTint, model.tintIndex[q]!);
      const table = new Uint32Array((maxTint + 2) * 6);
      const tableAO = new Uint32Array((maxTint + 2) * 6 * 5);
      const tints = new Int32Array(maxTint + 2);
      for (let t = -1; t <= maxTint; t++) {
        const color = t < 0 ? -1 : tint(state, t);
        tints[t + 1] = color;
        for (let d = 0; d < 6; d++) {
          table[(t + 1) * 6 + d] = tinted(SHADE_BYTES[d]!, color);
          for (let dark = 0; dark <= 4; dark++) {
            tableAO[((t + 1) * 6 + d) * 5 + dark] = tinted(scaleChannel(as8Bit(AO_BY_DARK[dark]!), SHADE_F32[d]!), color);
          }
        }
      }
      this.colors[s] = table;
      this.colorsAO[s] = tableAO;
      this.tints[s] = tints;
    }
  }

  /**
   * Whether a face of block state `a` with cullface `dir` is hidden by neighbour state `b`
   * (`Block.shouldRenderFace`): never by air or a non-occluding neighbour, always by a full
   * cube, by the self-culling rules, and otherwise when `a`'s whole side lies within `b`'s
   * touching side.
   */
  culls(a: number, b: number, dir: number): boolean {
    if (b === 0) return false;
    if (this.solid[b] === 1) return true;
    const self = this.selfCull[a]!;
    if (self !== SELF_NONE && this.skipsAgainst(self, a, b, dir)) return true;
    const opposite = OPPOSITE[dir]!;
    if ((this.emptySide[b]! >> opposite) & 1) return false;
    if ((this.emptySide[a]! >> dir) & 1) return false;
    return sideWithin(this.coverage, a * COVERAGE_WORDS + dir * SIDE_WORDS, b * COVERAGE_WORDS + opposite * SIDE_WORDS);
  }

  private skipsAgainst(rule: number, a: number, b: number, dir: number): boolean {
    const same = this.blockId[a] === this.blockId[b];
    switch (rule) {
      case SELF_SAME:
        return same;
      case SELF_VERTICAL:
        return same && (dir === UP || dir === DOWN);
      case SELF_BARS: {
        if (!same && !(this.barsTag[a] === 1 && this.barsTag[b] === 1)) return false;
        if (dir === UP || dir === DOWN) return true;
        return ((this.bars[a]! >> dir) & 1) === 1 && ((this.bars[b]! >> OPPOSITE[dir]!) & 1) === 1;
      }
      default:
        return false;
    }
  }

  /**
   * The per-state light facts: the game's for vanilla blocks; Unknown blocks (drawn as opaque
   * magenta cubes) and other blocks whose model is a full opaque cube count as stone.
   */
  lightTables(): LightTables {
    if (this.tables !== undefined) return this.tables;
    const tables = buildLightTables(this.volume.states, (_state, i) => ({ fullOpaqueCube: this.solid[i] === 1 }));
    for (let s = 0; s < this.unknown.length; s++) {
      if (this.unknown[s] !== 1) continue;
      tables.dampening[s] = 15;
      tables.emission[s] = 0;
      tables.occlusion[s] = 0;
      tables.solid[s] = 1;
      tables.shade[s] = Math.fround(0.2);
      tables.emissive[s] = 0;
    }
    this.tables = tables;
    return tables;
  }

  /** The light field of the whole volume (nothing hidden), computed on the first call. */
  light(): LightField {
    if (this.field !== undefined) return this.field;
    const tables = this.lightTables();
    const { size, cells } = this.volume;
    const field = computeLight({ size, cells, dampening: tables.dampening, emission: tables.emission, occlusion: tables.occlusion });
    const n = this.volume.states.length;
    const flags = new Uint8Array(n);
    const smooth = new Uint8Array(n);
    const full = new Uint8Array(n);
    for (let s = 0; s < n; s++) {
      const dark = tables.shade[s]! < 1;
      flags[s] = (tables.solid[s] ? CELL_SOLID : 0) | (dark ? CELL_DARK : 0) | (tables.emissive[s] ? CELL_EMISSIVE : 0);
      smooth[s] = this.modelAO[s] === 1 && tables.emission[s] === 0 ? 1 : 0;
      // isCollisionShapeFullBlock: every full opaque cube, and the non-solid full-shape blocks
      // with dark AO shade (leaves, shulker boxes, spawners…). Glass-like blocks are left out;
      // they have no inset faces for it to matter.
      full[s] = tables.solid[s] === 1 || dark ? 1 : 0;
    }
    this.stateFlags = flags;
    this.smoothAO = smooth;
    this.fullCollision = full;
    this.emission = tables.emission;
    this.baseLight = paddedLight(field);
    this.field = field;
    return field;
  }

  mesh(options: MeshOptions = {}): MeshBuffers {
    const { volume } = this;
    const { cells } = volume;
    const hidden = options.hidden;
    if (hidden !== undefined && hidden.length !== cells.length) throw new Error(`Visibility mask has ${hidden.length} cells; the volume has ${cells.length}`);
    this.light();
    const cellLight = this.cellLight(hidden, hidden === undefined ? this.baseLight! : this.maskedLight(hidden));
    const [sx, sy, sz] = volume.size;
    const [ox, oy, oz] = volume.origin;
    const sxz = sx * sz;
    const writers = [new LayerWriter(4096), new LayerWriter(1024), new LayerWriter(1024)] as const;
    const neighbours = new Int32Array(6);
    const offset = new Float32Array(3);
    const cellSink = new CellSink(this.textures, writers, cellLight);
    const { px, layer } = cellLight;

    for (let y = 0; y < sy; y++) {
      for (let z = 0; z < sz; z++) {
        let i = y * sxz + z * sx;
        let p = (y + 1) * layer + (z + 1) * px + 1;
        for (let x = 0; x < sx; x++, i++, p++) {
          const s = cells[i]!;
          if (this.draws[s] !== 1) continue;
          if (hidden !== undefined && hidden[i] !== 0) continue;

          neighbours[DOWN] = y > 0 ? cellOrAir(cells, hidden, i - sxz) : 0;
          neighbours[UP] = y < sy - 1 ? cellOrAir(cells, hidden, i + sxz) : 0;
          neighbours[NORTH] = z > 0 ? cellOrAir(cells, hidden, i - sx) : 0;
          neighbours[SOUTH] = z < sz - 1 ? cellOrAir(cells, hidden, i + sx) : 0;
          neighbours[WEST] = x > 0 ? cellOrAir(cells, hidden, i - 1) : 0;
          neighbours[EAST] = x < sx - 1 ? cellOrAir(cells, hidden, i + 1) : 0;

          const blockOff = this.offsets[s];
          if (blockOff !== undefined) blockOffset(blockOff, ox + x, oz + z, offset);
          const qx = blockOff === undefined ? x : x + offset[0]!;
          const qy = blockOff === undefined ? y : y + offset[1]!;
          const qz = blockOff === undefined ? z : z + offset[2]!;

          const fixed = this.fixed[s];
          if (fixed !== undefined) for (const model of fixed) this.emit(model, s, neighbours, qx, qy, qz, writers, cellLight, p);
          const random = this.random[s];
          if (random !== undefined) {
            for (const part of random) {
              const picked = pickWeighted(part.alternatives, ox + x, oy + y, oz + z, part.multipart);
              this.emit(picked.baked, s, neighbours, qx, qy, qz, writers, cellLight, p);
            }
          }
          const cellParts = this.cellParts[s];
          if (cellParts !== undefined) {
            const context = this.cellContext(x, y, z, i, hidden);
            cellSink.at(qx, qy, qz, p, this.fullCollision[s] === 1);
            for (const part of cellParts) part.emit(context, cellSink);
          }
        }
      }
    }
    if (this.entities !== undefined) this.emitEntities(this.entities, hidden, cellLight, cellSink);
    return { layers: [writers[0].finish(), writers[1].finish(), writers[2].finish()], portals: cellSink.portals.finish() };
  }

  /** Entity quads: skipped when the mask hides their cell, else lit flat from their light cell. */
  private emitEntities(entities: readonly FreeQuads[], hidden: Uint8Array | undefined, cellLight: CellLight, sink: CellSink): void {
    const [sx, sy, sz] = this.volume.size;
    const clamp = (v: number, max: number) => (v < -1 ? -1 : v > max ? max : v);
    for (const group of entities) {
      if (hidden !== undefined && group.hiddenBy >= 0 && hidden[group.hiddenBy] !== 0) continue;
      const [lx, ly, lz] = group.lightCell;
      const p = (clamp(ly, sy) + 1) * cellLight.layer + (clamp(lz, sz) + 1) * cellLight.px + clamp(lx, sx) + 1;
      let coords = group.light === undefined ? cellLight.coords(p) : (group.light[1] << 4) | (group.light[0] << 20);
      if (group.minBlockLight !== undefined && ((coords >> 4) & 15) < group.minBlockLight) coords = (coords & ~0xff) | (group.minBlockLight << 4);
      sink.at(0, 0, 0, p, false);
      sink.fixedLight = coords;
      for (let i = 0; i < group.quads.length; i++) sink.quad(group.quads[i]!);
    }
    sink.fixedLight = -1;
  }

  /**
   * The padded light grid with the hidden cells taken out: the light engine run again with each
   * hidden cell as air. The whole volume's light when only air is hidden; a kept one when this
   * mask was seen recently.
   */
  private maskedLight(hidden: Uint8Array): Uint8Array {
    const { cells, size } = this.volume;
    let hidesBlocks = false;
    let hash = 0x811c9dc5;
    for (let i = 0; i < hidden.length; i++) {
      if (hidden[i] === 0) continue;
      if (cells[i] !== 0) hidesBlocks = true;
      hash = Math.imul(hash ^ i, 0x01000193);
    }
    if (!hidesBlocks) return this.baseLight!;
    const kept = this.maskedLights.findIndex((m) => m.hash === hash && sameBytes(m.mask, hidden));
    if (kept >= 0) {
      const entry = this.maskedLights.splice(kept, 1)[0]!;
      this.maskedLights.push(entry);
      return entry.light;
    }
    const tables = this.lightTables();
    const light = paddedLight(computeLight({ size, cells, hidden, dampening: tables.dampening, emission: tables.emission, occlusion: tables.occlusion }));
    this.maskedLightComputations++;
    // Kept while they fit the budget; a volume too big for even one is lit afresh each time.
    const max = Math.min(MASKED_LIGHT_MAX, Math.floor(MASKED_LIGHT_BUDGET / (light.length + hidden.length)));
    while (this.maskedLights.length > 0 && this.maskedLights.length >= max) this.maskedLights.shift();
    if (max > 0) this.maskedLights.push({ hash, mask: hidden.slice(), light });
    return light;
  }

  /** The padded light and flag grids for one meshing pass; hidden cells have no flags (they are air). */
  private cellLight(hidden: Uint8Array | undefined, light: Uint8Array): CellLight {
    const { size, cells } = this.volume;
    if (hidden === undefined && this.unmaskedFlags !== undefined) return new CellLight(size, light, this.unmaskedFlags);
    const [sx, sy, sz] = size;
    const px = sx + 2, pz = sz + 2, layer = px * pz;
    const flags = new Uint8Array(light.length);
    const stateFlags = this.stateFlags;
    for (let y = 0; y < sy; y++) {
      for (let z = 0; z < sz; z++) {
        const from = (y * sz + z) * sx;
        const to = (y + 1) * layer + (z + 1) * px + 1;
        if (hidden === undefined) {
          for (let x = 0; x < sx; x++) flags[to + x] = stateFlags[cells[from + x]!]!;
          continue;
        }
        for (let x = 0; x < sx; x++) if (hidden[from + x] === 0) flags[to + x] = stateFlags[cells[from + x]!]!;
      }
    }
    if (hidden === undefined) this.unmaskedFlags = flags;
    return new CellLight(size, light, flags);
  }

  private emit(
    model: BakedModel,
    s: number,
    neighbours: Int32Array,
    px: number,
    py: number,
    pz: number,
    writers: readonly [LayerWriter, LayerWriter, LayerWriter],
    cellLight: CellLight,
    cell: number,
  ): void {
    const g = model.geometry;
    const smooth = this.smoothAO[s] === 1;
    const fullCollision = this.fullCollision[s] === 1;
    const emission = this.emission[s]!;
    const emissive = (this.stateFlags[s]! & CELL_EMISSIVE) !== 0;
    for (let q = 0; q < model.quadCount; q++) {
      const cull = model.cull[q]!;
      if (cull >= 0 && this.culls(s, neighbours[cull]!, cull)) continue;
      const w = writers[model.layer[q]!]!;
      const k = w.next();
      const src = q * QUAD_FLOATS;
      const pos = w.positions;
      let p = k * 12;
      for (let v = 0; v < 12; v += 3) {
        pos[p++] = px + g[src + v]!;
        pos[p++] = py + g[src + v + 1]!;
        pos[p++] = pz + g[src + v + 2]!;
      }
      w.uvs.set(g.subarray(src + 12, src + 20), k * 8);

      const face = model.face[q]!;
      const shape = model.aoShape[q]!;
      const cubic = (shape & SHAPE_FLAT) !== 0 && ((shape & SHAPE_BOUNDARY) !== 0 || fullCollision);
      const key = (model.tintIndex[q]! + 1) * 6 + model.shadeDir[q]!;
      const lightEmission = model.emission[q]!;
      const colors = w.colors;
      const c = k * 4;
      if (smooth) {
        cellLight.smooth(cell, face, cubic, LIGHT4, DARK4);
        const remap = AO_REMAP[face]!;
        if ((shape & SHAPE_PARTIAL) === 0) {
          const table = this.colorsAO[s]!;
          for (let a = 0; a < 4; a++) {
            const v = remap[a]!;
            colors[c + v] = table[key * 5 + DARK4[a]!]!;
            VERTEX_LIGHT[v] = LIGHT4[a]!;
          }
        } else {
          this.partialVertices(model, q, s, remap, c, colors);
        }
        writeLight(w.light, k, VERTEX_LIGHT, lightEmission);
      } else {
        // Flat: the light of the cell across the cullface, else across the face if it lies on
        // the boundary, else of the block's own cell, all seen with the block's own emission.
        const at = cull >= 0 ? cell + cellLight.step[cull]! : cubic ? cell + cellLight.step[face]! : cell;
        const coords = withEmission(cellLight.coordsFor(at, emission, emissive), lightEmission);
        const color = this.colors[s]![key]!;
        colors[c] = color;
        colors[c + 1] = color;
        colors[c + 2] = color;
        colors[c + 3] = color;
        const sky = (coords >> 16) & 255;
        const block = coords & 255;
        const light = w.light;
        for (let l = k * 8, e = l + 8; l < e; l += 2) {
          light[l] = sky;
          light[l + 1] = block;
        }
      }
    }
  }

  /** A partial face: each vertex interpolates the four corner values by its weights (light into VERTEX_LIGHT). */
  private partialVertices(model: BakedModel, q: number, s: number, remap: readonly number[], c: number, colors: Uint32Array): void {
    const weights = model.aoWeights;
    const shade = SHADE_F32[model.shadeDir[q]!]!;
    const tint = this.tints[s]![model.tintIndex[q]! + 1]!;
    const a0 = AO_BY_DARK[DARK4[0]!]!, a1 = AO_BY_DARK[DARK4[1]!]!, a2 = AO_BY_DARK[DARK4[2]!]!, a3 = AO_BY_DARK[DARK4[3]!]!;
    for (let a = 0; a < 4; a++) {
      const base = q * 16 + a * 4;
      const w0 = weights[base]!, w1 = weights[base + 1]!, w2 = weights[base + 2]!, w3 = weights[base + 3]!;
      const f = Math.fround;
      const ao = Math.min(1, Math.max(0, f(f(f(f(a0 * w0) + f(a1 * w1)) + f(a2 * w2)) + f(a3 * w3))));
      const v = remap[a]!;
      colors[c + v] = tinted(scaleChannel(as8Bit(ao), shade), tint);
      VERTEX_LIGHT[v] = smoothWeightedBlend(LIGHT4[0]!, LIGHT4[1]!, LIGHT4[2]!, LIGHT4[3]!, w0, w1, w2, w3);
    }
  }

  private cellContext(x: number, y: number, z: number, index: number, hidden: Uint8Array | undefined): CellContext {
    const { volume } = this;
    const [sx, sy, sz] = volume.size;
    const position: Vec3 = [volume.origin[0] + x, volume.origin[1] + y, volume.origin[2] + z];
    return {
      volume,
      x,
      y,
      z,
      index,
      position,
      state: volume.states[volume.cells[index]!]!,
      stateAt(dx, dy, dz) {
        const nx = x + dx;
        const ny = y + dy;
        const nz = z + dz;
        if (nx < 0 || ny < 0 || nz < 0 || nx >= sx || ny >= sy || nz >= sz) return volume.states[0]!;
        const n = nx + nz * sx + ny * sx * sz;
        return volume.states[hidden !== undefined && hidden[n] !== 0 ? 0 : volume.cells[n]!]!;
      },
      stateIndexAt(dx, dy, dz) {
        const nx = x + dx;
        const ny = y + dy;
        const nz = z + dz;
        if (nx < 0 || ny < 0 || nz < 0 || nx >= sx || ny >= sy || nz >= sz) return 0;
        const n = nx + nz * sx + ny * sx * sz;
        return hidden !== undefined && hidden[n] !== 0 ? 0 : volume.cells[n]!;
      },
      coverage: this.coverage,
      blockEntity: volume.blockEntities.get(index),
    };
  }
}

function cellOrAir(cells: Uint32Array, hidden: Uint8Array | undefined, n: number): number {
  return hidden !== undefined && hidden[n] !== 0 ? 0 : cells[n]!;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** gray(byte) × tint per channel, as `ARGB.multiply`: (a × b) / 255, integer. */
function tinted(gray: number, tint: number): number {
  if (tint < 0) return packRgba(gray, gray, gray, 255);
  return packRgba(((gray * ((tint >> 16) & 255)) / 255) | 0, ((gray * ((tint >> 8) & 255)) / 255) | 0, ((gray * (tint & 255)) / 255) | 0, 255);
}

/** Writes four vertices' light coordinates as (sky, block) bytes, with an element's light emission. */
function writeLight(out: Uint8Array, quad: number, coords: Int32Array, emission: number): void {
  for (let v = 0, l = quad * 8; v < 4; v++, l += 2) {
    const value = emission === 0 ? coords[v]! : withEmission(coords[v]!, emission);
    out[l] = (value >> 16) & 255;
    out[l + 1] = value & 255;
  }
}

/**
 * Writes per-cell sources' quads, translated to the cell, mapped into the atlas and lit: by
 * default with the light of their own cell (as the game lights block entities), or smoothly
 * when a quad asks for it.
 */
class CellSink implements QuadSink {
  private x = 0;
  private y = 0;
  private z = 0;
  private cell = 0;
  private fullCollision = false;
  /** Light coordinates for `'cell'` quads instead of the cell's own (entities), or -1. */
  fixedLight = -1;
  private readonly positions = new Float64Array(12);
  private readonly weights = new Float32Array(16);
  /** End portal and gateway faces (`CellQuad.portal`), kept apart for their own material. */
  readonly portals = new PortalWriter();
  private readonly textures: TextureLookup;
  private readonly writers: readonly [LayerWriter, LayerWriter, LayerWriter];
  private readonly cellLight: CellLight;

  constructor(textures: TextureLookup, writers: readonly [LayerWriter, LayerWriter, LayerWriter], cellLight: CellLight) {
    this.textures = textures;
    this.writers = writers;
    this.cellLight = cellLight;
  }

  at(x: number, y: number, z: number, cell: number, fullCollision: boolean): void {
    this.x = x;
    this.y = y;
    this.z = z;
    this.cell = cell;
    this.fullCollision = fullCollision;
  }

  quad(quad: CellQuad): void {
    if (quad.portal !== undefined) {
      this.portals.add(quad.positions, this.x, this.y, this.z, quad.portal);
      return;
    }
    const w = this.writers[quad.layer]!;
    const k = w.next();
    for (let v = 0; v < 4; v++) {
      w.positions[k * 12 + v * 3] = this.x + quad.positions[v * 3]!;
      w.positions[k * 12 + v * 3 + 1] = this.y + quad.positions[v * 3 + 1]!;
      w.positions[k * 12 + v * 3 + 2] = this.z + quad.positions[v * 3 + 2]!;
    }
    const rect = this.textures.rect(quad.texture);
    for (let v = 0; v < 4; v++) {
      w.uvs[k * 8 + v * 2] = rect.u0 + (rect.u1 - rect.u0) * quad.uvs[v * 2]!;
      w.uvs[k * 8 + v * 2 + 1] = rect.v0 + (rect.v1 - rect.v0) * quad.uvs[v * 2 + 1]!;
    }
    const lighting = quad.lighting ?? 'cell';
    if (lighting === 'cell') {
      w.colors.fill(tinted(quad.shade, quad.color), k * 4, k * 4 + 4);
      VERTEX_LIGHT.fill(this.fixedLight >= 0 ? this.fixedLight : this.cellLight.coords(this.cell));
    } else {
      this.smooth(quad, lighting === 'ao', w.colors, k * 4);
    }
    writeLight(w.light, k, VERTEX_LIGHT, quad.emission);
  }

  /**
   * Smooth light for a free-form quad: the four corner values of the face it lies in, as for a
   * JSON-model face, interpolated bilinearly at each vertex's own position (so any corner order
   * and any shape works).
   */
  private smooth(quad: CellQuad, ao: boolean, colors: Uint32Array, c: number): void {
    const p = this.positions;
    for (let i = 0; i < 12; i++) p[i] = quad.positions[i]!;
    const face = facingOf(p);
    const shape = quadShapeFlags(p, face);
    const cubic = (shape & SHAPE_FLAT) !== 0 && ((shape & SHAPE_BOUNDARY) !== 0 || this.fullCollision);
    this.cellLight.smooth(this.cell, face, cubic, LIGHT4, DARK4);
    const a0 = AO_BY_DARK[DARK4[0]!]!, a1 = AO_BY_DARK[DARK4[1]!]!, a2 = AO_BY_DARK[DARK4[2]!]!, a3 = AO_BY_DARK[DARK4[3]!]!;
    const flatColor = tinted(quad.shade, quad.color);
    const base = face * 32; // AO vertex 0's weight pattern, evaluated at the vertex
    const shapeAt = this.weights;
    for (let v = 0; v < 4; v++) {
      const x = clamp01(p[v * 3]!), y = clamp01(p[v * 3 + 1]!), z = clamp01(p[v * 3 + 2]!);
      shapeAt[DOWN] = shapeAt[UP] = y;
      shapeAt[NORTH] = shapeAt[SOUTH] = z;
      shapeAt[WEST] = shapeAt[EAST] = x;
      for (let d = 0; d < 6; d++) shapeAt[d + 6] = 1 - shapeAt[d]!;
      const w0 = shapeAt[AO_WEIGHT_INDEX[base]!]! * shapeAt[AO_WEIGHT_INDEX[base + 1]!]!;
      const w1 = shapeAt[AO_WEIGHT_INDEX[base + 2]!]! * shapeAt[AO_WEIGHT_INDEX[base + 3]!]!;
      const w2 = shapeAt[AO_WEIGHT_INDEX[base + 4]!]! * shapeAt[AO_WEIGHT_INDEX[base + 5]!]!;
      const w3 = shapeAt[AO_WEIGHT_INDEX[base + 6]!]! * shapeAt[AO_WEIGHT_INDEX[base + 7]!]!;
      VERTEX_LIGHT[v] = smoothWeightedBlend(LIGHT4[0]!, LIGHT4[1]!, LIGHT4[2]!, LIGHT4[3]!, w0, w1, w2, w3);
      if (ao) {
        const brightness = Math.min(1, Math.max(0, a0 * w0 + a1 * w1 + a2 * w2 + a3 * w3));
        colors[c + v] = tinted(((as8Bit(brightness) * quad.shade) / 255) | 0, quad.color);
      } else {
        colors[c + v] = flatColor;
      }
    }
  }
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** `FaceBakery.calculateFacing` for a free-form quad: nearest direction to its normal (up when degenerate). */
function facingOf(p: Float64Array): number {
  const ax = p[3]! - p[0]!, ay = p[4]! - p[1]!, az = p[5]! - p[2]!;
  const bx = p[6]! - p[0]!, by = p[7]! - p[1]!, bz = p[8]! - p[2]!;
  const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
  const absX = Math.abs(nx), absY = Math.abs(ny), absZ = Math.abs(nz);
  if (absY >= absX && absY >= absZ) return ny < 0 ? DOWN : UP;
  if (absZ >= absX) return nz < 0 ? NORTH : SOUTH;
  return nx < 0 ? WEST : EAST;
}

/** Whether a free-form quad is flat in its facing axis, and on the cell boundary there (weights come from each vertex's position instead). */
function quadShapeFlags(p: Float64Array, face: number): number {
  let minA = Infinity, maxA = -Infinity;
  const axis = face === DOWN || face === UP ? 1 : face === NORTH || face === SOUTH ? 2 : 0;
  for (let v = 0; v < 4; v++) {
    minA = Math.min(minA, p[v * 3 + axis]!);
    maxA = Math.max(maxA, p[v * 3 + axis]!);
  }
  if (maxA - minA >= 1e-6) return 0;
  const positive = face === UP || face === SOUTH || face === EAST;
  return SHAPE_FLAT | ((positive ? maxA > 0.9999 : minA < 1e-4) ? SHAPE_BOUNDARY : 0);
}
