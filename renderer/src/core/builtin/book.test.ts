import { describe, expect, it } from 'vitest';
import type { CellContext, CellQuad, StatePart } from '../mesh/sources.ts';
import type { BlockState } from '../types.ts';
import { bakeEntityModel } from './boxes.ts';
import { BOOK_TEXTURE, bookModel, ENCHANTING_TABLE_BOOK, enchantingTableBookPose, enchantingTableBookSource, LECTERN_BOOK, lecternBookPose, lecternBookSource } from './book.ts';

const r = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
const state = (name: string, properties: Record<string, string> = {}): BlockState => ({ name: `minecraft:${name}`, properties });

function bounds(quads: readonly CellQuad[]): number[][] {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const q of quads) {
    for (let i = 0; i < 12; i++) {
      min[i % 3] = Math.min(min[i % 3]!, q.positions[i]!);
      max[i % 3] = Math.max(max[i % 3]!, q.positions[i]!);
    }
  }
  return [min.map(r), max.map(r)];
}

function emitted(part: StatePart): CellQuad[] {
  if (part.kind !== 'cell') throw new Error(`not a cell part: ${part.kind}`);
  const out: CellQuad[] = [];
  part.emit({} as CellContext, { quad: (q) => out.push(q) });
  return out;
}

const book = (facing: string) => bounds(bakeEntityModel(bookModel(LECTERN_BOOK), lecternBookPose(facing), { texture: BOOK_TEXTURE, renderType: 'solid' }));

describe('books', () => {
  it('the lectern’s open book lies over the sloped top, inside the block, turned with the facing', () => {
    const north = book('north');
    const [min, max] = north as [number[], number[]];
    for (const k of [0, 2]) {
      expect(min[k]!).toBeGreaterThanOrEqual(0);
      expect(max[k]!).toBeLessThanOrEqual(1);
    }
    expect(min[1]!).toBeGreaterThan(0.8);
    expect(max[1]!).toBeLessThan(1.3);
    // Open: its long side runs across the lectern (along x for north/south, z for east/west).
    expect(max[0]! - min[0]!).toBeGreaterThan(max[2]! - min[2]!);
    const east = book('east');
    expect(east[1]![2]! - east[0]![2]!).toBeGreaterThan(east[1]![0]! - east[0]![0]!);
    // South is north turned 180° about the centre.
    const south = book('south');
    expect(south).toEqual([[r(1 - north[1]![0]!), north[0]![1], r(1 - north[1]![2]!)], [r(1 - north[0]![0]!), north[1]![1], r(1 - north[0]![2]!)]]);
  });

  it('the enchanting table’s closed book floats above the table top', () => {
    const [min, max] = bounds(bakeEntityModel(bookModel(ENCHANTING_TABLE_BOOK), enchantingTableBookPose(), { texture: BOOK_TEXTURE, renderType: 'solid' })) as [number[], number[]];
    expect(min[1]!).toBeGreaterThan(0.75);
    expect(max[1]!).toBeLessThan(1.3);
    for (const k of [0, 2]) {
      expect(min[k]!).toBeGreaterThan(0);
      expect(max[k]!).toBeLessThan(1);
    }
  });

  it('sources add the book to lecterns that have one and to every enchanting table', () => {
    const lectern = lecternBookSource();
    expect(lectern.resolve(state('lectern', { facing: 'north', has_book: 'false' }))).toBeUndefined();
    const withBook = lectern.resolve(state('lectern', { facing: 'north', has_book: 'true' }))!;
    expect(withBook.adds).toBe(true);
    const quads = emitted(withBook.part);
    expect(quads.length).toBeGreaterThan(0);
    expect(new Set(quads.map((q) => q.texture))).toEqual(new Set([BOOK_TEXTURE]));
    expect(withBook.part.kind === 'cell' && withBook.part.textures).toContain(BOOK_TEXTURE);
    const table = enchantingTableBookSource().resolve(state('enchanting_table'))!;
    expect(table.adds).toBe(true);
    expect(emitted(table.part).length).toBeGreaterThan(0);
    expect(enchantingTableBookSource().resolve(state('lectern'))).toBeUndefined();
  });
});
