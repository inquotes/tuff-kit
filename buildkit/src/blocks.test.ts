import { describe, expect, it } from 'vitest';
import { allowedValues, BuildError, formatBlock, parseBlockSpec, resolveBlock, shapedId, suggestNames } from './blocks.ts';
import { testCatalog } from './testing.ts';

const catalog = testCatalog();

describe('parseBlockSpec and formatBlock', () => {
  it('reads an ID with optional namespace and properties', () => {
    expect(parseBlockSpec('spruce_stairs')).toEqual({ id: 'minecraft:spruce_stairs', props: {} });
    expect(parseBlockSpec(' minecraft:spruce_stairs[ facing = north , half=top ] ')).toEqual({ id: 'minecraft:spruce_stairs', props: { facing: 'north', half: 'top' } });
    expect(parseBlockSpec('spruce_stairs[]')).toEqual({ id: 'minecraft:spruce_stairs', props: {} });
  });
  it('rejects what is not a block, naming the problem', () => {
    expect(() => parseBlockSpec('Spruce Stairs')).toThrow(/is not a block.*spruce_stairs\[facing=north/);
    expect(() => parseBlockSpec('spruce_stairs[facing]')).toThrow(/key=value/);
    expect(() => parseBlockSpec('spruce_stairs[facing=north,facing=south]')).toThrow(/gives facing twice/);
  });
  it('writes blocks back without the minecraft namespace', () => {
    expect(formatBlock('minecraft:spruce_stairs', { facing: 'north' })).toBe('spruce_stairs[facing=north]');
    expect(formatBlock('minecraft:stone')).toBe('stone');
  });
});

describe('resolveBlock', () => {
  it('accepts blocks and turns a Family ID into its representative', () => {
    expect(resolveBlock(catalog, 'cobblestone_stairs[facing=east,half=top]')).toEqual({ id: 'minecraft:cobblestone_stairs', props: { facing: 'east', half: 'top' } });
    expect(resolveBlock(catalog, 'spruce')).toEqual({ id: 'minecraft:spruce_planks', props: {} });
  });
  it('suggests near names for an unknown block', () => {
    expect(() => resolveBlock(catalog, 'spruce_stair')).toThrow(BuildError);
    expect(() => resolveBlock(catalog, 'spruce_stair')).toThrow(/Unknown block "spruce_stair".*Did you mean spruce_stairs/);
    expect(suggestNames(catalog, 'cobble_wall')).toContain('cobblestone_wall');
    expect(suggestNames(catalog, 'glass_panes')[0]).toBe('glass_pane');
  });
  it('lists the properties when one is unknown, and the values when one is wrong', () => {
    expect(() => resolveBlock(catalog, 'spruce_stairs[facings=north]')).toThrow(/has no property "facings".*facing \(east\|north\|south\|west\), half \(bottom\|top\)/);
    expect(() => resolveBlock(catalog, 'spruce_stairs[facing=up]')).toThrow(/facing must be one of east, north, south, west, not "up"/);
    expect(() => resolveBlock(catalog, 'spruce_planks[axis=x]')).toThrow(/spruce_planks has no properties/);
    expect(() => resolveBlock(catalog, 'spruce_stairs[waterlogged=true]')).toThrow(/waterlogged is not supported/);
  });
  it('allows the values the game uses but the blockstate file never names', () => {
    expect(allowedValues(catalog.blocks['minecraft:spruce_fence']!)['north']).toEqual(['true', 'false']);
    expect(allowedValues(catalog.blocks['minecraft:cobblestone_wall']!)).toMatchObject({ up: ['true', 'false'], north: ['none', 'low', 'tall'] });
    expect(resolveBlock(catalog, 'spruce_fence[north=false]').props).toEqual({ north: 'false' });
    expect(resolveBlock(catalog, 'cobblestone_wall[east=none]').props).toEqual({ east: 'none' });
  });
});

describe('shapedId', () => {
  it('finds the same material in another shape, from a block or a Family', () => {
    expect(shapedId(catalog, 'spruce_planks', 'stairs')).toBe('minecraft:spruce_stairs');
    expect(shapedId(catalog, 'spruce', 'door')).toBe('minecraft:spruce_door');
    expect(shapedId(catalog, 'cobblestone_wall', 'slab')).toBe('minecraft:cobblestone_slab');
    expect(shapedId(catalog, 'cobblestone_stairs[facing=east]', 'full')).toBe('minecraft:cobblestone');
    expect(shapedId(catalog, 'spruce', 'pillar')).toBe('minecraft:spruce_log');
    expect(shapedId(catalog, 'spruce_log', 'stairs')).toBe('minecraft:spruce_stairs');
    expect(shapedId(catalog, 'mossy_cobblestone', 'stairs')).toBe('minecraft:mossy_cobblestone_stairs');
  });
  it("names the Family's shapes when it lacks one", () => {
    expect(() => shapedId(catalog, 'white_concrete', 'stairs')).toThrow(/white_concrete Family has no stairs.*It has: full/);
  });
});
