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

class MissingSubstitution extends Error {}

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
      const message = 'Choose substitutions["' + key + '"] from ' + alternatives.join(', ');
      throw selected === undefined ? new MissingSubstitution(message) : Error(message);
    }
    return selected;
  };
}

/** Reuse an approved single-recipe dye calculation so opening an older Release keeps its revision. */
export function resolveRecipes(assets: AssetSource, quantities: Counts, options: RecipeOptions, known: (id: string) => boolean,
  approved?: Record<string,Item>) {
  return traverse(assets,quantities,options,known,undefined,approved);
}

// Practical gathering stops, including traded items with a crafting recipe.
const gathered = new Set(`stone cobblestone cobbled_deepslate deepslate granite diorite andesite calcite
  tuff dripstone_block sand red_sand gravel clay_ball dirt rooted_dirt grass_block mud end_stone netherrack
  soul_soil soul_sand smooth_basalt sulfur cinnabar moss_block pale_moss_block vine short_grass azalea
  oxeye_daisy orange_tulip poppy dandelion rose_bush sunflower red_tulip wildflowers beetroot
  bell wheat sugar_cane bamboo kelp carrot potato beetroot_seeds wheat_seeds ice packed_ice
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

function traverse(assets: AssetSource, quantities: Counts, options: RecipeOptions, known: (id: string) => boolean, prefer?: string[],
  approved?: Record<string,Item>) {
  const byOutput = indexRecipes(assets);
  const ingredient = ingredientResolver(assets, options.substitutions ?? {},prefer);
  const bases = new Set(options.bases);
  const queue = new Set(Object.keys(quantities));
  const items: Record<string, Item> = {};
  const sources: Record<string, string> = {};
  const recipeChoices: Record<string,string[]> = {};
  const automaticBases: string[] = [];
  const errors: string[] = [];
  for (const id of queue) {
    const quantity = quantities[id];
    const direct = quantity === undefined ? {} : { quantity };
    const savedChoice = options.choices?.[id];
    function gather() {
      items[id] = { ...direct, recipe:null };
      sources[id] = 'Gather directly';
      if (!bases.has(id)) {
        automaticBases.push(id);
        if (prefer) options.bases!.push(id);
      }
    }
    try {
      if (!itemId(id) || !known(id)) throw Error('Unknown item for the selected client');
      const recipes = byOutput.get(id);
      const names = [...recipes?.keys() ?? []].sort();
      const dye = id.endsWith('_dye');
      if (!options.transformations?.[id] && (savedChoice !== undefined || names.length > 1 || (dye && names.length)))
        recipeChoices[id] = names;
      if (prefer && !bases.has(id) && !options.transformations?.[id] && !savedChoice && !dye) {
        const weather = /^(exposed|weathered|oxidized)_(.*copper.*)$/.exec(id);
        if (id.startsWith('stripped_') && known(id.slice(9))) {
          options.transformations![id] = {input:id.slice(9),reason:'Strip each block with an axe.'};
        } else if (id.endsWith('_concrete') && !recipes && known(id + '_powder')) {
          options.transformations![id] = {input:id + '_powder',reason:'Harden each powder block with water.'};
        } else if (weather && !recipes?.has(id)) {
          const input = weather[2] === 'copper' ? 'copper_block' : weather[2]!;
          if (known(input)) options.transformations![id] = {input,reason:'Allow each block to weather to the ' + weather[1] + ' stage.'};
        } else if (gathered.has(id) || /_(log|leaves|stem)$/.test(id)) {
          gather();
          continue;
        } else if (recipes && recipes.size > 1) {
          const name = [id,id + '_from_moss_block'].find(n => recipes.has(n));
          if (name) options.choices![id] = name;
        }
      }
      const choice = options.choices?.[id];
      const transformation = options.transformations?.[id];
      if (Number(bases.has(id)) + Number(choice !== undefined) + Number(transformation !== undefined) > 1) {
        throw Error('Select only one base, recipe or transformation');
      }
      const defaultDirect = names.length !== 1 || (dye && !approved?.[id]?.recipe);
      if (bases.has(id) || (!choice && !transformation && defaultDirect)) {
        gather();
        continue;
      }
      const inputs: Counts = {};
      let yieldCount = 1;
      if (transformation) {
        if (!itemId(transformation.input) || !transformation.reason?.trim()) throw Error('Describe the one-for-one transformation');
        inputs[transformation.input] = 1;
        sources[id] = transformation.reason;
      } else {
        const name = choice ?? names[0]!;
        const recipe = recipes?.get(name);
        if (!recipe) throw Error('Saved recipe ' + name + ' is unavailable. Choose a recipe or gather directly.');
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
      if (e instanceof MissingSubstitution && savedChoice === undefined) {
        if (prefer) delete options.choices![id];
        gather();
        continue;
      }
      errors.push(id + ': ' + (e as Error).message);
    }
  }
  let raw: Counts = {};
  if (!errors.length) {
    try { raw = rawIngredients(items); }
    catch (e) { errors.push((e as Error).message); }
  }
  return { items, raw, sources, recipeChoices, automaticBases, errors };
}
