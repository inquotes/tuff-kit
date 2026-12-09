/**
 * Block states the game works out for a player but Litematica pastes exactly as written: run once
 * over the whole Build just before saving, from the final neighbours, the way the game settles them
 * after every neighbour update.
 *
 * - Stairs `shape`: straight, inner_left/right, outer_left/right (StairBlock.getStairsShape).
 * - Fence, pane and iron-bar sides: true where the neighbour is one they join (same kind, a wall, a
 *   fence gate in line, or a block with a full face toward them), as the game decides.
 * - Wall sides (none/low/tall) and the wall's `up` post (WallBlock.shouldRaisePost).
 * - Fence gate `in_wall` (lowered between walls).
 * - Doors: a door placed on its own gets its upper half; `hinge` is right beside another door on
 *   its counter-clockwise side (a double door), else left; the upper half copies the lower.
 * - Every other property the script left out gets the game's default (`axis=y`, `facing=north`,
 *   `half=bottom`, `type=bottom`…), so the Schematic says exactly what it means.
 *
 * Properties the script gave are kept as given, even where the game would compute another value.
 */

import type { Catalog, CatalogBlock } from '../../renderer/src/core/catalog/index.ts';
import { AIR_IDS, allowedValues, defaultValue, formatBlock, type Placed } from './blocks.ts';
import { axisOf, clockwise, comparePos, counterClockwise, formatPos, HORIZONTAL, isDirection, key, opposite, step, unkey, type Direction } from './grid.ts';
import type { Pos } from './materials.ts';

export interface FinalState {
  readonly id: string;
  /** Every property the catalog lists for the block, keys sorted. */
  readonly props: Readonly<Record<string, string>>;
}

interface Working {
  id: string;
  block: CatalogBlock;
  props: Record<string, string>;
  given: Set<string>;
}

const CONNECTION_SIDES: readonly string[] = HORIZONTAL;
/** Blocks fences, walls and panes never join, even with a full face (Block.isExceptionForConnection). */
const NO_CONNECT = new Set(['minecraft:barrier', 'minecraft:carved_pumpkin', 'minecraft:jack_o_lantern', 'minecraft:melon', 'minecraft:pumpkin']);
/** Blocks that always raise a wall's post beneath them (the #wall_post_override tag). */
const POST_OVERRIDE = /(^minecraft:(torch|soul_torch|redstone_torch|copper_torch|tripwire)$)|(_sign|_banner|_pressure_plate)$/;

function isComputed(block: CatalogBlock, prop: string, state: Working): boolean {
  switch (block.shape) {
    case 'stairs':
      return prop === 'shape';
    case 'fence':
    case 'pane':
    case 'bars':
      return CONNECTION_SIDES.includes(prop);
    case 'wall':
      return CONNECTION_SIDES.includes(prop) || prop === 'up';
    case 'fence_gate':
      return prop === 'in_wall';
    case 'door':
      return prop === 'half' || (prop === 'hinge' && state.props['half'] !== 'upper');
    default:
      return false;
  }
}

/** Fills in every computed and default property. `placed` holds what the script put where. */
export function finishStates(catalog: Catalog, placed: ReadonlyMap<string, Placed>): { states: Map<string, FinalState>; warnings: string[] } {
  const warnings: string[] = [];
  const grid = new Map<string, Working>();
  const order = [...placed.keys()].map(unkey).sort(comparePos);
  for (const pos of order) {
    const p = placed.get(key(pos))!;
    if (AIR_IDS.has(p.id)) continue;
    const block = catalog.blocks[p.id];
    if (block === undefined) throw new Error(`Unknown block ${p.id} reached saving`);
    grid.set(key(pos), { id: p.id, block, props: { ...p.props }, given: new Set(Object.keys(p.props)) });
  }
  const at = (pos: Pos): Working | undefined => grid.get(key(pos));
  const positionsOf = (shape: string): Pos[] => order.filter((pos) => at(pos)?.block.shape === shape);

  // Doors: pair halves, adding the upper half of a door placed alone.
  const doorUppers = new Set<string>();
  for (const pos of positionsOf('door')) {
    const door = at(pos)!;
    if (doorUppers.has(key(pos))) continue;
    if (door.props['half'] === 'upper') {
      const below = at(step(pos, 'down'));
      if (below?.id !== door.id) warnings.push(`${formatBlock(door.id)} at ${formatPos(pos)} is an upper half with no lower half under it`);
      continue;
    }
    door.props['half'] = 'lower';
    const abovePos = step(pos, 'up');
    const above = at(abovePos);
    if (above === undefined) {
      grid.set(key(abovePos), { id: door.id, block: door.block, props: { half: 'upper' }, given: new Set() });
      order.push(abovePos);
      doorUppers.add(key(abovePos));
    } else if (above.id === door.id && above.props['half'] !== 'lower') {
      above.props['half'] = 'upper';
      doorUppers.add(key(abovePos));
    } else {
      warnings.push(`${formatBlock(door.id)} at ${formatPos(pos)} has no room for its upper half: ${formatPos(abovePos)} holds ${formatBlock(above.id)}`);
    }
  }
  order.sort(comparePos);

  // Defaults for everything not computed below.
  for (const state of grid.values()) {
    const allowed = allowedValues(state.block);
    for (const [prop, values] of Object.entries(allowed)) {
      if (prop in state.props || isComputed(state.block, prop, state)) continue;
      state.props[prop] = defaultValue(state.block, prop, values);
    }
  }

  // Door hinges, then the upper half copies the lower.
  for (const pos of positionsOf('door')) {
    const door = at(pos)!;
    if (door.props['half'] !== 'lower') continue;
    const facing = door.props['facing'] as Direction;
    if (!door.given.has('hinge') && 'hinge' in allowedValues(door.block)) {
      const isDoor = (p: Pos): boolean => {
        const n = at(p);
        return n !== undefined && n.id === door.id && n.props['half'] === 'lower';
      };
      const left = isDoor(step(pos, counterClockwise(facing)));
      const right = isDoor(step(pos, clockwise(facing)));
      door.props['hinge'] = left && !right ? 'right' : 'left';
    }
    const upper = at(step(pos, 'up'));
    if (upper !== undefined && upper.id === door.id && upper.props['half'] === 'upper') {
      for (const prop of ['facing', 'hinge', 'open', 'powered']) if (prop in door.props) upper.props[prop] = door.props[prop]!;
    }
  }

  // Stairs shapes (depend only on the neighbours' facing and half, never their shape).
  for (const pos of positionsOf('stairs')) {
    const stair = at(pos)!;
    if (!stair.given.has('shape')) stair.props['shape'] = stairShape(pos, stair, at);
  }

  // Fences, panes and bars.
  for (const shape of ['fence', 'pane', 'bars'] as const) {
    for (const pos of positionsOf(shape)) {
      const state = at(pos)!;
      for (const d of HORIZONTAL) {
        if (state.given.has(d) || !(d in allowedValues(state.block))) continue;
        state.props[d] = String(joins(state, at(step(pos, d)), d));
      }
    }
  }

  // Fence gates lower between walls.
  for (const pos of positionsOf('fence_gate')) {
    const gate = at(pos)!;
    if (gate.given.has('in_wall') || !('in_wall' in gate.props || 'in_wall' in allowedValues(gate.block))) continue;
    const facing = gate.props['facing'] as Direction;
    const isWall = (p: Pos): boolean => at(p)?.block.shape === 'wall';
    gate.props['in_wall'] = String(isWall(step(pos, clockwise(facing))) || isWall(step(pos, counterClockwise(facing))));
  }

  // Walls, top down: a side is tall when the block above covers it, which may be another wall.
  const walls = positionsOf('wall').sort((a, b) => b[1] - a[1] || comparePos(a, b));
  for (const pos of walls) {
    const wall = at(pos)!;
    const above = at(step(pos, 'up'));
    for (const d of HORIZONTAL) {
      if (wall.given.has(d)) continue;
      if (!joins(wall, at(step(pos, d)), d)) wall.props[d] = 'none';
      else wall.props[d] = coversWallSide(above, d) ? 'tall' : 'low';
    }
    if (!wall.given.has('up')) wall.props['up'] = String(raisesPost(wall, above));
  }

  const states = new Map<string, FinalState>();
  for (const pos of order) {
    const state = at(pos);
    if (state === undefined) continue;
    const props: Record<string, string> = {};
    for (const k of Object.keys(state.props).sort()) props[k] = state.props[k]!;
    states.set(key(pos), { id: state.id, props });
  }
  return { states, warnings };
}

function isFullCube(s: Working): boolean {
  if (s.block.shape === 'full' || s.block.shape === 'pillar' || s.block.shape === 'leaves') return true;
  return s.block.shape === 'slab' && s.props['type'] === 'double';
}

/** Whether `s` has a full, solid face on side `face` (what fences, walls and panes join). */
function sturdyFace(s: Working, face: Direction): boolean {
  if (isFullCube(s)) return true;
  if (s.block.shape === 'stairs') {
    const facing = s.props['facing'];
    if (!isDirection(facing)) return false;
    switch (s.props['shape']) {
      case 'straight':
        return face === facing;
      case 'inner_left':
        return face === facing || face === counterClockwise(facing);
      case 'inner_right':
        return face === facing || face === clockwise(facing);
      default:
        return false;
    }
  }
  return false;
}

function isException(s: Working): boolean {
  return s.block.shape === 'leaves' || NO_CONNECT.has(s.id) || s.id.endsWith('shulker_box');
}

/** A fence gate joins whatever is on either side of its hinges: neighbours across its facing axis. */
function gateInLine(gate: Working, d: Direction): boolean {
  const facing = gate.props['facing'];
  return isDirection(facing) && axisOf(facing) !== axisOf(d);
}

/** Whether `self` (a fence, pane, bars or wall) joins the neighbour `n` lying in direction `d`. */
function joins(self: Working, n: Working | undefined, d: Direction): boolean {
  if (n === undefined) return false;
  const shape = n.block.shape;
  const solid = sturdyFace(n, opposite(d)) && !isException(n);
  switch (self.block.shape) {
    case 'fence':
      if (shape === 'fence') return (self.id === 'minecraft:nether_brick_fence') === (n.id === 'minecraft:nether_brick_fence');
      if (shape === 'fence_gate') return gateInLine(n, d);
      return solid;
    case 'pane':
    case 'bars':
      return shape === 'pane' || shape === 'bars' || shape === 'wall' || solid;
    case 'wall':
      return shape === 'wall' || shape === 'pane' || shape === 'bars' || (shape === 'fence_gate' && gateInLine(n, d)) || solid;
    default:
      return false;
  }
}

/** A wall side is tall when the block above covers that side's whole height: a full cube, or a tall wall side. */
function coversWallSide(above: Working | undefined, d: Direction): boolean {
  if (above === undefined) return false;
  if (isFullCube(above)) return true;
  return above.block.shape === 'wall' && above.props[d] === 'tall';
}

/** WallBlock.shouldRaisePost, with "covers the post" read from shapes. */
function raisesPost(wall: Working, above: Working | undefined): boolean {
  if (above?.block.shape === 'wall' && above.props['up'] === 'true') return true;
  const [n, e, s, w] = (['north', 'east', 'south', 'west'] as const).map((d) => wall.props[d] ?? 'none');
  const none = (v: string | undefined): boolean => v === 'none';
  if ((none(n) && none(s) && none(e) && none(w)) || none(n) !== none(s) || none(e) !== none(w)) return true;
  if ((n === 'tall' && s === 'tall') || (e === 'tall' && w === 'tall')) return false;
  if (above === undefined) return false;
  if (POST_OVERRIDE.test(above.id)) return true;
  if (isFullCube(above)) return true;
  const shape = above.block.shape;
  if (shape === 'fence' || shape === 'pane' || shape === 'bars' || shape === 'chain') return true;
  if (shape === 'wall') {
    return above.props['up'] === 'true' || (above.props['north'] === 'tall' && above.props['south'] === 'tall') || (above.props['east'] === 'tall' && above.props['west'] === 'tall');
  }
  return false;
}

/** StairBlock.getStairsShape. */
function stairShape(pos: Pos, stair: Working, at: (p: Pos) => Working | undefined): string {
  const facing = stair.props['facing'];
  if (!isDirection(facing)) return 'straight';
  const half = stair.props['half'];
  const isStairs = (s: Working | undefined): s is Working => s !== undefined && s.block.shape === 'stairs';
  const canTakeShape = (face: Direction): boolean => {
    const n = at(step(pos, face));
    return !isStairs(n) || n.props['facing'] !== facing || n.props['half'] !== half;
  };
  const front = at(step(pos, facing));
  if (isStairs(front) && front.props['half'] === half) {
    const f2 = front.props['facing'];
    if (isDirection(f2) && axisOf(f2) !== axisOf(facing) && canTakeShape(opposite(f2))) {
      return f2 === counterClockwise(facing) ? 'outer_left' : 'outer_right';
    }
  }
  const back = at(step(pos, opposite(facing)));
  if (isStairs(back) && back.props['half'] === half) {
    const f3 = back.props['facing'];
    if (isDirection(f3) && axisOf(f3) !== axisOf(facing) && canTakeShape(f3)) {
      return f3 === counterClockwise(facing) ? 'inner_left' : 'inner_right';
    }
  }
  return 'straight';
}
