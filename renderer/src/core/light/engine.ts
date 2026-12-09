import type { Vec3 } from '../types.ts';

/** What `computeLight` needs: the volume's cells and, per state index, how it lights. */
export interface LightInput {
  readonly size: Vec3;
  /** State index per cell, at `x + z * size[0] + y * size[0] * size[2]` (as in BlockVolume). */
  readonly cells: Uint32Array;
  /** Per state index: the game's light dampening, 0–15 (see `BlockLight.dampening`). */
  readonly dampening: Uint8Array;
  /** Per state index: emitted block light, 0–15. */
  readonly emission: Uint8Array;
  /** Per state index: quarter masks of the sides that block light (see `BlockLight.occlusion`). */
  readonly occlusion: Uint32Array;
  /** Per cell, non-zero = taken out: lit as air whatever its state (a visibility mask). */
  readonly hidden?: Uint8Array;
}

/**
 * Sky and block light, 0–15 per cell. The volume sits in an empty world at noon: open air on
 * every side, nothing above or below.
 */
export interface LightField {
  readonly size: Vec3;
  /** Per cell, same indexing as the volume. */
  readonly sky: Uint8Array;
  readonly block: Uint8Array;
  /**
   * Sky light at any cell, inside the volume or out. The one-cell border around the volume is
   * exact: open sky beside and above, light that spreads in underneath. Beyond it: 15 beside and
   * above, and below, the border cell straight up.
   */
  skyAt(x: number, y: number, z: number): number;
  /** Block light at any cell: exact over the volume and its one-cell border (light leaking out), 0 beyond. */
  blockAt(x: number, y: number, z: number): number;
}

// Internal grid: the volume with two layers around it. The inner one is the exposed border; the
// outer one is a wall of opacity 15 that nothing enters, so propagation needs no bounds checks.
const PAD = 2;

// One 16-bit word per grid cell, so propagation touches one small array: bits 0–3 sky light,
// 4–7 opacity (max(1, dampening)), bit 8 set when the cell has side masks (kept apart in `sides`,
// read only then), bit 9 set when dampening is 0 (sky light goes straight down), 12–15 block
// light. In the per-state words the block light bits hold the emission, which is where block
// light starts.
const LEVEL = 0xf;
const SKY_SHIFT = 0;
const BLOCK_SHIFT = 12;
const OPACITY_SHIFT = 4;
const SHAPED = 1 << 8;
const CLEAR = 1 << 9;
const AIR = (1 << OPACITY_SHIFT) | CLEAR;
const EMISSION = LEVEL << BLOCK_SHIFT;
const WALL = 15 << OPACITY_SHIFT;
const FULL = 0xf;

/**
 * Propagates sky and block light the way 26.3's light engine settles: a cell gets the brightest
 * of its own emission and each neighbour's level minus its own opacity (at least 1), unless the
 * two touching sides together cover the whole face; sky light starts at 15 in every cell that
 * open sky reaches straight down through cells of dampening 0.
 */
export function computeLight(input: LightInput): LightField {
  // Hot loops live in small one-loop functions: V8 then compiles them normally on the first call,
  // instead of deoptimizing nested on-stack-replaced loops.
  const [sx, sy, sz] = input.size;
  const X = sx + 2 * PAD, Y = sy + 2 * PAD, Z = sz + 2 * PAD;
  const layer = X * Z;
  const { stateWord, shaped } = stateWords(input);
  const cells = new Uint16Array(X * Y * Z).fill(AIR | 15);
  const grid: Grid = { X, Y, Z, layer, cells, sides: new Uint32Array(shaped ? cells.length : 0) };
  const toPadded = (x: number, y: number, z: number): number => x + PAD + (z + PAD) * X + (y + PAD) * layer;
  buildWalls(grid);

  const low = skyColumns(grid);
  const emitters = new LevelQueue();
  writeVolume(grid, input, stateWord, low, emitters);
  propagate(grid, emitters, BLOCK_SHIFT);
  const queue = new LevelQueue();
  seedSky(grid, queue, low);
  propagate(grid, queue, SKY_SHIFT);

  const sky = new Uint8Array(sx * sy * sz);
  const block = new Uint8Array(sx * sy * sz);
  for (let y = 0; y < sy; y++) {
    for (let z = 0; z < sz; z++) takeRow(cells, toPadded(0, y, z), sky, block, (y * sz + z) * sx, sx);
  }
  return field(input.size, sky, block, cells, toPadded);
}

interface Grid {
  readonly X: number;
  readonly Y: number;
  readonly Z: number;
  readonly layer: number;
  readonly cells: Uint16Array;
  /** Side masks per cell (see `BlockLight.occlusion`), read only where the cell word has SHAPED; empty if no state has any. */
  readonly sides: Uint32Array;
}

function stateWords(input: LightInput): { stateWord: Uint16Array; shaped: boolean } {
  const count = input.dampening.length;
  const stateWord = new Uint16Array(count);
  let shaped = false;
  for (let s = 0; s < count; s++) {
    const d = Math.min(15, input.dampening[s]!);
    const sides = input.occlusion[s]! & 0xffffff;
    shaped ||= sides !== 0;
    const e = Math.min(15, input.emission[s]!);
    stateWord[s] = (Math.max(1, d) << OPACITY_SHIFT) | (d === 0 ? CLEAR : 0) | (sides ? SHAPED : 0) | (e << BLOCK_SHIFT);
  }
  return { stateWord, shaped };
}

function buildWalls({ cells, X, Y, Z, layer }: Grid): void {
  cells.fill(WALL, 0, layer);
  cells.fill(WALL, (Y - 1) * layer, Y * layer);
  for (let y = 1; y < Y - 1; y++) {
    const base = y * layer;
    cells.fill(WALL, base, base + X);
    cells.fill(WALL, base + (Z - 1) * X, base + layer);
    for (let z = 1; z < Z - 1; z++) {
      cells[base + z * X] = WALL;
      cells[base + z * X + X - 1] = WALL;
    }
  }
}

/**
 * Per grid column, the lowest row that is a sky source: 1 (the border row under the volume)
 * for open columns, 0 for the wall. `writeVolume` raises it where the volume blocks the sky.
 */
function skyColumns({ X, Z, layer }: Grid): Int32Array {
  const low = new Int32Array(layer);
  for (let z = 1; z < Z - 1; z++) low.fill(1, z * X + 1, z * X + X - 1);
  return low;
}

/**
 * Writes the volume's cells into the grid top layer first, finding sky sources on the way: going
 * down each column from the open sky, every cell is lit at 15 until light meets a cell with
 * dampening above 0, or a pair of touching sides that together close the face. Queues the
 * emitting cells by level.
 */
function writeVolume(grid: Grid, input: LightInput, stateWord: Uint16Array, low: Int32Array, emitters: LevelQueue): void {
  const { X, layer, cells } = grid;
  const [sx, sy, sz] = input.size;
  const open = new Uint8Array(layer); // 15 while the column is open to the sky, else 0
  for (let z = 0; z < sz; z++) open.fill(15, PAD + (z + PAD) * X, PAD + (z + PAD) * X + sx);
  const row: Row = { grid, input, stateWord, low, open, emitters, y: 0, from: 0, column: 0 };
  for (let y = sy - 1; y >= 0; y--) {
    row.y = y;
    for (let z = 0; z < sz; z++) {
      row.from = (y * sz + z) * sx;
      row.column = PAD + (z + PAD) * X;
      writeRow(row);
    }
  }
  // The border row under closed columns is in shadow.
  for (let z = 0; z < sz; z++) {
    for (let x = 0; x < sx; x++) {
      const column = PAD + x + (z + PAD) * X;
      if (!open[column]) cells[column + (PAD - 1) * layer] = AIR;
    }
  }
}

interface Row {
  readonly grid: Grid;
  readonly input: LightInput;
  readonly stateWord: Uint16Array;
  readonly low: Int32Array;
  readonly open: Uint8Array;
  readonly emitters: LevelQueue;
  y: number;
  /** Volume index of the row's first cell. */
  from: number;
  /** Grid column of the row's first cell. */
  column: number;
}

function writeRow({ grid, input, stateWord, low, open, emitters, y, from, column }: Row): void {
  const { cells: g, sides, layer } = grid;
  const { cells, occlusion, hidden } = input;
  const sx = input.size[0];
  const p = column + (y + PAD) * layer;
  for (let x = 0; x < sx; x++) {
    const state = cells[from + x]!;
    const word = hidden !== undefined && hidden[from + x] !== 0 ? AIR : stateWord[state]!;
    const i = p + x;
    const c = column + x;
    if (word === AIR) {
      g[i] = AIR | open[c]!;
      continue;
    }
    if (word & SHAPED) sides[i] = occlusion[state]!;
    if (word & EMISSION) emitters.push(word >>> BLOCK_SHIFT, i);
    let sky = open[c]!;
    if (sky && (!(word & CLEAR) || closes(g, sides, i + layer, i, word))) {
      sky = open[c] = 0;
      low[c] = y + PAD + 1;
    }
    g[i] = word | sky;
    // A source whose down side is whole is the column's last, whatever lies below it.
    if (sky && word & SHAPED && (sides[i]! & FULL) === FULL) {
      open[c] = 0;
      low[c] = y + PAD;
    }
  }
}

/** Whether the down side of cell `above` and the up side of cell `below` (word `word`) close the face. */
function closes(cells: Uint16Array, sides: Uint32Array, above: number, below: number, word: number): boolean {
  return (sideOf(sides, above, cells[above]!, DOWN) | sideOf(sides, below, word, DOWN ^ 1)) === FULL;
}

/** The 4-bit mask of side `side` of grid cell `i`, whose word is `word`. */
const sideOf = (sides: Uint32Array, i: number, word: number, side: number): number =>
  word & SHAPED ? (sides[i]! >>> (4 * side)) & FULL : 0;

/**
 * Sky sources light their non-source neighbours straight away, so only those enter the queue:
 * sideways where the neighbour column's sources end higher up, and down from the lowest source.
 */
function seedSky(grid: Grid, queue: LevelQueue, low: Int32Array): void {
  const { X, Y, layer } = grid;
  for (let c = X; c < layer - X; c++) {
    const lowest = low[c]!;
    if (lowest === 0) continue;
    // Rows from the lowest source up to `top` (exclusive) have a non-source cell beside or below.
    const top = Math.min(Y - 1, Math.max(lowest + 1, low[c - X]!, low[c + X]!, low[c - 1]!, low[c + 1]!));
    seedColumn(grid, queue, low, c, lowest, top);
  }
}

function seedColumn(grid: Grid, queue: LevelQueue, low: Int32Array, c: number, lowest: number, top: number): void {
  const { X, layer } = grid;
  for (let y = lowest, i = c + lowest * layer; y < top; y++, i += layer) {
    if (y === lowest) spread(grid, queue, i, i - layer, DOWN);
    if (y < low[c - X]!) spread(grid, queue, i, i - X, NORTH);
    if (y < low[c + X]!) spread(grid, queue, i, i + X, SOUTH);
    if (y < low[c - 1]!) spread(grid, queue, i, i - 1, WEST);
    if (y < low[c + 1]!) spread(grid, queue, i, i + 1, EAST);
  }
}

/** Sky light from source `i` reaching neighbour `j`, across `i`'s side `side`. */
function spread(grid: Grid, queue: LevelQueue, i: number, j: number, side: number): void {
  const { cells, sides } = grid;
  const to = cells[j]!;
  const next = 15 - ((to >>> OPACITY_SHIFT) & 15);
  if (next <= (to & LEVEL)) return;
  if ((to | cells[i]!) & SHAPED && (sideOf(sides, i, cells[i]!, side) | sideOf(sides, j, to, side ^ 1)) === FULL) return;
  cells[j] = (to & ~LEVEL) | next;
  if (next > 1) queue.push(next, j);
}

// Sides in the game's Direction order; up is 1.
const DOWN = 0, NORTH = 2, SOUTH = 3, WEST = 4, EAST = 5;

/**
 * Settles the levels at bit `shift` from the queued cells, brightest first, so each cell is final
 * when taken.
 */
function propagate(grid: Grid, queue: LevelQueue, shift: number): void {
  for (let l = 15; l >= 2; l--) drain(grid, queue, shift, l);
  queue.clear();
}

/**
 * Spreads light from every cell queued at level `l`, a chunk at a time with room reserved up
 * front, so the inner loop has no rarely taken branches for V8 to deoptimize on.
 */
function drain(grid: Grid, queue: LevelQueue, shift: number, l: number): void {
  const queued = queue.stacks[l]!;
  const length = queue.lengths[l]!;
  queue.lengths[l] = 0;
  for (let start = 0; start < length; start += CHUNK) {
    const end = Math.min(length, start + CHUNK);
    queue.reserve(l - 1, 6 * (end - start));
    queue.reserve(OTHER, 6 * (end - start));
    drainChunk(grid, queue.stacks, queue.lengths, shift, l, queued, start, end);
    if (queue.lengths[OTHER]! > 0) requeue(grid, queue, shift);
  }
}

const CHUNK = 1 << 12;
/** Level 0 is never queued; its stack collects cells that landed more than one level down. */
const OTHER = 0;

function drainChunk(
  grid: Grid,
  stacks: Int32Array[],
  lengths: Int32Array,
  shift: number,
  l: number,
  queued: Int32Array,
  start: number,
  end: number,
): void {
  const { cells, sides, X, layer } = grid;
  const clear = ~(LEVEL << shift);
  const down = l - 1;
  const below = stacks[down]!;
  const other = stacks[OTHER]!;
  let count = lengths[down]!;
  let others = lengths[OTHER]!;
  for (let k = start; k < end; k++) {
    const i = queued[k]!;
    const word = cells[i]!;
    if (((word >>> shift) & LEVEL) !== l) continue; // raised since it was queued
    for (let side = 0; side < 6; side++) {
      const j = i + (side < 2 ? (side === 0 ? -layer : layer) : side < 4 ? (side === 2 ? -X : X) : side === 4 ? -1 : 1);
      const to = cells[j]!;
      const next = l - ((to >>> OPACITY_SHIFT) & 15);
      if (next <= ((to >>> shift) & LEVEL)) continue;
      if ((to | word) & SHAPED && (sideOf(sides, i, word, side) | sideOf(sides, j, to, side ^ 1)) === FULL) continue;
      cells[j] = (to & clear) | (next << shift);
      // Branch-free, as the second case never happens with the game's dampening (0, 1 or 15).
      const one = next === down ? 1 : 0;
      below[count] = j;
      other[others] = j;
      count += one;
      others += 1 - one;
    }
  }
  lengths[down] = count;
  lengths[OTHER] = others;
}

/** Queues the collected cells at their current level. */
function requeue(grid: Grid, queue: LevelQueue, shift: number): void {
  const other = queue.stacks[OTHER]!;
  const length = queue.lengths[OTHER]!;
  queue.lengths[OTHER] = 0;
  for (let k = 0; k < length; k++) {
    const level = (grid.cells[other[k]!]! >>> shift) & LEVEL;
    if (level > 1) queue.push(level, other[k]!);
  }
}

function takeRow(cells: Uint16Array, from: number, sky: Uint8Array, block: Uint8Array, to: number, length: number): void {
  for (let x = 0; x < length; x++) {
    const c = cells[from + x]!;
    sky[to + x] = c & LEVEL;
    block[to + x] = c >>> BLOCK_SHIFT;
  }
}

/** One growable stack of cell indices per light level. Level 1 cells light nothing and are never drained. */
class LevelQueue {
  readonly stacks: Int32Array[] = Array.from({ length: 16 }, () => new Int32Array(1 << 12));
  readonly lengths = new Int32Array(16);

  push(level: number, cell: number): void {
    const length = this.lengths[level]!;
    if (length === this.stacks[level]!.length) this.reserve(level, 1);
    this.stacks[level]![length] = cell;
    this.lengths[level] = length + 1;
  }

  /** Grows the stack for `level`, keeping its entries, to room for at least `extra` more. */
  reserve(level: number, extra: number): void {
    const stack = this.stacks[level]!;
    const length = this.lengths[level]!;
    if (length + extra <= stack.length) return;
    const grown = new Int32Array(Math.max(stack.length * 2, length + extra));
    grown.set(stack.subarray(0, length));
    this.stacks[level] = grown;
  }

  clear(): void {
    this.lengths.fill(0);
  }
}

function field(
  size: Vec3,
  sky: Uint8Array,
  block: Uint8Array,
  grid: Uint16Array,
  toPadded: (x: number, y: number, z: number) => number,
): LightField {
  const [sx, sy, sz] = size;
  const inBorder = (x: number, y: number, z: number): boolean =>
    x >= -1 && x <= sx && y >= -1 && y <= sy && z >= -1 && z <= sz;
  return {
    size,
    sky,
    block,
    skyAt(x, y, z) {
      if (inBorder(x, y, z)) return grid[toPadded(x, y, z)]! & LEVEL;
      if (y > sy || x < -1 || x > sx || z < -1 || z > sz) return 15;
      return grid[toPadded(x, -1, z)]! & LEVEL;
    },
    blockAt(x, y, z) {
      return inBorder(x, y, z) ? grid[toPadded(x, y, z)]! >>> BLOCK_SHIFT : 0;
    },
  };
}
