import { describe, expect, it } from 'vitest';
import type { FamilyEntry, FamilyMember } from '../../preload/api.ts';
import type { Shape } from '../../core/catalog/types.ts';
import {
  DEFAULT_FILTERS, groupFamilies, hueGroupOf, indexFamilies, memberMatches, pickFamilies, queryWords, suggestionsFor, type PickerFilters,
} from './pickerModel.ts';

const member = (name: string, shape: Shape, value = 50): FamilyMember => ({ id: `minecraft:${name.toLowerCase().replaceAll(' ', '_')}`, name, color: '#808080', shape, value });

function family(id: string, look: { value: number; hue?: number; chroma?: number }, members: FamilyMember[] = [member(id, 'full')]): FamilyEntry {
  const name = id.split('_').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');
  return {
    id, name, color: '#808080', value: look.value, hue: look.hue ?? 0, chroma: look.chroma ?? 0, valueRange: [look.value, look.value],
    shapes: [...new Set(members.map((m) => m.shape))], members,
  };
}

const spruce = family('spruce', { value: 38.5, hue: 73, chroma: 26.8 }, [member('Spruce Planks', 'full'), member('Spruce Stairs', 'stairs'), member('Spruce Log', 'pillar')]);
const yellowConcrete = family('yellow_concrete', { value: 75.7, hue: 80, chroma: 77 }, [member('Yellow Concrete', 'full'), member('Yellow Concrete Powder', 'full')]);
const deepslate = family('deepslate', { value: 34, hue: 290, chroma: 1.9 }, [member('Deepslate', 'pillar'), member('Deepslate Brick Stairs', 'stairs'), member('Deepslate Tile Wall', 'wall')]);
const calcite = family('calcite', { value: 89, hue: 123, chroma: 1.6 });
const crimson = family('crimson', { value: 27.9, hue: 354, chroma: 26.4 }, [member('Crimson Planks', 'full'), member('Crimson Stairs', 'stairs')]);
const pumpkin = family('pumpkin', { value: 56.4, hue: 67, chroma: 63.5 });
const barrier = family('barrier', { value: 0 });
const water = family('water', { value: 40, hue: 250, chroma: 40 }, [member('Water', 'other'), member('Bubble Column', 'other')]);
const all = [spruce, yellowConcrete, deepslate, calcite, crimson, pumpkin, barrier, water];
const index = indexFamilies(all);

const ids = (filters: Partial<PickerFilters>) =>
  pickFamilies(index, { ...DEFAULT_FILTERS, ...filters }).groups.flatMap((g) => g.families.map((f) => f.id));

describe('the picker filters', () => {
  it('keeps cube materials even when the Family also contains detail blocks', () => {
    const coral = family('dead_brain_coral', { value: 45 }, [member('Dead Brain Coral', 'other'), member('Dead Brain Coral Block', 'full')]);
    const leaves = family('oak_leaves', { value: 46 }, [member('Oak Leaves', 'leaves')]);
    const fungus = family('warped_fungus', { value: 47 }, [member('Warped Fungus', 'other'), member('Potted Warped Fungus', 'other')]);
    const candle = family('blue_candle', { value: 48 }, [member('Blue Candle', 'other')]);
    const entries = indexFamilies([coral, leaves, fungus, candle, calcite, deepslate, water]);
    const shown = (filters: Partial<PickerFilters>) =>
      pickFamilies(entries, { ...DEFAULT_FILTERS, sort: 'name', ...filters }).groups.flatMap((g) => g.families);

    expect(shown({})).toEqual([calcite, coral, deepslate, leaves]);
    expect(shown({ details: true })).toEqual([candle, calcite, coral, deepslate, leaves, fungus]);
    expect(shown({ technical: true })).toEqual([calcite, coral, deepslate, leaves, water]);
    expect(shown({ query: 'candle' })).toEqual([]);
    expect(shown({ query: 'candle', details: true })).toEqual([candle]);
  });

  it('hides technical Families unless asked', () => {
    expect(ids({})).not.toContain('barrier');
    expect(ids({})).not.toContain('water');
    expect(ids({ technical: true })).toEqual(expect.arrayContaining(['barrier', 'water']));
  });

  it('searches Family names, ids and block names, every word', () => {
    expect(ids({ query: 'stairs' }).sort()).toEqual(['crimson', 'deepslate', 'spruce']);
    expect(ids({ query: 'TILE deepslate' })).toEqual(['deepslate']);
    expect(ids({ query: 'yellow_concrete' })).toEqual(['yellow_concrete']);
    expect(ids({ query: '  powder  ' })).toEqual(['yellow_concrete']);
    expect(ids({ query: 'log stairs crimson' })).toEqual([]);
  });

  it('keeps Families that have every shape asked for', () => {
    expect(ids({ shapes: ['stairs'] }).sort()).toEqual(['crimson', 'deepslate', 'spruce']);
    expect(ids({ shapes: ['stairs', 'wall'] })).toEqual(['deepslate']);
  });

  it('shows, hides or only shows one-block Families', () => {
    expect(ids({ oneBlock: 'only' }).sort()).toEqual(['calcite', 'pumpkin']);
    expect(ids({ oneBlock: 'hide' })).not.toContain('calcite');
    expect(pickFamilies(index, DEFAULT_FILTERS).shown).toBe(6);
  });
});

describe('grouping', () => {
  it('groups by hue with greys apart and browns out of the warm hues, dark to light inside a group', () => {
    const groups = groupFamilies(all.filter((f) => f.id !== 'barrier' && f.id !== 'water'), 'hue');
    expect(groups.map((g) => [g.key, g.families.map((f) => f.id)])).toEqual([
      ['neutrals', ['deepslate', 'calcite']],
      ['reds', ['crimson']],
      ['oranges', ['pumpkin']],
      ['browns', ['spruce']],
      ['yellows', ['yellow_concrete']],
    ]);
  });

  it('puts a muted but light warm Family with the yellows, not the browns', () => {
    expect(hueGroupOf({ hue: 94, chroma: 30, value: 71.7 })).toBe('yellows'); // birch
    expect(hueGroupOf({ hue: 352, chroma: 30, value: 40 })).toBe('reds'); // wraps past 360
  });

  it('bands by value, 100 in the last band', () => {
    const groups = groupFamilies([calcite, family('white', { value: 100 }), spruce, crimson], 'value');
    expect(groups.map((g) => [g.label, g.families.map((f) => f.id)])).toEqual([
      ['Value 20–35', ['crimson']],
      ['Value 35–50', ['spruce']],
      ['Value 80–100', ['calcite', 'white']],
    ]);
  });

  it('sorts by name in one unlabelled group', () => {
    const groups = groupFamilies([spruce, calcite, crimson], 'name');
    expect(groups).toHaveLength(1);
    expect(groups[0]!.label).toBe('');
    expect(groups[0]!.families.map((f) => f.id)).toEqual(['calcite', 'crimson', 'spruce']);
    expect(groupFamilies([], 'name')).toEqual([]);
  });
});

describe('an id the listing does not know', () => {
  it('suggests Families with every word of it, plural dropped, shortest id first', () => {
    const more = indexFamilies([
      family('red_nether_brick', { value: 20 }, [member('Red Nether Bricks', 'full')]),
      family('nether_brick', { value: 20 }, [member('Nether Bricks', 'full'), member('Nether Brick Fence', 'fence')]),
      spruce,
    ]);
    expect(suggestionsFor('nether_bricks', more).map((f) => f.id)).toEqual(['nether_brick', 'red_nether_brick']);
    expect(suggestionsFor('not_a_family', more)).toEqual([]);
  });
});

describe('search words', () => {
  it('splits and lowercases, and finds the blocks the search names', () => {
    expect(queryWords('  Brick  WALL ')).toEqual(['brick', 'wall']);
    expect(memberMatches('Deepslate Brick Wall', ['brick', 'wall'])).toBe(true);
    expect(memberMatches('Deepslate Bricks', ['brick', 'wall'])).toBe(false);
    expect(memberMatches('Deepslate', [])).toBe(false);
  });
});
