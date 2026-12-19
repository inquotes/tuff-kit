import { expect, it } from 'vitest';
import { rawIngredients } from './recipes.ts';
import { zipSync } from 'fflate';
import { openZip } from '../../../core/assets/zip.ts';
import { resolveRecipes, suggestRecipes } from './recipes.ts';

it('drafts reachable sourcing decisions and leaves unknown items for review', () => {
  const archive = {
    'recipe/stick': {type:'minecraft:crafting_shapeless', ingredients:['#minecraft:planks'], result:{id:'minecraft:stick',count:4}},
    'recipe/stick_alt': {type:'minecraft:crafting_shapeless', ingredients:['minecraft:bamboo'], result:{id:'minecraft:stick'}},
    'tags/item/planks': {values:['minecraft:oak_planks','minecraft:spruce_planks']},
    'recipe/spruce_planks': {type:'minecraft:crafting_shapeless', ingredients:['minecraft:spruce_log'], result:{id:'minecraft:spruce_planks',count:4}},
  };
  const assets = openZip(zipSync(Object.fromEntries(Object.entries(archive).map(([key, json]) =>
    ['data/minecraft/' + key + '.json', Buffer.from(JSON.stringify(json))]))), 'synthetic');
  const quantities = {stick:4, stripped_spruce_log:3};
  const options = suggestRecipes(assets, quantities, () => true);
  expect(resolveRecipes(assets, quantities, options, () => true).raw).toEqual({spruce_log:4});
  expect(options.bases).toEqual(['spruce_log']);
  const existing = {bases:['stick']};
  const filled = suggestRecipes(assets, quantities, () => true, existing);
  expect(filled.bases).toEqual(['stick','spruce_log']);
  expect(filled.choices).toEqual({});
  expect(existing).toEqual({bases:['stick']});
  expect(suggestRecipes(assets,{mystery:1},()=>true).bases).not.toContain('mystery');
});

it('pools shared inputs across different depths and keeps indirect demand after checking', () => {
  const items = {
    clear: { quantity:100, recipe:{ yield:1, inputs:{ sand:1 } } },
    tinted: { quantity:100, recipe:{ yield:2, inputs:{ clear:1, shard:4 } } },
    plank: { quantity:1, recipe:{ yield:4, inputs:{ log:1 } } },
    pin: { quantity:1, recipe:{ yield:1, inputs:{ plank:1 } } },
    latch: { quantity:1, recipe:{ yield:1, inputs:{ pin:1, plank:1 } } },
    log: { recipe:null }, sand: { recipe:null }, shard: { recipe:null },
  };
  expect(rawIngredients(items)).toEqual({ sand:150, shard:200, log:1 });
  expect(rawIngredients(items, new Set(['clear']))).toEqual({ sand:50, shard:200, log:1 });
  expect(rawIngredients({ plank:{ ...items.plank, quantity:646 }, log:items.log })).toEqual({ log:162 });
});

it('rejects cycles, orphan inputs, zero batches and unsafe arithmetic', () => {
  const quantities = { quantity:2, recipe:{ yield:1, inputs:{ a:1 } } };
  expect(() => rawIngredients({ a:quantities })).toThrow(/cycle/);
  expect(() => rawIngredients({ b:quantities })).toThrow(/missing/);
  expect(() => rawIngredients({ a:{ recipe:null }, b:{ quantity:1, recipe:{ yield:0, inputs:{ a:2 } } } })).toThrow();
  expect(() => rawIngredients({ a:{ recipe:null }, b:{ ...quantities, recipe:{ yield:1, inputs:{ a:Number.MAX_SAFE_INTEGER } } } })).toThrow(/safe/);
});

it('chooses one shared tag alternative, counts consumed coal and excludes smelting fuel', () => {
  const archive = {
    'recipe/lamp': { type:'minecraft:crafting_shaped', pattern:['CF',' F'], key:{ C:['minecraft:coal','minecraft:charcoal'], F:'#minecraft:boards' }, result:{ id:'minecraft:lamp', count:2 } },
    'recipe/lamp_alt': { type:'minecraft:crafting_shapeless', ingredients:['minecraft:torch'], result:{ id:'minecraft:lamp' } },
    'recipe/glass': { type:'minecraft:smelting', ingredient:'minecraft:sand', result:{ id:'minecraft:glass' } },
    'tags/item/boards': { values:['minecraft:oak','minecraft:birch'] },
  };
  const zip = openZip(zipSync(Object.fromEntries(Object.entries(archive).map(([key, json]) =>
    ['data/minecraft/' + key + '.json', Buffer.from(JSON.stringify(json))]))), 'synthetic');
  const quantities = { lamp:3, glass:1, stripped_log:2 };
  const resolve = (choices={}) => resolveRecipes(zip, quantities, choices, id => id !== 'fake');
  expect(resolve().errors.join()).toMatch(/lamp_alt/);
  const options = {
    choices:{ lamp:'lamp' }, bases:['coal','birch','sand','log'],
    transformations:{ stripped_log:{ input:'log', reason:'Use axe' } },
    substitutions:{ 'coal|charcoal':'coal', '#boards':'birch' },
  };
  expect(resolve(options).raw).toEqual({ coal:2, birch:4, sand:1, log:2 });
  expect(resolve({ ...options, bases:['coal'] }).errors.join()).toContain('birch');
  expect(resolve({ ...options, substitutions:{ '#boards':'fake' } }).errors.length).toBeGreaterThan(0);
  expect(resolve({ ...options, transformations:{ stripped_log:{ input:'fake', reason:'Test' } } }).errors.join()).toContain('fake');
});
