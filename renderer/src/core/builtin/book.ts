/**
 * The book drawn by lecterns, enchanting tables and the `book` special item model: the game's
 * `BookModel` (26.3), written from its layer definition and `setupAnim`, checked against the jar.
 * One 64×32 sheet (`entity/enchantment/enchanting_table_book`), drawn `entitySolid`.
 *
 * Parts (pixels, entity space): two covers (`left_lid`, `right_lid`, 6×10 and a hair thick, at
 * z ∓1), the spine (`seam`, turned a quarter about y), two page blocks (`left_pages`,
 * `right_pages`, 5×8×1) and two single flipping pages (5×8, flat). A pose is given by the
 * openness `o` and the two page flips `f1`, `f2` (`BookModel.State`): the left cover turns by
 * π + o, the right by −o, the page blocks by ±o and shift to x = sin o, the flipping pages turn
 * by o − 2·o·f.
 */

import type { GeometrySource, SourceContext } from '../mesh/sources.ts';
import { bakeEntityModel, DEGREES, fixedCellPart, horizontalYRot, Pose, type EntityModel } from './boxes.ts';

export const BOOK_TEXTURE = 'minecraft:entity/enchantment/enchanting_table_book';

export interface BookState {
  readonly openness: number;
  readonly pageFlip1: number;
  readonly pageFlip2: number;
}

/** `BookModel.State.forAnimation(time, leftPage, rightPage, open)`. */
export function bookStateForAnimation(time: number, leftPage: number, rightPage: number, open: number): BookState {
  return { openness: (Math.sin(time * 0.02) * 0.1 + 1.25) * open, pageFlip1: leftPage, pageFlip2: rightPage };
}

/** `LecternRenderer.BOOK_STATE`: forAnimation(0, 0.1, 0.9, 1.2). */
export const LECTERN_BOOK = bookStateForAnimation(0, 0.1, 0.9, 1.2);

/**
 * The enchanting table's book at rest, as a world with no player near and no time passed shows
 * it: time 0, flip 0 (so the page flips are frac(0.25)·1.6 − 0.3 = 0.1 and frac(0.75)·1.6 − 0.3
 * = 0.9), open 0 (closed).
 */
export const ENCHANTING_TABLE_BOOK = bookStateForAnimation(0, 0.1, 0.9, 0);

const THIN = 0.004999999888241291;

export function bookModel(state: BookState): EntityModel {
  const o = state.openness;
  const x = Math.sin(o);
  const flipPage = (f: number) => ({ offset: [x, 0, 0] as const, rotation: [0, o - 2 * o * f, 0] as const, boxes: [{ uv: [24, 10] as const, from: [0, -4, 0] as const, size: [5, 8, THIN] as const }] });
  return {
    sheet: [64, 32],
    parts: [
      { offset: [0, 0, -1], rotation: [0, Math.PI + o, 0], boxes: [{ uv: [0, 0], from: [-6, -5, -THIN], size: [6, 10, THIN] }] },
      { offset: [0, 0, 1], rotation: [0, -o, 0], boxes: [{ uv: [16, 0], from: [0, -5, -THIN], size: [6, 10, THIN] }] },
      { rotation: [0, Math.PI / 2, 0], boxes: [{ uv: [12, 0], from: [-1, -5, 0], size: [2, 10, THIN] }] },
      { offset: [x, 0, 0], rotation: [0, o, 0], boxes: [{ uv: [0, 10], from: [0, -4, -0.9900000095367432], size: [5, 8, 1] }] },
      { offset: [x, 0, 0], rotation: [0, -o, 0], boxes: [{ uv: [12, 10], from: [0, -4, -0.009999999776482582], size: [5, 8, 1] }] },
      flipPage(state.pageFlip1),
      flipPage(state.pageFlip2),
    ],
  };
}

/**
 * `LecternRenderer`: translate(½, 1.0625, ½) · rotateY(−yRot of facing's clockwise neighbour) ·
 * rotateZ(67.5°) · translate(0, −0.125, 0).
 */
export function lecternBookPose(facing: string | undefined): Pose {
  const clockwise: Record<string, string> = { north: 'east', east: 'south', south: 'west', west: 'north' };
  const yRot = horizontalYRot(clockwise[facing ?? 'north']) ?? 0;
  return Pose.IDENTITY.translate(0.5, 1.0625, 0.5)
    .rotateY(-yRot * DEGREES)
    .rotateZ(67.5 * DEGREES)
    .translate(0, -0.125, 0);
}

/**
 * `EnchantTableRenderer` at rest: translate(½, ¾, ½) · translate(0, 0.1 + sin(0)·0.01, 0) ·
 * rotateY(−rot) · rotateZ(80°), with rot 0 (the book turns towards the nearest player; with
 * none it drifts, so any angle is one the game shows).
 */
export function enchantingTableBookPose(): Pose {
  return Pose.IDENTITY.translate(0.5, 0.75, 0.5).translate(0, 0.1, 0).rotateZ(80 * DEGREES);
}

/** The lectern's book, drawn on top of its JSON model when `has_book=true`. */
export function lecternBookSource(): GeometrySource {
  const parts = new Map<string, ReturnType<typeof fixedCellPart>>();
  return {
    name: 'lectern book',
    resolve(state) {
      if (state.name !== 'minecraft:lectern' || state.properties['has_book'] !== 'true') return undefined;
      const facing = state.properties['facing'] ?? 'north';
      let part = parts.get(facing);
      if (part === undefined) {
        part = fixedCellPart(bakeEntityModel(bookModel(LECTERN_BOOK), lecternBookPose(facing), { texture: BOOK_TEXTURE, renderType: 'solid' }));
        parts.set(facing, part);
      }
      return { part, adds: true };
    },
  };
}

/** The enchanting table's book, drawn on top of its JSON model. */
export function enchantingTableBookSource(_context?: SourceContext): GeometrySource {
  let part: ReturnType<typeof fixedCellPart> | undefined;
  return {
    name: 'enchanting table book',
    resolve(state) {
      if (state.name !== 'minecraft:enchanting_table') return undefined;
      part ??= fixedCellPart(bakeEntityModel(bookModel(ENCHANTING_TABLE_BOOK), enchantingTableBookPose(), { texture: BOOK_TEXTURE, renderType: 'solid' }));
      return { part, adds: true };
    },
  };
}
