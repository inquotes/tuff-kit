/**
 * Materials: what a build script fills with. A material is either one block (`'spruce_planks'`,
 * `'cobblestone_stairs[facing=east]'`, or a Family ID such as `'spruce'`) or a `Mix`, which picks a
 * block for each position. A Mix picks by hashing the position with a seed, never by call order, so
 * the same script always gives the same Schematic, and editing one part never reshuffles another.
 */

import type { Shape } from '../../renderer/src/core/catalog/index.ts';

export type Pos = readonly [x: number, y: number, z: number];

/** A block for each position. Made by `build.mix()` and `build.gradient()`. */
export class Mix {
  readonly #pick: (pos: Pos) => string;
  /** For messages: `mix(cobblestone 3, mossy_cobblestone 1)`. */
  readonly description: string;

  constructor(pick: (pos: Pos) => string, description: string) {
    this.#pick = pick;
    this.description = description;
  }

  /** The block this Mix puts at `pos`. */
  at(pos: Pos): string {
    return this.#pick(pos);
  }

  /** The same Mix with every pick passed through `f` (used for "the stairs of this Mix"). */
  map(f: (block: string, pos: Pos) => string, description: string): Mix {
    return new Mix((pos) => f(this.#pick(pos), pos), description);
  }

  toString(): string {
    return this.description;
  }
}

export type Material = string | Mix;

export function blockAt(material: Material, pos: Pos): string {
  return typeof material === 'string' ? material : material.at(pos);
}

/** A number in [0, 1) from a seed and a position; the same inputs always give the same number. */
export function random01(seed: number, pos: Pos, salt = 0): number {
  let h = (seed ^ Math.imul(salt, 0x9e3779b1)) | 0;
  for (const v of pos) {
    h = Math.imul(h ^ (v | 0), 0x5bd1e995);
    h ^= h >>> 15;
    h = Math.imul(h, 0x27d4eb2d);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** A stable 32-bit hash of a string (salts a Mix with its blocks, so two Mixes with one seed differ). */
export function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h | 0;
}

/** Weighted pick: `weights` need not sum to 1. */
export function weightedPick(blocks: readonly string[], weights: readonly number[], r: number): string {
  const total = weights.reduce((a, b) => a + b, 0);
  let x = r * total;
  for (let i = 0; i < blocks.length; i++) {
    x -= weights[i]!;
    if (x < 0) return blocks[i]!;
  }
  return blocks[blocks.length - 1]!;
}

export type Axis = 'x' | 'y' | 'z';
export const AXIS_INDEX: Readonly<Record<Axis, 0 | 1 | 2>> = { x: 0, y: 1, z: 2 };

/**
 * Which of `n` blocks (sorted dark to light) goes at `coordinate` on a gradient from `from` (darkest)
 * to `to` (lightest), with the band edges blurred by `noise` (in bands; 0 gives hard edges).
 */
export function gradientIndex(n: number, coordinate: number, from: number, to: number, noise: number, r: number): number {
  const t = from === to ? 0 : Math.min(1, Math.max(0, (coordinate - from) / (to - from)));
  const u = t * n + (r - 0.5) * 2 * noise;
  return Math.min(n - 1, Math.max(0, Math.floor(u)));
}

export type { Shape };
