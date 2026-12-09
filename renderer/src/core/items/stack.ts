/**
 * Item stacks as saved in block entities and entities: 26.3's `{id, count, components}` and the
 * pre-1.20.5 `{id, Count, tag}`, whose `tag` is translated here into the components the item
 * renderer reads (so everything downstream sees one layout).
 */

import { isCompound } from '../nbt/index.ts';
import { namespaced } from '../models/ids.ts';
import type { NbtCompound, NbtValue } from '../types.ts';

export interface ItemStack {
  readonly id: string;
  readonly count: number;
  readonly components: NbtCompound;
}

export { isCompound };


/** Reads an item as saved by 26.3 ({id, count, components}) or by older versions ({id, Count, tag}). */
export function parseItemStack(nbt: NbtValue | undefined): ItemStack | undefined {
  if (!isCompound(nbt)) return undefined;
  const rawId = nbt['id'];
  if (typeof rawId !== 'string' || rawId === '') return undefined;
  const id = namespaced(rawId);
  if (id === 'minecraft:air') return undefined;
  const rawCount = nbt['count'] ?? nbt['Count'];
  const count = typeof rawCount === 'number' ? rawCount : 1;
  if (count <= 0) return undefined;
  const components = nbt['components'];
  if (isCompound(components)) return { id, count, components: prefixed(components) };
  const tag = nbt['tag'];
  return { id, count, components: isCompound(tag) ? legacyComponents(tag) : {} };
}

/** Component keys always with their namespace. */
function prefixed(components: NbtCompound): NbtCompound {
  let plain = false;
  for (const key in components) if (!key.includes(':') && !key.startsWith('!')) plain = true;
  if (!plain) return components;
  const out: NbtCompound = {};
  for (const [key, value] of Object.entries(components)) out[key.startsWith('!') || key.includes(':') ? key : `minecraft:${key}`] = value;
  return out;
}

const LEGACY_DYES = [
  'white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray',
  'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black',
];

/**
 * The components a pre-1.20.5 `tag` stands for, as far as rendering goes: dye colour, potion,
 * banner/shield patterns, base colour, skull owner, firework star colours, custom model data,
 * damage, block state, armour trim, charged projectiles, pot sherds, map colour.
 */
export function legacyComponents(tag: NbtCompound): NbtCompound {
  const out: NbtCompound = {};
  const display = tag['display'];
  if (isCompound(display) && typeof display['color'] === 'number') out['minecraft:dyed_color'] = display['color'];
  if (isCompound(display) && typeof display['MapColor'] === 'number') out['minecraft:map_color'] = display['MapColor'];
  const potion = tag['Potion'];
  const customColor = tag['CustomPotionColor'];
  if (typeof potion === 'string' || typeof customColor === 'number') {
    const contents: NbtCompound = {};
    if (typeof potion === 'string') contents['potion'] = namespaced(potion);
    if (typeof customColor === 'number') contents['custom_color'] = customColor;
    out['minecraft:potion_contents'] = contents;
  }
  const blockEntity = tag['BlockEntityTag'];
  if (isCompound(blockEntity)) {
    const patterns = blockEntity['Patterns'];
    if (Array.isArray(patterns)) out['minecraft:banner_patterns'] = { legacy: patterns } as NbtCompound;
    const base = blockEntity['Base'];
    if (typeof base === 'number' && LEGACY_DYES[base] !== undefined) out['minecraft:base_color'] = LEGACY_DYES[base]!;
    const sherds = blockEntity['sherds'];
    if (Array.isArray(sherds)) out['minecraft:pot_decorations'] = sherds;
  }
  const owner = tag['SkullOwner'];
  if (typeof owner === 'string') out['minecraft:profile'] = owner;
  else if (isCompound(owner)) {
    const profile: NbtCompound = {};
    if (typeof owner['Name'] === 'string') profile['name'] = owner['Name'];
    if (owner['Id'] !== undefined) profile['id'] = owner['Id'];
    const textures = isCompound(owner['Properties']) ? owner['Properties']['textures'] : undefined;
    if (Array.isArray(textures)) {
      profile['properties'] = textures
        .filter(isCompound)
        .map((t) => ({ name: 'textures', value: typeof t['Value'] === 'string' ? t['Value'] : '' }));
    }
    out['minecraft:profile'] = profile;
  }
  const explosion = tag['Explosion'];
  if (isCompound(explosion) && explosion['Colors'] instanceof Int32Array) out['minecraft:firework_explosion'] = { colors: explosion['Colors'] };
  const cmd = tag['CustomModelData'];
  if (typeof cmd === 'number') out['minecraft:custom_model_data'] = { floats: [cmd] };
  if (typeof tag['Damage'] === 'number') out['minecraft:damage'] = tag['Damage'];
  const blockState = tag['BlockStateTag'];
  if (isCompound(blockState)) out['minecraft:block_state'] = blockState;
  const trim = tag['Trim'];
  if (isCompound(trim)) out['minecraft:trim'] = trim;
  const charged = tag['ChargedProjectiles'];
  if (Array.isArray(charged)) out['minecraft:charged_projectiles'] = charged;
  return out;
}

/** A component's value, by ID with or without namespace; undefined when absent or removed. */
export function component(stack: ItemStack, id: string): NbtValue | undefined {
  return stack.components[namespaced(id)];
}

/** A stable text key for a component value (for caches and comparisons). */
export function nbtKey(value: NbtValue | undefined): string {
  if (value === undefined) return '';
  if (typeof value === 'bigint') return `${value}L`;
  if (typeof value !== 'object') return JSON.stringify(value);
  if (ArrayBuffer.isView(value)) return `[${Array.from(value as ArrayLike<number | bigint>, String).join(',')}]`;
  if (Array.isArray(value)) return `[${value.map(nbtKey).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .map((k) => `${k}:${nbtKey(value[k])}`)
    .join(',')}}`;
}
