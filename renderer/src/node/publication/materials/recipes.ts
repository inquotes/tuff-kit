import { itemId, type Counts } from './survival.ts';
import type { FileRecord } from '../source.ts';
import type { AssetSource } from '../../../core/types.ts';
import { readJson } from '../../../core/assets/files.ts';

export interface Item {
  recipe: { yield: number; inputs: Counts } | null;
  quantity?: number;
  display?: { name: string; stack: number; icon: FileRecord };
}

function positive(id: string, n: number): number {
  if (!Number.isSafeInteger(n) || n <= 0) throw Error(id + ': expected a positive safe integer');
  return n;
}

/** Format 1. Resolve each item only after all recipes that consume it have contributed. */
export function rawIngredients(items: Record<string, Item>, finished = new Set<string>()): Counts {
  const pending: Counts = Object.create(null);
  const demand: Counts = Object.create(null);
  for (const [id, { recipe, quantity }] of Object.entries(items)) {
    if (!itemId(id)) throw Error('Invalid item ID: ' + id);
    const required = quantity === undefined ? 0 : positive(id, quantity);
    demand[id] = finished.has(id) ? 0 : required;
    if (recipe === null) continue;
    positive(id, recipe.yield);
    if (!Object.keys(recipe.inputs).length) throw Error(id + ': empty recipe');
    for (const [input, n] of Object.entries(recipe.inputs)) {
      if (!Object.hasOwn(items, input)) throw Error(id + ': missing recipe input ' + input);
      positive(input, n);
      pending[input] = (pending[input] ?? 0) + 1;
    }
  }
  const ready = Object.keys(items).filter(id => !pending[id]);
  for (const id of ready) if (!items[id]!.quantity) throw Error(id + ': unused item');
  const raw: Counts = {};
  for (const id of ready) {
    const { recipe } = items[id]!;
    const units = demand[id]!;
    if (recipe === null) {
      if (units) raw[id] = units;
      continue;
    }
    const batches = Math.ceil(units / recipe.yield);
    for (const [input, n] of Object.entries(recipe.inputs)) {
      demand[input]! += batches * n;
      if (!Number.isSafeInteger(demand[input])) throw Error(input + ': count exceeds safe integer range');
      if (--pending[input]! === 0) ready.push(input);
    }
  }
  if (ready.length !== Object.keys(items).length) {
    throw Error('Recipe cycle blocks ' + Object.keys(pending).filter(id => pending[id]).join(', '));
  }
  return raw;
}

export interface RecipeOptions {
  bases?: string[];
  choices?: Record<string, string>;
  substitutions?: Record<string, string>;
  transformations?: Record<string, { input: string; reason: string }>;
}

type Ingredient = string | string[];
type ClientRecipe = {
  result?: { id: string; count?: number };
} & (
  | { type: 'minecraft:crafting_shaped'; key: Record<string, Ingredient>; pattern: string[] }
  | { type: 'minecraft:crafting_shapeless'; ingredients: Ingredient[] }
  | { type: 'minecraft:smelting'; ingredient: Ingredient }
);

function indexRecipes(assets: AssetSource) {
  const byOutput = new Map<string, Map<string, ClientRecipe>>();
  const prefix = 'data/minecraft/recipe/';
  for (const path of assets.list(prefix)) {
    if (!path.endsWith('.json')) continue;
    const recipe = readJson(assets, path) as ClientRecipe;
    if (!recipe.result?.id || !['minecraft:crafting_shaped', 'minecraft:crafting_shapeless', 'minecraft:smelting'].includes(recipe.type)) continue;
    const output = recipe.result.id.replace(/^minecraft:/, '');
    if (!byOutput.has(output)) byOutput.set(output, new Map());
    byOutput.get(output)!.set(path.slice(prefix.length, -5), recipe);
  }
  return byOutput;
}

function slots(recipe: ClientRecipe): Ingredient[] {
  switch (recipe.type) {
    case 'minecraft:smelting': return [recipe.ingredient];
    case 'minecraft:crafting_shapeless': return recipe.ingredients;
    case 'minecraft:crafting_shaped':
      return Array.from(recipe.pattern.join('')).filter(c => c !== ' ').map(c => recipe.key[c]!);
  }
}

function ingredientResolver(assets: AssetSource, substitutions: Record<string, string>, prefer?: string[]) {
  function members(value: string, ancestors: string[]): string[] {
    if (!value.startsWith('#')) return [value.replace(/^minecraft:/, '')];
    if (ancestors.includes(value)) throw Error('Ingredient tag cycle at ' + value);
    const tag = value.slice(1).replace(/^minecraft:/, '');
    const data = readJson(assets, 'data/minecraft/tags/item/' + tag + '.json') as { values: string[] } | undefined;
    if (!data?.values?.length) throw Error('Unknown or empty ingredient tag ' + value);
    return data.values.flatMap(entry => members(entry, [...ancestors, value]));
  }
  return (slot: Ingredient) => {
    const entries = typeof slot === 'string' ? [slot] : slot;
    const key = entries.map(s => s.replace('minecraft:', '')).join('|');
    const alternatives = [...new Set(entries.flatMap(value => members(value, [])))];
    if (prefer && alternatives.length > 1 && !substitutions[key]) {
      const pick = prefer.find(id => alternatives.includes(id)) ??
        alternatives.find(id => !id.startsWith('stripped_') && /_(log|stem)$/.test(id));
      if (pick) substitutions[key] = pick;
    }
    const selected = alternatives.length === 1 ? alternatives[0] : substitutions[key];
    if (!selected || !alternatives.includes(selected)) {
      throw Error('Choose substitutions["' + key + '"] from ' + alternatives.join(', '));
    }
    return selected;
  };
}

/** Traverse only reachable inputs. An unresolved decision stays a blocker, never an inferred base. */
export function resolveRecipes(assets: AssetSource, quantities: Counts, options: RecipeOptions, known: (id: string) => boolean) {
  return traverse(assets,quantities,options,known);
}

// Practical gathering stops, including traded items. Never turn an arbitrary
// missing recipe into a base just to make validation pass.
const gathered = new Set(`stone cobblestone cobbled_deepslate deepslate granite diorite andesite calcite
  tuff dripstone_block sand red_sand gravel clay_ball dirt rooted_dirt grass_block mud end_stone netherrack
  soul_soil soul_sand smooth_basalt sulfur cinnabar moss_block pale_moss_block vine short_grass azalea
  oxeye_daisy orange_tulip bell wheat sugar_cane bamboo kelp carrot potato beetroot_seeds wheat_seeds ice packed_ice
  honeycomb leather string wool white_wool slime_ball feather flint coal redstone lapis_lazuli emerald diamond
  iron_ingot copper_ingot gold_ingot quartz amethyst_shard glowstone_dust ink_sac bone_meal nether_wart
  prismarine_shard prismarine_crystals gunpowder blaze_rod snowball cactus cocoa_beans`.split(/\s+/));

export function suggestRecipes(assets: AssetSource, quantities: Counts, known: (id: string) => boolean, prior: RecipeOptions = {}) {
  const options = {
    bases:[...prior.bases ?? []], choices:{...prior.choices},
    transformations:{...prior.transformations}, substitutions:{...prior.substitutions},
  };
  const woods = Object.keys(quantities).sort((a,b) => quantities[b]! - quantities[a]!)
    .flatMap(id => id.match(/^(?:stripped_)?(\w+)_(?:log|planks|wood|stem|hyphae)$/)?.[1] ?? []);
  const prefer = ['coal','sand','sandstone','red_sandstone','bamboo_block','cobblestone','soul_sand','white_wool',
    ...[...woods,'oak','spruce'].flatMap(w => ['log','stem','planks','slab'].map(s => w + '_' + s))];
  traverse(assets,quantities,options,known,prefer);
  return options;
}

function traverse(assets: AssetSource, quantities: Counts, options: RecipeOptions, known: (id: string) => boolean, prefer?: string[]) {
  const byOutput = indexRecipes(assets);
  const ingredient = ingredientResolver(assets, options.substitutions ?? {},prefer);
  const bases = new Set(options.bases);
  const queue = new Set(Object.keys(quantities));
  const items: Record<string, Item> = {};
  const sources: Record<string, string> = {};
  const errors: string[] = [];
  for (const id of queue) {
    try {
      if (!itemId(id) || !known(id)) throw Error('Unknown item for the selected client');
      if (prefer && !bases.has(id) && !options.transformations?.[id] && !options.choices?.[id]) {
        const recipes = byOutput.get(id);
        const weather = /^(exposed|weathered|oxidized)_(.*copper.*)$/.exec(id);
        if (id.startsWith('stripped_') && known(id.slice(9))) {
          options.transformations![id] = {input:id.slice(9),reason:'Strip each block with an axe.'};
        } else if (weather && !recipes?.has(id)) {
          const input = weather[2] === 'copper' ? 'copper_block' : weather[2]!;
          if (known(input)) options.transformations![id] = {input,reason:'Allow each block to weather to the ' + weather[1] + ' stage.'};
        } else if (gathered.has(id) || /_(log|leaves|stem)$/.test(id)) {
          bases.add(id);
          options.bases!.push(id);
        } else if (recipes && recipes.size > 1) {
          const name = [id,id + '_from_moss_block',id + '_from_oxeye_daisy',id + '_from_orange_tulip'].find(n => recipes.has(n));
          if (name) options.choices![id] = name;
        }
      }
      const choice = options.choices?.[id];
      const transformation = options.transformations?.[id];
      const quantity = quantities[id];
      const direct = quantity === undefined ? {} : { quantity };
      if (Number(bases.has(id)) + Number(choice !== undefined) + Number(transformation !== undefined) > 1) {
        throw Error('Select only one base, recipe or transformation');
      }
      if (bases.has(id)) {
        items[id] = { ...direct, recipe: null };
        sources[id] = 'Reviewed base';
        continue;
      }
      const inputs: Counts = {};
      let yieldCount = 1;
      if (transformation) {
        if (!itemId(transformation.input) || !transformation.reason?.trim()) throw Error('Describe the one-for-one transformation');
        inputs[transformation.input] = 1;
        sources[id] = transformation.reason;
      } else {
        const recipes = byOutput.get(id);
        const names = [...recipes?.keys() ?? []];
        const name = choice ?? (names.length === 1 ? names[0] : undefined);
        const recipe = name && recipes?.get(name);
        if (!name || !recipe) {
          const help = names.length ? 'Set choices.' + id + ' to one of ' + names.join(', ') : 'No supported recipe';
          throw Error(help + ', specify a transformation or list in bases');
        }
        for (const slot of slots(recipe)) {
          const input = ingredient(slot);
          if (!itemId(input)) throw Error('Invalid ingredient ' + input);
          inputs[input] = (inputs[input] ?? 0) + 1;
        }
        yieldCount = positive(id, recipe.result?.count ?? 1);
        sources[id] = name + ' (' + recipe.type + ')';
      }
      items[id] = { ...direct, recipe: { yield: yieldCount, inputs } };
      for (const input of Object.keys(inputs)) queue.add(input);
    } catch (e) {
      errors.push(id + ': ' + (e as Error).message);
    }
  }
  let raw: Counts = {};
  if (!errors.length) {
    try { raw = rawIngredients(items); }
    catch (e) { errors.push((e as Error).message); }
  }
  return { items, raw, sources, errors };
}
