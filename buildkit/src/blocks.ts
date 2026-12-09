/**
 * Block states as a build script writes them (`spruce_stairs[facing=north,half=top]`), checked
 * against the block catalog, with error messages that say what to write instead.
 */

import type { Catalog, CatalogBlock, CatalogFamily, Shape } from '../../renderer/src/core/catalog/index.ts';

/** A block as the script placed it: its ID and only the properties the script gave. */
export interface Placed {
  /** Namespaced ID, `minecraft:spruce_stairs`. */
  readonly id: string;
  readonly props: Readonly<Record<string, string>>;
}

/**
 * A mistake in a build script: an unknown block, a bad property, a bad coordinate. The message
 * ends with the line of the script that made it (`[build.ts:23]`), found from the stack.
 */
export class BuildError extends Error {
  override name = 'BuildError';

  constructor(message: string) {
    super(message + whereInScript());
  }
}

const OWN_DIR = import.meta.dirname;

/** ` [build.ts:23]`: the first stack frame outside buildkit, the renderer and node_modules. */
function whereInScript(): string {
  for (const line of (new Error().stack ?? '').split('\n').slice(1)) {
    const m = /(file:\/\/\/[^\s()]+|\/[^\s():]+):(\d+):\d+\)?$/.exec(line.trim());
    if (!m) continue;
    const file = decodeURI(m[1]!.replace(/^file:\/\//, ''));
    if (file.startsWith(OWN_DIR) || file.includes('/renderer/src/') || file.includes('/node_modules/')) continue;
    return ` [${file.slice(file.lastIndexOf('/') + 1)}:${m[2]}]`;
  }
  return '';
}

export const AIR_IDS: ReadonlySet<string> = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air']);

const SPEC = /^\s*([a-z0-9_.-]+:)?([a-z0-9_./-]+)\s*(?:\[([^\]]*)\])?\s*$/;

/** Splits `minecraft:spruce_stairs[facing=north]` into its ID and properties, without checking them. */
export function parseBlockSpec(text: string): { id: string; props: Record<string, string> } {
  const m = SPEC.exec(text);
  if (!m) {
    throw new BuildError(`"${text}" is not a block. Write a block ID with optional properties, like spruce_stairs[facing=north,half=top]`);
  }
  const id = `${m[1] ?? 'minecraft:'}${m[2]}`;
  const props: Record<string, string> = {};
  const inner = m[3]?.trim() ?? '';
  if (inner !== '') {
    for (const pair of inner.split(',')) {
      const eq = pair.indexOf('=');
      const key = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (eq < 0 || key === '' || value === '') throw new BuildError(`"${text}": properties are written key=value, separated by commas (found "${pair.trim()}")`);
      if (key in props) throw new BuildError(`"${text}" gives ${key} twice`);
      props[key] = value;
    }
  }
  return { id, props };
}

/** `minecraft:spruce_stairs` + `{facing: north}` → `spruce_stairs[facing=north]` (properties in the order given). */
export function formatBlock(id: string, props: Readonly<Record<string, string>> = {}): string {
  const short = id.startsWith('minecraft:') ? id.slice('minecraft:'.length) : id;
  const keys = Object.keys(props);
  return keys.length === 0 ? short : `${short}[${keys.map((k) => `${k}=${props[k]}`).join(',')}]`;
}

/**
 * The values each property of a block may take. The catalog lists only the values the blockstate
 * file mentions, so values the game also uses are added back: `false` beside a lone `true`
 * (fence and pane sides, a wall's `up`) and `none` beside `low`/`tall` (wall sides).
 */
export function allowedValues(block: CatalogBlock): Record<string, readonly string[]> {
  const out: Record<string, readonly string[]> = {};
  for (const [key, values] of Object.entries(block.properties)) {
    const set = [...values];
    if (set.length > 0 && set.every((v) => v === 'true' || v === 'false') && !set.includes('false')) set.push('false');
    if (set.includes('low') || set.includes('tall')) {
      if (!set.includes('none')) set.unshift('none');
    }
    out[key] = set;
  }
  return out;
}

function describeProperties(block: CatalogBlock): string {
  const allowed = allowedValues(block);
  const keys = Object.keys(allowed);
  if (keys.length === 0) return `${formatBlock(block.id)} has no properties`;
  return `${formatBlock(block.id)}'s properties: ${keys.map((k) => `${k} (${allowed[k]!.join('|')})`).join(', ')}`;
}

/**
 * Reads a block written as a string and checks it against the catalog: the ID must be a block of
 * the Target version (or a Family ID, which means the Family's representative block), and every
 * property must be one the block has, with an allowed value.
 */
export function resolveBlock(catalog: Catalog, text: string): Placed {
  const { id, props } = parseBlockSpec(text);
  let block = catalog.blocks[id];
  if (block === undefined && id.startsWith('minecraft:')) {
    const family = catalog.families[id.slice('minecraft:'.length)];
    if (family !== undefined) block = catalog.blocks[family.representative];
  }
  if (block === undefined) {
    const near = suggestNames(catalog, id);
    throw new BuildError(`Unknown block "${text.trim()}" in ${catalog.version}.${near.length > 0 ? ` Did you mean ${near.join(', ')}?` : ''}`);
  }
  if (AIR_IDS.has(block.id) && Object.keys(props).length > 0) throw new BuildError(`"${text}": air has no properties`);
  const allowed = allowedValues(block);
  for (const [key, value] of Object.entries(props)) {
    const values = allowed[key];
    if (values === undefined) {
      const why = key === 'waterlogged' ? ' (buildkit places no water: waterlogged is not supported)' : '';
      throw new BuildError(`"${text}": ${formatBlock(block.id)} has no property "${key}"${why}. ${describeProperties(block)}`);
    }
    if (!values.includes(value)) throw new BuildError(`"${text}": ${key} must be one of ${values.join(', ')}, not "${value}"`);
  }
  return { id: block.id, props };
}

/** Up to five block or Family IDs close to `id` (without `minecraft:`), nearest first. */
export function suggestNames(catalog: Catalog, id: string): string[] {
  const query = id.replace(/^minecraft:/, '');
  const names = [
    ...Object.keys(catalog.blocks).map((b) => b.replace(/^minecraft:/, '')),
    ...Object.keys(catalog.families).filter((f) => catalog.blocks[`minecraft:${f}`] === undefined),
  ];
  const words = query.split('_').filter((w) => w.length > 2);
  const scored = names.map((name) => {
    let score = editDistance(query, name);
    const similarLength = Math.min(name.length, query.length) / Math.max(name.length, query.length) >= 0.5;
    if (similarLength && (name.includes(query) || query.includes(name))) score = Math.min(score, 1 + Math.abs(name.length - query.length) / 4);
    const shared = words.filter((w) => name.split('_').some((n) => n.startsWith(w.slice(0, Math.max(3, w.length - 1))))).length;
    score -= shared * 0.75;
    return { name, score };
  });
  const limit = Math.max(2, query.length / 3);
  return scored
    .filter((s) => s.score <= limit)
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
    .slice(0, 5)
    .map((s) => s.name);
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const old = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = old;
    }
  }
  return row[b.length]!;
}

/**
 * The block of a given shape made of the same material: (`spruce_planks`, `stairs`) →
 * `minecraft:spruce_stairs`; (`spruce`, `door`) → `minecraft:spruce_door`; (`cobblestone_wall`,
 * `slab`) → `minecraft:cobblestone_slab`; (`spruce`, `pillar`) → `minecraft:spruce_log`;
 * (`spruce_log`, `full`) → `minecraft:spruce_planks`. Looks at the block's own variants first,
 * then its Family's. Throws, naming the shapes there are, when the Family has none of that shape.
 */
export function shapedId(catalog: Catalog, material: string, shape: Shape): string {
  const { id } = parseBlockSpec(material);
  const block = catalog.blocks[id] ?? catalog.blocks[catalog.families[id.replace(/^minecraft:/, '')]?.representative ?? ''];
  if (block === undefined) resolveBlock(catalog, material); // throws with suggestions
  const b = block!;
  if (b.shape === shape) return b.id;
  const base = b.base === undefined ? b : catalog.blocks[b.base];
  if (shape === 'full' && base !== undefined && base.shape === 'full') return base.id;
  const own = base?.variants?.[shape];
  if (own !== undefined) return own;
  const family: CatalogFamily | undefined = catalog.families[b.family];
  const members = family?.shapes[shape];
  if (members === undefined || members.length === 0) {
    const has = Object.keys(family?.shapes ?? {}).join(', ');
    throw new BuildError(`The ${family?.name ?? b.family} Family has no ${shape} (asked for the ${shape} of ${formatBlock(b.id)}). It has: ${has}`);
  }
  // Prefer the member whose name shares the most with the block's own (mossy_cobblestone → mossy_cobblestone_stairs).
  const stem = (base ?? b).id.replace(/^minecraft:/, '').replace(/_(planks|bricks|block)$/, '').replace(/s$/, '');
  const ranked = [...members].sort((x, y) => Number(y.includes(stem)) - Number(x.includes(stem)) || x.localeCompare(y));
  return ranked[0]!;
}

/** The game's default for a property the script left out. */
export function defaultValue(block: CatalogBlock, key: string, values: readonly string[]): string {
  const special = DEFAULTS[`${block.id}|${key}`] ?? DEFAULTS[`*|${key}`];
  if (special !== undefined && values.includes(special)) return special;
  for (const v of ['false', 'none', 'bottom', 'lower', 'straight', 'single', 'floor', '0']) if (values.includes(v)) return v;
  return values[0]!;
}

const DEFAULTS: Readonly<Record<string, string>> = {
  '*|facing': 'north',
  '*|axis': 'y',
  '*|hinge': 'left',
  '*|face': 'wall',
  '*|rotation': '0',
  'minecraft:campfire|lit': 'true',
  'minecraft:soul_campfire|lit': 'true',
  ...Object.fromEntries(
    ['brown_mushroom_block', 'red_mushroom_block', 'mushroom_stem'].flatMap((b) =>
      ['north', 'east', 'south', 'west', 'up', 'down'].map((side) => [`minecraft:${b}|${side}`, 'true']),
    ),
  ),
};
