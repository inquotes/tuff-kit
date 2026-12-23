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
  expect(suggestRecipes(assets,{mystery:1},()=>false).bases).not.toContain('mystery');
  expect(resolveRecipes(assets,{mystery:1},{},()=>false).errors.join()).toContain('Unknown item');
});

it('gathers dyes directly even with one recipe, preserving selected recipes and approved calculations', () => {
  const archive:Record<string,Uint8Array> = {};
  for (const [dye,flower] of [['red_dye','poppy'],['red_dye','rose_bush'],['yellow_dye','dandelion'],['yellow_dye','sunflower']] as const) {
    archive['data/minecraft/recipe/'+dye+'_from_'+flower+'.json'] = Buffer.from(JSON.stringify({
      type:'minecraft:crafting_shapeless',ingredients:['minecraft:'+flower],result:{id:'minecraft:'+dye},
    }));
  }
  archive['data/minecraft/recipe/green_dye.json'] = Buffer.from(JSON.stringify({
    type:'minecraft:smelting',ingredient:'minecraft:cactus',result:{id:'minecraft:green_dye'},
  }));
  const assets = openZip(zipSync(archive),'synthetic');
  const quantities = {red_dye:3,yellow_dye:7,green_dye:2};
  const known = () => true;
  expect(resolveRecipes(assets,quantities,{},known).recipeChoices).toMatchObject({
    red_dye:['red_dye_from_poppy','red_dye_from_rose_bush'],
    yellow_dye:['yellow_dye_from_dandelion','yellow_dye_from_sunflower'],
  });
  const defaults = suggestRecipes(assets,quantities,known);
  expect(defaults.choices).toEqual({});
  expect(defaults.bases).toEqual(Object.keys(quantities));
  expect(resolveRecipes(assets,quantities,defaults,known)).toMatchObject({errors:[],raw:quantities});
  expect(resolveRecipes(assets,quantities,{},known)).toMatchObject({errors:[],raw:quantities});
  const approved = {green_dye:{recipe:{yield:1,inputs:{cactus:1}}}};
  expect(resolveRecipes(assets,quantities,{},known,approved).raw).toEqual({red_dye:3,yellow_dye:7,cactus:2});
  const custom = suggestRecipes(assets,quantities,known,{choices:{red_dye:'red_dye_from_rose_bush'},bases:['rose_bush']});
  expect(resolveRecipes(assets,quantities,custom,known).raw).toEqual({rose_bush:3,yellow_dye:7,green_dye:2});
});

it('automatically gathers known items with no clear source, pooling finished and recipe demand', () => {
  const recipe = (id:string, ...ingredients:(string|string[])[]) => Buffer.from(JSON.stringify({
    type:'minecraft:crafting_shapeless',ingredients,result:{id,count:2},
  }));
  const assets = openZip(zipSync({
    'data/minecraft/recipe/tile.json':recipe('tile','obsidian','obsidian','red_dye'),
    'data/minecraft/recipe/trim_a.json':recipe('trim','stone'),
    'data/minecraft/recipe/trim_b.json':recipe('trim','clay'),
    'data/minecraft/recipe/lamp.json':recipe('lamp',['sun','moon']),
  }),'synthetic');
  const quantities = {tile:3,obsidian:1,lily_pad:4,trim:5,lamp:6};
  const known = () => true;
  const defaults = suggestRecipes(assets,quantities,known);
  expect(defaults.bases).toEqual(['obsidian','lily_pad','trim','lamp','red_dye']);
  for (const options of [{},defaults]) {
    const result = resolveRecipes(assets,quantities,options,known);
    expect(result.errors).toEqual([]);
    expect(result.items.obsidian).toEqual({quantity:1,recipe:null});
    expect(result.raw).toEqual({obsidian:5,lily_pad:4,trim:5,lamp:6,red_dye:2});
  }
  expect(resolveRecipes(assets,quantities,{choices:{trim:'bad'}},known).errors.join()).toContain('unavailable');
  expect(resolveRecipes(assets,quantities,{substitutions:{'sun|moon':'bad'}},known).errors.join()).toContain('substitutions');
});

it('hardens matching concrete powder and expands full batches without replacing gathering choices', () => {
  const powder = {type:'minecraft:crafting_shapeless', result:{id:'minecraft:red_concrete_powder',count:8},
    ingredients:[...Array(4).fill('minecraft:sand'),...Array(4).fill('minecraft:gravel'),'minecraft:red_dye']};
  const assets = openZip(zipSync({'data/minecraft/recipe/red_concrete_powder.json':Buffer.from(JSON.stringify(powder))}),'synthetic');
  const quantities = {red_concrete:9, red_concrete_powder:8, blue_concrete:2};
  const options = suggestRecipes(assets,quantities,()=>true,{bases:['red_dye','blue_concrete']});
  expect(resolveRecipes(assets,quantities,options,()=>true)).toMatchObject({
    errors:[],raw:{sand:12,gravel:12,red_dye:3,blue_concrete:2},
  });
  expect(suggestRecipes(assets,{fake_concrete:1},id=>id==='fake_concrete').transformations).toEqual({});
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
  expect(resolve().raw).toEqual({lamp:3,sand:1,stripped_log:2});
  const options = {
    choices:{ lamp:'lamp' }, bases:['coal','birch','sand','log'],
    transformations:{ stripped_log:{ input:'log', reason:'Use axe' } },
    substitutions:{ 'coal|charcoal':'coal', '#boards':'birch' },
  };
  expect(resolve(options).raw).toEqual({ coal:2, birch:4, sand:1, log:2 });
  expect(resolve({ ...options, bases:['coal'] }).raw).toEqual({ coal:2, birch:4, sand:1, log:2 });
  expect(resolve({ ...options, substitutions:{ '#boards':'fake' } }).errors.length).toBeGreaterThan(0);
  expect(resolve({ ...options, transformations:{ stripped_log:{ input:'fake', reason:'Test' } } }).errors.join()).toContain('fake');
});
