/**
 * Which block states hold a fluid, and which: the game's `BlockState.getFluidState` as 26.3
 * decides it (`LiquidBlock`, the `getFluidState` overrides of the block classes), packed into one
 * small integer so per-cell code can compare and look it up cheaply.
 *
 * - `water` / `lava` by `level`: 0 is a source (amount 8), 1–7 flowing with amount 8 − level,
 *   8–15 falling with amount 8 (`LiquidBlock.getFluidState`: `stateCache[min(level, 8)]`).
 * - `waterlogged=true`: a water source.
 * - Always a water source, with no `waterlogged` property: the classes whose `getFluidState`
 *   returns water unconditionally (`BubbleColumnBlock`, `KelpBlock`, `KelpPlantBlock`,
 *   `SeagrassBlock`, `TallSeagrassBlock`).
 */

import type { BlockState } from '../types.ts';

/** Fluid kinds; `Fluid.isSame` treats the still and flowing forms of one fluid as the same. */
export const NO_FLUID = 0;
export const WATER = 1;
export const LAVA = 2;
export type FluidKind = typeof NO_FLUID | typeof WATER | typeof LAVA;

/** Blocks whose fluid is always a water source although they have no `waterlogged` property. */
export const ALWAYS_WATER: ReadonlySet<string> = new Set(['bubble_column', 'kelp', 'kelp_plant', 'seagrass', 'tall_seagrass']);

/**
 * A fluid state packed as `kind | amount << 2 | falling << 6`; 0 is no fluid. `amount` is 1–8
 * (`FluidState.getAmount`).
 */
export type FluidCode = number;

const SOURCE_AMOUNT = 8;

export function fluidCode(kind: FluidKind, amount: number, falling: boolean): FluidCode {
  return kind === NO_FLUID ? 0 : kind | (amount << 2) | (falling ? 64 : 0);
}

export function kindOf(code: FluidCode): FluidKind {
  return (code & 3) as FluidKind;
}

export function amountOf(code: FluidCode): number {
  return (code >> 2) & 15;
}

export function isFalling(code: FluidCode): boolean {
  return (code & 64) !== 0;
}

/** `FlowingFluid.getOwnHeight`: amount / 9 in float; 0 for no fluid. */
export function ownHeight(code: FluidCode): number {
  return code === 0 ? 0 : Math.fround(amountOf(code) / 9);
}

const WATER_SOURCE = fluidCode(WATER, SOURCE_AMOUNT, false);

/** The fluid a block state holds (0: none). */
export function fluidOf(state: BlockState): FluidCode {
  const { name, properties } = state;
  if (name.startsWith('minecraft:')) {
    const path = name.slice('minecraft:'.length);
    if (path === 'water' || path === 'lava') {
      const kind = path === 'water' ? WATER : LAVA;
      const level = Math.min(Math.max(Number.parseInt(properties['level'] ?? '0', 10) || 0, 0), 15);
      if (level === 0) return fluidCode(kind, SOURCE_AMOUNT, false);
      if (level < 8) return fluidCode(kind, SOURCE_AMOUNT - level, false);
      return fluidCode(kind, SOURCE_AMOUNT, true);
    }
    if (ALWAYS_WATER.has(path)) return WATER_SOURCE;
  }
  return properties['waterlogged'] === 'true' ? WATER_SOURCE : 0;
}

/** Whether the block itself is the fluid (claims the cell) rather than holding it (draws on top of its model). */
export function isFluidBlock(state: BlockState): boolean {
  return state.name === 'minecraft:water' || state.name === 'minecraft:lava' || state.name === 'minecraft:bubble_column';
}
