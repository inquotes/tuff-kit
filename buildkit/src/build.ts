/**
 * A Build being made by a build script: the blocks placed so far, the pieces that place many at
 * once, and turning it into a Schematic with the hard checks run on it.
 */

import type { Catalog, Shape } from '../../renderer/src/core/catalog/index.ts';
import type { EntityInput, SchematicInput } from '../../renderer/src/core/schematic/index.ts';
import type { Brief, BriefSize, Palette } from '../../renderer/src/core/workspace/index.ts';
import { versionDisplayName } from '../../renderer/src/core/workspace/index.ts';
import { AIR_IDS, BuildError, formatBlock, parseBlockSpec, resolveBlock, shapedId, type Placed } from './blocks.ts';
import { boundsOf, checkFloating, checkPalette, checkSize, countByBlock, countByFamily, type CheckResult } from './checks.ts';
import { clumpAt, densityFor, noiseQuantile, smoothNoise, withoutDots } from './clumps.ts';
import { finishStates } from './finish.ts';
import { saveBuild, type SaveResult } from './save.ts';
import { box, comparePos, formatPos, isDirection, key, opposite, positions, STEP, unkey, type Direction } from './grid.ts';
import { AXIS_INDEX, blockAt, gradientIndex, hashString, Mix, random01, weightedPick, type Axis, type Material, type Pos } from './materials.ts';

export interface BuildSetup {
  readonly catalog: Catalog;
  readonly brief: Brief;
  readonly palette?: Palette;
  /** Minecraft data version of the Target version (5023 for 26.3). */
  readonly dataVersion: number;
  /** The Build folder; `save()` writes into its `scratch/`. */
  readonly dir?: string;
}

export interface BuildReport {
  readonly build: string;
  readonly palette?: { readonly name: string; readonly strict: boolean; readonly families: readonly string[] };
  readonly limit?: Brief['size'];
  readonly size: BriefSize;
  /** The minimum corner in the script's coordinates; it becomes (0, 0, 0) in the Schematic. */
  readonly min: Pos;
  readonly blockCount: number;
  readonly byFamily: readonly (readonly [string, number])[];
  readonly byBlock: readonly (readonly [string, number])[];
  readonly checks: readonly CheckResult[];
  /** True when every hard check passed. */
  readonly ok: boolean;
  readonly warnings: readonly string[];
}

export interface SchematicOptions {
  /** The name stored in the file (shown by Litematica). Default "<Build> (scratch)". */
  readonly name?: string;
  /** Milliseconds since 1970 for the file's created/modified time. Default 0, so output never depends on the clock. */
  readonly time?: number;
}

export interface GableRoofOptions {
  /** The axis the ridge runs along. Default: the longer side of the footprint (x when square). */
  readonly ridge?: 'x' | 'z';
  /** Blocks the roof reaches past the walls on every side. Default 1. */
  readonly overhang?: number;
  /** Fills the triangular gable ends above the walls. Default: the full block of the roof material. `false` leaves them open. */
  readonly gable?: Material | false;
  /** On an odd span, what tops the ridge: a bottom slab (default) or a full block of the roof material. */
  readonly cap?: 'slab' | 'full';
}

export type Wall = 'north' | 'south' | 'east' | 'west';

export interface FrameOptions {
  /**
   * Posts between the corners, every this many blocks counted from the west (north–south walls:
   * from the north) corner: one number for all four walls, or `{ x, z }` for the walls running
   * along x (north and south) and along z (east and west). Default 0: corners only.
   */
  readonly postEvery?: number | { readonly x?: number; readonly z?: number };
  /**
   * Posts at exactly these coordinates on the named walls, instead of `postEvery` there: x values
   * on the north and south walls, z values on the east and west walls. `{ south: [2, 4] }` puts
   * posts either side of a door at x = 3. Corners always get posts.
   */
  readonly postsAt?: { readonly [W in Wall]?: readonly number[] };
  /** The y levels of horizontal beams along the four edges. Default: the bottom and top of the box. */
  readonly beamsAt?: readonly number[];
  /** Block for the beams. Default: the same as the posts. */
  readonly beams?: Material;
}

export interface WindowOptions {
  /** Which side of the wall is outside. Needed with `setBack`. */
  readonly outside?: Direction;
  /**
   * How many blocks to set the window back from the wall face, toward the inside. Default 0
   * (flush). The wall in front of it becomes air, and a reveal lines the recess.
   */
  readonly setBack?: number;
  /**
   * The block lining the recess: beside, above and below the window, behind the wall face, where
   * nothing is placed yet. A pane needs it on both sides, or it draws as a thin post. Default: the
   * wall-face block next to each spot.
   */
  readonly reveal?: Material;
}

export interface DoorOptions {
  /** Which side of the wall is outside. The door sits flush with that face and opens inward. */
  readonly outside: Direction;
  /** The game's hinge side. Default: left, or right when another door is on its left (a double door). */
  readonly hinge?: 'left' | 'right';
  readonly open?: boolean;
}

export interface GradientOptions {
  /** The axis the gradient runs along. Default 'y'. */
  readonly axis?: Axis;
  /** The coordinate where the darkest block is. */
  readonly from: number;
  /** The coordinate where the lightest block is. */
  readonly to: number;
  /** How far blocks reach across band edges, in bands: 0 for hard edges. Default 0.5. */
  readonly noise?: number;
  /** true (default): band edges wave, so blocks cross them in patches; false: one block at a time (dots). */
  readonly clumps?: boolean;
  readonly seed?: number;
}

export interface MixOptions {
  readonly seed?: number;
  /**
   * true (default): the heaviest block fills, and the others come in clumps of 2-6 touching blocks
   * (never single dots) covering their share. false: every block is picked on its own.
   */
  readonly clumps?: boolean;
}

const MAX_FILL = 4_000_000;
/** Above this share of non-main blocks, a mix makes patches instead of clumps. */
const PATCH_SHARE = 1 / 3;
const MAX_COORD = 30_000_000;

export class Build {
  readonly catalog: Catalog;
  readonly brief: Brief;
  readonly palette: Palette | undefined;
  readonly dataVersion: number;
  readonly dir: string | undefined;
  readonly #cells = new Map<string, Placed>();
  readonly #entities: EntityInput[] = [];
  readonly #resolved = new Map<string, Placed>();
  readonly #warnings: string[] = [];

  constructor(setup: BuildSetup) {
    this.catalog = setup.catalog;
    this.brief = setup.brief;
    this.palette = setup.palette;
    this.dataVersion = setup.dataVersion;
    this.dir = setup.dir;
    if (!this.palette) {
      if (this.brief.buildType !== 'technical' || this.brief.palette !== '') {
        throw new BuildError('Provide the Palette named by the Brief');
      }
      return;
    }
    const unknown = this.palette.families.filter((f) => this.catalog.families[f] === undefined);
    if (unknown.length > 0) {
      throw new BuildError(`The ${this.palette.name} Palette lists ${unknown.map((f) => `"${f}"`).join(', ')}, which ${unknown.length === 1 ? 'is not a Family' : 'are not Families'} in ${this.catalog.version}`);
    }
  }

  /** The Build's name (its folder's name). */
  get name(): string {
    return this.brief.name;
  }

  /** A starting occupant, in script coordinates. Positions can be fractional. */
  addEntity(pos: Pos, id: string, nbt?: EntityInput['nbt']): this {
    if (!Array.isArray(pos) || pos.length !== 3 || !pos.every(Number.isFinite)) {
      throw new BuildError('addEntity needs a finite [x, y, z] position');
    }
    this.#entities.push({ pos, id, nbt });
    return this;
  }

  // -------------------------------------------------------------------------
  // Single blocks
  // -------------------------------------------------------------------------

  /** Places one block (or the Mix's pick there). `'air'` removes what is there. */
  setBlock(pos: Pos, material: Material): this {
    this.#check(pos, 'setBlock');
    this.#put(pos, this.#resolve(blockAt(material, pos)));
    return this;
  }

  /** The block at `pos` as the script placed it (`spruce_stairs[facing=north]`), or undefined when empty. */
  getBlock(pos: Pos): string | undefined {
    this.#check(pos, 'getBlock');
    const p = this.#cells.get(key(pos));
    return p === undefined ? undefined : formatBlock(p.id, p.props);
  }

  isEmpty(pos: Pos): boolean {
    return !this.#cells.has(key(pos));
  }

  /** Every placed block, in y, z, x order: `[pos, 'spruce_stairs[facing=north]']`. */
  blocks(): [Pos, string][] {
    return [...this.#cells.entries()]
      .map(([k, p]) => [unkey(k), formatBlock(p.id, p.props)] as [Pos, string])
      .sort((a, b) => comparePos(a[0], b[0]));
  }

  /** A note to show in the save summary. Pieces use it for things that are allowed but probably wrong. */
  warn(message: string): void {
    if (!this.#warnings.includes(message)) this.#warnings.push(message);
  }

  // -------------------------------------------------------------------------
  // Boxes
  // -------------------------------------------------------------------------

  /** Fills the box between two corners (inclusive, any order). `'air'` clears it. */
  fill(from: Pos, to: Pos, material: Material): this {
    this.#check(from, 'fill');
    this.#check(to, 'fill');
    const { min, max } = box(from, to);
    const volume = (max[0] - min[0] + 1) * (max[1] - min[1] + 1) * (max[2] - min[2] + 1);
    if (volume > MAX_FILL) throw new BuildError(`fill ${formatPos(from)}..${formatPos(to)} is ${volume} blocks; more than ${MAX_FILL} is surely a mistake`);
    for (const p of positions(min, max)) this.#put(p, this.#resolve(blockAt(material, p)));
    return this;
  }

  /**
   * The shell of a box: four walls, plus the bottom and top unless turned off, with the inside
   * cleared to air.
   */
  hollowBox(from: Pos, to: Pos, material: Material, options: { readonly top?: boolean; readonly bottom?: boolean } = {}): this {
    const { min, max } = box(from, to);
    this.fill(min, max, material);
    const innerMin: Pos = [min[0] + 1, options.bottom === false ? min[1] : min[1] + 1, min[2] + 1];
    const innerMax: Pos = [max[0] - 1, options.top === false ? max[1] : max[1] - 1, max[2] - 1];
    if (innerMin[0] <= innerMax[0] && innerMin[1] <= innerMax[1] && innerMin[2] <= innerMax[2]) this.fill(innerMin, innerMax, 'air');
    return this;
  }

  /** One horizontal layer between two corners at the same y. */
  floor(from: Pos, to: Pos, material: Material): this {
    if (from[1] !== to[1]) throw new BuildError(`floor ${formatPos(from)}..${formatPos(to)}: both corners need the same y (a floor is one layer)`);
    return this.fill(from, to, material);
  }

  /**
   * A timber frame on the edges of a box: vertical posts at the corners (and at `postsAt` or every
   * `postEvery` blocks along each wall) from the bottom to the top, and horizontal beams along the four edges
   * at the `beamsAt` levels. Logs and other blocks with an axis are turned to run along their post
   * or beam. A Family ID means its log (its first pillar block).
   */
  frame(from: Pos, to: Pos, material: Material, options: FrameOptions = {}): this {
    const { min, max } = box(from, to);
    const every = typeof options.postEvery === 'object' ? options.postEvery : { x: options.postEvery, z: options.postEvery };
    for (const axis of ['x', 'z'] as const) {
      const v = every[axis] ?? 0;
      if (!Number.isInteger(v) || v < 0) throw new BuildError(`frame: postEvery${typeof options.postEvery === 'object' ? `.${axis}` : ''} must be a whole number of blocks (0 for corners only), not ${v}`);
    }
    for (const [wall, list] of Object.entries(options.postsAt ?? {})) {
      if (!['north', 'south', 'east', 'west'].includes(wall)) throw new BuildError(`frame: postsAt walls are north, south, east and west, not "${wall}"`);
      const [lo, hi, axis] = wall === 'north' || wall === 'south' ? [min[0], max[0], 'x'] : [min[2], max[2], 'z'];
      for (const v of list ?? []) {
        if (!Number.isInteger(v) || v < lo || v > hi) throw new BuildError(`frame: postsAt.${wall} ${v} is not on the ${wall} wall (${axis} ${lo}..${hi})`);
      }
    }
    const beamsAt = options.beamsAt ?? [min[1], max[1]];
    for (const y of beamsAt) {
      if (!Number.isInteger(y) || y < min[1] || y > max[1]) throw new BuildError(`frame: beamsAt ${y} is outside the frame's y ${min[1]}..${max[1]}`);
    }
    const posts = this.#pillar(material);
    const beams = options.beams === undefined ? posts : this.#pillar(options.beams);
    const stops = (wall: Wall, lo: number, hi: number, step: number): number[] => {
      const out = new Set<number>([lo, hi]);
      const chosen = options.postsAt?.[wall];
      if (chosen !== undefined) for (const v of chosen) out.add(v);
      else if (step > 0) for (let v = lo + step; v < hi; v += step) out.add(v);
      return [...out].sort((p, q) => p - q);
    };
    const columns: [number, number][] = [];
    for (const x of stops('north', min[0], max[0], every.x ?? 0)) columns.push([x, min[2]]);
    for (const x of stops('south', min[0], max[0], every.x ?? 0)) columns.push([x, max[2]]);
    for (const z of stops('west', min[2], max[2], every.z ?? 0)) columns.push([min[0], z]);
    for (const z of stops('east', min[2], max[2], every.z ?? 0)) columns.push([max[0], z]);
    const isPost = new Set(columns.map(([x, z]) => `${x},${z}`));
    for (const y of beamsAt) {
      for (let x = min[0]; x <= max[0]; x++) {
        for (const z of [min[2], max[2]]) if (!isPost.has(`${x},${z}`)) this.setBlock([x, y, z], this.#withAxis(blockAt(beams, [x, y, z]), 'x'));
      }
      for (let z = min[2]; z <= max[2]; z++) {
        for (const x of [min[0], max[0]]) if (!isPost.has(`${x},${z}`)) this.setBlock([x, y, z], this.#withAxis(blockAt(beams, [x, y, z]), 'z'));
      }
    }
    for (const [x, z] of columns) {
      for (let y = min[1]; y <= max[1]; y++) this.setBlock([x, y, z], this.#withAxis(blockAt(posts, [x, y, z]), 'y'));
    }
    return this;
  }

  /**
   * A ledge: a ring of stairs (or bottom slabs) one block outside the edges of a box, on the box's
   * layer (both corners at the same y). Stairs face the box, so they step down away from the wall;
   * the corners become outer corners by themselves. Positions already placed are overwritten.
   * Stairs and slabs come from `material` (a Family, any block of one, or a Mix of them).
   */
  ledge(from: Pos, to: Pos, material: Material, options: { readonly shape?: 'stairs' | 'slab' } = {}): this {
    if (from[1] !== to[1]) throw new BuildError(`ledge ${formatPos(from)}..${formatPos(to)}: both corners need the same y (the ledge is one layer)`);
    const shape = options.shape ?? 'stairs';
    if (shape !== 'stairs' && shape !== 'slab') throw new BuildError(`ledge: shape must be 'stairs' or 'slab', not ${String(shape)}`);
    const { min, max } = box(from, to);
    const y = min[1];
    const put = (pos: Pos, facing: Direction): void => {
      const block = shapedId(this.catalog, blockAt(material, pos), shape);
      this.setBlock(pos, formatBlock(block, shape === 'stairs' ? { facing, half: 'bottom' } : { type: 'bottom' }));
    };
    for (let x = min[0]; x <= max[0]; x++) {
      put([x, y, min[2] - 1], 'south');
      put([x, y, max[2] + 1], 'north');
    }
    // The west and east rows take the corners.
    for (let z = min[2] - 1; z <= max[2] + 1; z++) {
      put([min[0] - 1, y, z], 'east');
      put([max[0] + 1, y, z], 'west');
    }
    return this;
  }

  // -------------------------------------------------------------------------
  // Openings
  // -------------------------------------------------------------------------

  /**
   * A door, both halves, with its lower half at `pos`. `material` is a door (`spruce_door`) or
   * anything of its Family (`spruce`, `spruce_planks`).
   */
  door(pos: Pos, material: string, options: DoorOptions): this {
    if (!isDirection(options?.outside)) throw new BuildError(`door at ${formatPos(pos)}: say which side is outside, e.g. { outside: 'south' } (north, east, south or west)`);
    const id = shapedId(this.catalog, material, 'door');
    const props: Record<string, string> = { facing: opposite(options.outside), half: 'lower' };
    if (options.hinge !== undefined) props['hinge'] = options.hinge;
    if (options.open !== undefined) props['open'] = String(options.open);
    const above: Pos = [pos[0], pos[1] + 1, pos[2]];
    this.setBlock(pos, formatBlock(id, props));
    this.setBlock(above, formatBlock(id, { ...props, half: 'upper' }));
    return this;
  }

  /**
   * A window or other opening: a flat rectangle in a wall (one block thick in x or in z), filled
   * with `material` (`glass_pane`, or `'air'` for a bare hole). Panes and bars join up by themselves.
   * With `{ outside, setBack }` the window sits that many blocks inside the wall face, with a
   * reveal around it (see `WindowOptions`).
   */
  window(from: Pos, to: Pos, material: Material, options: WindowOptions = {}): this {
    const where = `window ${formatPos(from)}..${formatPos(to)}`;
    if (from[0] !== to[0] && from[2] !== to[2]) {
      throw new BuildError(`${where}: a window lies in one wall, so its corners share x (an east or west wall) or z (a north or south wall)`);
    }
    const setBack = options.setBack ?? 0;
    if (!Number.isInteger(setBack) || setBack < 0) throw new BuildError(`${where}: setBack must be a whole number of blocks, not ${setBack}`);
    if (setBack === 0) {
      if (options.reveal !== undefined) throw new BuildError(`${where}: a reveal needs a setBack`);
      return this.fill(from, to, material);
    }
    const outside = options.outside;
    if (!isDirection(outside)) throw new BuildError(`${where}: with setBack, say which side is outside, e.g. { outside: 'south', setBack: 1 }`);
    const inX = outside === 'east' || outside === 'west';
    if (inX ? from[0] !== to[0] : from[2] !== to[2]) {
      throw new BuildError(`${where}: outside ${outside} needs a wall ${inX ? 'running north-south (both corners at the same x)' : 'running east-west (both corners at the same z)'}`);
    }
    const inward = STEP[opposite(outside)];
    const deeper = (p: Pos, d: number): Pos => [p[0] + inward[0] * d, p[1] + inward[1] * d, p[2] + inward[2] * d];
    const { min, max } = box(from, to);
    const along = inX ? 2 : 0;
    // Clear the wall in front of the window, then the window itself.
    for (let d = 0; d < setBack; d++) this.fill(deeper(min, d), deeper(max, d), 'air');
    this.fill(deeper(min, setBack), deeper(max, setBack), material);
    // The reveal: the ring around the opening, behind the wall face, down to the window's depth.
    const ring: Pos[] = [];
    for (let y = min[1]; y <= max[1]; y++) {
      for (const t of [min[along] - 1, max[along] + 1]) ring.push(along === 0 ? [t, y, min[2]] : [min[0], y, t]);
    }
    for (let t = min[along]; t <= max[along]; t++) {
      for (const y of [min[1] - 1, max[1] + 1]) ring.push(along === 0 ? [t, y, min[2]] : [min[0], y, t]);
    }
    for (const face of ring) {
      const lining = options.reveal ?? this.getBlock(face);
      if (lining === undefined) continue;
      for (let d = 1; d <= setBack; d++) {
        const p = deeper(face, d);
        this.#check(p, 'window');
        if (this.isEmpty(p)) this.setBlock(p, lining);
      }
    }
    return this;
  }

  // -------------------------------------------------------------------------
  // Roofs
  // -------------------------------------------------------------------------

  /**
   * A gable roof of stairs on walls whose top layer runs from `from` to `to` (two corners at the
   * same y: the walls' top). The slopes rise one block per block from the eaves, which hang
   * `overhang` blocks out past the walls and `overhang` blocks lower than the first course on the
   * walls, so the walls must reach y = from.y for the roof to close on them. The ridge is a bottom
   * slab on odd spans and two back-to-back stairs on even ones. The gable ends are filled up to the
   * slopes (only where nothing is placed yet). Stairs, slabs and full blocks are all taken from
   * `material` (a Family or any block of one), so `'spruce'` gives spruce stairs and a spruce-slab
   * ridge. Returns the y of the eaves and of the top of the roof.
   */
  gableRoof(from: Pos, to: Pos, material: Material, options: GableRoofOptions = {}): { eaveY: number; ridgeY: number } {
    if (from[1] !== to[1]) throw new BuildError(`gableRoof ${formatPos(from)}..${formatPos(to)}: give the corners of the walls' top layer, both at the same y`);
    const overhang = options.overhang ?? 1;
    if (!Number.isInteger(overhang) || overhang < 0) throw new BuildError(`gableRoof: overhang must be a whole number of blocks, not ${overhang}`);
    const { min, max } = box(from, to);
    const ridge = options.ridge ?? (max[2] - min[2] > max[0] - min[0] ? 'z' : 'x');
    if (ridge !== 'x' && ridge !== 'z') throw new BuildError(`gableRoof: ridge must be 'x' or 'z', not ${String(ridge)}`);
    // `a` runs along the ridge, `c` across it.
    const A = ridge === 'x' ? 0 : 2;
    const C = ridge === 'x' ? 2 : 0;
    const lowSideFacing: Direction = ridge === 'x' ? 'south' : 'east';
    const highSideFacing = opposite(lowSideFacing);
    const at = (a: number, y: number, c: number): Pos => (A === 0 ? [a, y, c] : [c, y, a]);

    const wallTop = from[1];
    const eaveY = wallTop + 1 - overhang;
    const lowC = min[C] - overhang;
    const highC = max[C] + overhang;
    const span = highC - lowC + 1;
    const rows = Math.floor(span / 2);
    const aFrom = min[A] - overhang;
    const aTo = max[A] + overhang;

    const stairsOf = (pos: Pos, facing: Direction): string => formatBlock(shapedId(this.catalog, blockAt(material, pos), 'stairs'), { facing, half: 'bottom' });
    for (let k = 0; k < rows; k++) {
      const y = eaveY + k;
      for (let a = aFrom; a <= aTo; a++) {
        const low = at(a, y, lowC + k);
        const high = at(a, y, highC - k);
        this.setBlock(low, stairsOf(low, lowSideFacing));
        this.setBlock(high, stairsOf(high, highSideFacing));
      }
    }
    let ridgeY = eaveY + rows - 1;
    if (span % 2 === 1) {
      ridgeY = eaveY + rows;
      const c = lowC + rows;
      for (let a = aFrom; a <= aTo; a++) {
        const pos = at(a, ridgeY, c);
        const m = blockAt(material, pos);
        this.setBlock(pos, options.cap === 'full' ? shapedId(this.catalog, m, 'full') : this.#slabOr(m));
      }
    }

    if (options.gable !== false) {
      const gable = options.gable ?? (typeof material === 'string' ? shapedId(this.catalog, material, 'full') : material.map((b) => shapedId(this.catalog, b, 'full'), `full blocks of ${material.description}`));
      for (const a of [min[A], max[A]]) {
        for (let k = 0; lowC + k + 1 <= highC - k - 1; k++) {
          for (let c = Math.max(lowC + k + 1, min[C]); c <= Math.min(highC - k - 1, max[C]); c++) {
            const pos = at(a, eaveY + k, c);
            if (this.isEmpty(pos)) this.setBlock(pos, gable);
          }
        }
      }
    }

    // The first course over each eave wall must sit on the wall, or the roof is open there.
    const gaps: string[] = [];
    for (const c of [min[C], max[C]]) {
      for (let a = min[A]; a <= max[A]; a++) {
        const under = at(a, wallTop, c);
        if (this.isEmpty(under)) gaps.push(formatPos(under));
      }
    }
    if (gaps.length > 0) {
      this.warn(`gableRoof: ${gaps.length} place(s) under the roof's edge are empty, so the roof does not close on the walls there (first: ${gaps.slice(0, 3).join(', ')}). The walls should reach y=${wallTop}.`);
    }
    return { eaveY, ridgeY };
  }

  // -------------------------------------------------------------------------
  // Materials
  // -------------------------------------------------------------------------

  /**
   * A seeded random mix of blocks for texture: `mix(['cobblestone', 'mossy_cobblestone'])` (equal
   * shares) or `mix({ cobblestone: 3, mossy_cobblestone: 1 })` (weights). By default the heaviest
   * block fills and the others come in clumps (see `MixOptions`). Each position's pick depends only
   * on the seed and the position.
   */
  mix(blocks: readonly string[] | Readonly<Record<string, number>>, options: MixOptions = {}): Mix {
    const entries: [string, number][] = Array.isArray(blocks) ? (blocks as readonly string[]).map((b) => [b, 1]) : Object.entries(blocks as Record<string, number>);
    if (entries.length === 0) throw new BuildError('mix needs at least one block');
    for (const [b, w] of entries) {
      this.#resolve(b);
      if (!(w > 0) || !Number.isFinite(w)) throw new BuildError(`mix: the weight of ${b} must be a positive number, not ${w}`);
    }
    const seed = options.seed ?? 0;
    const salt = hashString(entries.map(([b, w]) => `${b}:${w}`).join('|'));
    const describe = `mix(${entries.map(([b, w]) => `${b} ${w}`).join(', ')}${options.clumps === false ? '' : ', in clumps'})`;
    if (options.clumps === false || entries.length === 1) {
      const names = entries.map(([b]) => b);
      const weights = entries.map(([, w]) => w);
      return new Mix((pos) => weightedPick(names, weights, random01(seed, pos, salt)), describe);
    }
    // The heaviest block (first on ties) is the ground; the rest come in clumps covering their share.
    const main = entries.reduce((best, e) => (e[1] > best[1] ? e : best));
    const others = entries.filter((e) => e !== main);
    const total = entries.reduce((a, [, w]) => a + w, 0);
    const share = (total - main[1]) / total;
    if (share <= PATCH_SHARE) {
      const { grid, density } = densityFor(share);
      const names = others.map(([b]) => b);
      const weights = others.map(([, w]) => w);
      // withoutDots fills the odd main block left walled in between two clumps.
      return new Mix(withoutDots((pos) => {
        const hit = clumpAt(seed, salt, pos, density, grid);
        return hit === undefined ? main[0] : weightedPick(names, weights, hit.r);
      }), describe);
    }
    // Too much to scatter as clumps (they would pack into boxes): cut smooth noise into bands by
    // weight, the main block in the middle and the others at the two ends, so the others form
    // larger patches that never touch each other.
    const high = others.filter((_, i) => i % 2 === 0);
    const low = others.filter((_, i) => i % 2 === 1).reverse();
    const order = [...low, main, ...high];
    let cumulative = 0;
    const limits = order.map(([b, w]) => {
      cumulative += w / total;
      return { b, below: noiseQuantile(cumulative) };
    });
    return new Mix(withoutDots((pos) => {
      const v = smoothNoise(seed, salt, pos, 3);
      return (limits.find((l) => v < l.below) ?? limits[limits.length - 1]!).b;
    }), describe);
  }

  /**
   * A gradient: the blocks are sorted by value (the catalog's lightness), darkest at the
   * coordinate `from` and lightest at `to` along `axis`, in equal bands whose edges wave, so
   * neighbouring blocks cross them in patches.
   */
  gradient(blocks: readonly string[], options: GradientOptions): Mix {
    if (blocks.length === 0) throw new BuildError('gradient needs at least one block');
    const axis = options.axis ?? 'y';
    if (!(axis in AXIS_INDEX)) throw new BuildError(`gradient: axis must be 'x', 'y' or 'z', not ${String(axis)}`);
    if (!Number.isFinite(options.from) || !Number.isFinite(options.to)) throw new BuildError('gradient needs from and to: the coordinates of its darkest and lightest ends');
    const sorted = [...blocks].map((b) => ({ b, value: this.catalog.blocks[this.#resolve(b).id]?.value ?? 0 })).sort((x, y) => x.value - y.value || x.b.localeCompare(y.b));
    const noise = options.noise ?? 0.5;
    const seed = options.seed ?? 0;
    const salt = hashString(`gradient|${sorted.map((s) => s.b).join('|')}`);
    const index = AXIS_INDEX[axis];
    const n = sorted.length;
    const { grid, density } = densityFor(0.3);
    const pick = (pos: Pos): number => {
      if (options.clumps === false) return gradientIndex(n, pos[index], options.from, options.to, noise, random01(seed, pos, salt));
      // Band edges wave with smooth noise, and clumps take the band at their own anchor, so blocks
      // cross the edges in waves and patches, never as single dots.
      const hit = clumpAt(seed, salt, pos, density, grid);
      const at = hit === undefined ? pos : hit.anchor;
      return gradientIndex(n, at[index] + (hit === undefined ? 0 : 0.5), options.from, options.to, noise, smoothNoise(seed, salt, at, 2));
    };
    const raw = (pos: Pos): string => sorted[pick(pos)]!.b;
    return new Mix(
      options.clumps === false ? raw : withoutDots(raw),
      `gradient(${sorted.map((s) => `${s.b} ${s.value}`).join(' → ')} along ${axis} ${options.from}..${options.to})`,
    );
  }

  /**
   * The block of another shape of the same material, with optional properties:
   * `shaped('spruce', 'stairs', { facing: 'north' })` → `'spruce_stairs[facing=north]'`.
   * Works on a Mix too (each pick becomes its own stairs). Shapes: full, pillar, stairs, slab,
   * wall, fence, fence_gate, door, trapdoor, pane, bars, button, pressure_plate, sign, carpet…
   */
  shaped(material: string, shape: Shape, props?: Readonly<Record<string, string>>): string;
  shaped(material: Material, shape: Shape, props?: Readonly<Record<string, string>>): Material;
  shaped(material: Material, shape: Shape, props: Readonly<Record<string, string>> = {}): Material {
    const one = (b: string): string => {
      const text = formatBlock(shapedId(this.catalog, b, shape), props);
      this.#resolve(text);
      return text;
    };
    return typeof material === 'string' ? one(material) : material.map(one, `${shape} of ${material.description}`);
  }

  // -------------------------------------------------------------------------
  // Output
  // -------------------------------------------------------------------------

  /** The finished Schematic and its report, with every hard check run. Pure: writes nothing. */
  schematic(options: SchematicOptions = {}): { input: SchematicInput; report: BuildReport } {
    const { states, warnings } = finishStates(this.catalog, this.#cells);
    const bounds = boundsOf([...states.keys()].map(unkey));
    if (bounds === undefined) throw new BuildError('Nothing is placed yet, so there is nothing to save');
    const byFamily = countByFamily(this.catalog, states);
    const checks: CheckResult[] = [
      ...(this.palette ? [checkPalette(byFamily, this.palette)] : []),
      checkSize(bounds, this.brief.size),
      checkFloating(states, bounds),
    ].map(({ name, ok, message }) => ({ name, ok, message }));

    const { width, height, depth } = bounds.size;
    const entities = this.#entities.map(({ pos, id, nbt }): EntityInput => {
      if (pos.some((n, i) => n < bounds.min[i]! || n >= bounds.max[i]! + 1)) {
        throw new BuildError(`Entity ${id} at ${pos} is outside the Region defined by the blocks`);
      }
      const [x, y, z] = bounds.min;
      return { id, nbt, pos: [pos[0] - x, pos[1] - y, pos[2] - z] };
    });
    const table: { name: string; properties: Readonly<Record<string, string>> }[] = [];
    const index = new Map<string, number>();
    const cells = new Uint32Array(width * height * depth);
    const sorted = [...states.entries()].map(([k, s]) => [unkey(k), s] as const).sort((a, b) => comparePos(a[0], b[0]));
    for (const [p, s] of sorted) {
      const sk = formatBlock(s.id, s.props);
      let i = index.get(sk);
      if (i === undefined) {
        i = table.length;
        index.set(sk, i);
        table.push({ name: s.id, properties: s.props });
      }
      const x = p[0] - bounds.min[0];
      const y = p[1] - bounds.min[1];
      const z = p[2] - bounds.min[2];
      cells[x + z * width + y * width * depth] = i + 1;
    }
    const time = options.time ?? 0;
    const input: SchematicInput = {
      name: options.name ?? `${versionDisplayName(this.brief.name, 1).replace(/ v\d+$/, '')} (scratch)`,
      author: 'tuff-kit buildkit',
      description: `Build "${this.brief.name}"` + (this.palette ? `, Palette "${this.palette.name}"` : ''),
      timeCreated: time,
      timeModified: time,
      dataVersion: this.dataVersion,
      regions: [{ name: this.brief.name, size: [width, height, depth], states: [{ name: 'minecraft:air' }, ...table], cells, entities }],
    };
    const report: BuildReport = {
      build: this.brief.name,
      palette: this.palette && { name: this.palette.name, strict: this.palette.strict, families: this.palette.families },
      limit: this.brief.size,
      size: bounds.size,
      min: bounds.min,
      blockCount: states.size,
      byFamily,
      byBlock: countByBlock(states),
      checks,
      ok: checks.every((c) => c.ok),
      warnings: [...this.#warnings, ...warnings],
    };
    return { input, report };
  }

  /**
   * Saves the Build as work in progress into `scratch/<build>.litematic` (never a Version), runs
   * the hard checks and prints a summary. Under `tuff-kit make-version` it writes where that
   * command says instead. Sets a non-zero exit code when a hard check fails.
   */
  save(options: { readonly quiet?: boolean } = {}): Promise<SaveResult> {
    return saveBuild(this, options);
  }

  // -------------------------------------------------------------------------

  #check(pos: Pos, what: string): void {
    if (!Array.isArray(pos) || pos.length !== 3 || !pos.every((v) => Number.isInteger(v) && Math.abs(v) <= MAX_COORD)) {
      throw new BuildError(`${what}: a position is [x, y, z] in whole numbers, not ${JSON.stringify(pos)}`);
    }
  }

  #resolve(text: string): Placed {
    if (typeof text !== 'string') throw new BuildError(`Expected a block like 'spruce_planks' or a Mix, not ${JSON.stringify(text)}`);
    let placed = this.#resolved.get(text);
    if (placed === undefined) {
      placed = resolveBlock(this.catalog, text);
      this.#resolved.set(text, placed);
    }
    return placed;
  }

  #put(pos: Pos, placed: Placed): void {
    if (AIR_IDS.has(placed.id)) this.#cells.delete(key(pos));
    else this.#cells.set(key(pos), placed);
  }

  /** A Family ID means its first pillar block (its log); anything else stays as it is. */
  #pillar(material: Material): Material {
    if (typeof material !== 'string') return material;
    const { id } = parseBlockSpec(material);
    const familyId = id.replace(/^minecraft:/, '');
    if (this.catalog.blocks[id] === undefined && this.catalog.families[familyId]?.shapes.pillar !== undefined) return shapedId(this.catalog, material, 'pillar');
    return material;
  }

  /** The block turned to run along `axis` when it has an axis and the script didn't give one. */
  #withAxis(text: string, axis: Axis): string {
    const placed = this.#resolve(text);
    const block = this.catalog.blocks[placed.id];
    if (block?.properties['axis'] === undefined || 'axis' in placed.props) return text;
    return formatBlock(placed.id, { ...placed.props, axis });
  }

  #slabOr(material: string): string {
    try {
      return formatBlock(shapedId(this.catalog, material, 'slab'), { type: 'bottom' });
    } catch {
      return shapedId(this.catalog, material, 'full');
    }
  }
}
