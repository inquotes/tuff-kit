import { expect, it } from 'vitest';
import { buildVolume, parseLitematic } from '../schematic/index.ts';
import { litematic } from '../schematic/test-litematic.ts';
import { cutaway } from './cutaway.ts';

const volume = buildVolume(parseLitematic(litematic([{
  name: 'cart', position: [-1, 0, 2], size: [3, 2, 1],
  table: [{ name: 'minecraft:air' }, { name: 'minecraft:rail', properties: { shape: 'east_west' } }],
  cells: [1, 1, 1, 1, 0, 0],
  entities: [{ id: 'minecraft:minecart', pos: [1.5, 1.2, 0.5] }],
}])));

it('frames a cutaway in merged coordinates with the cart and its rail, leaving the source alone', () => {
  const { hidden, min, max } = cutaway(volume, {
    keep: [[1, 0, 0, 2, 1, 0]], hide: [[2, 0, 0, 2, 1, 0]],
  });
  expect([...hidden]).toEqual([1, 0, 1, 1, 0, 1]);
  expect(min).toEqual([1, 0, 0]);
  expect(max).toEqual([2, 2, 1]);
  expect([...volume.cells]).toEqual([1, 1, 1, 1, 0, 0]);
  expect(volume.states[1]?.properties).toEqual({ shape: 'east_west' });
});

it('respects layer and Region cuts and rejects empty or obsolete selections', () => {
  expect([...cutaway(volume, { layers: [0, 0] }).hidden]).toEqual([0, 0, 0, 1, 1, 1]);
  expect(() => cutaway(volume, { hiddenRegions: ['cart'] })).toThrow(/empty/i);
  expect(() => cutaway(volume, { hiddenRegions: ['old'] })).toThrow(/old/);
  expect(() => cutaway(volume, { layers: [0, 3] })).toThrow(/layers/);
  expect(() => cutaway(volume, { keep: [[0, 0, 0, 3, 0, 0]] })).toThrow(/box/);
  expect(() => cutaway(volume, { keep: [[2, 1, 0, 2, 1, 0]] })).toThrow(/empty/i);
});
