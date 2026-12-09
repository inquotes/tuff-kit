/**
 * Item tint sources (`ItemTintSources`, 26.3): what tint index i of an item model's quads is
 * multiplied by. Every source 26.3 registers: `constant`, `dye`, `grass`, `firework`, `potion`,
 * `team`, `custom_model_data` (and `map_color`, which 26.3 no longer has, for older resource
 * packs). Evaluated against the stack alone (no holder, so `team` gives its default). Colours
 * are returned as 0xRRGGBB (the game's are ARGB, made opaque).
 */

import type { NbtCompound, NbtValue } from '../types.ts';
import { colorMapLookup } from '../tint/colormap.ts';
import type { RgbaImage } from '../atlas/png.ts';
import { component, isCompound, type ItemStack } from './stack.ts';

export interface TintContext {
  /** `colormap/grass`, when readable. */
  readonly grassColorMap: RgbaImage | undefined;
}

/** MobEffect colours (26.3 `MobEffects`), by effect path. */
export const EFFECT_COLORS: Readonly<Record<string, number>> = {
  speed: 0x33ebff, slowness: 0x8bafe0, haste: 0xd9c043, mining_fatigue: 0x4a4217, strength: 0xffc700,
  instant_health: 0xf82423, instant_damage: 0xa9656a, jump_boost: 0xfdff84, nausea: 0x551d4a,
  regeneration: 0xcd5cab, resistance: 0x9146f0, fire_resistance: 0xff9900, water_breathing: 0x98dac0,
  invisibility: 0xf6f6f6, blindness: 0x1f1f23, night_vision: 0xc2ff66, hunger: 0x587653, weakness: 0x484d48,
  poison: 0x87a363, wither: 0x736156, health_boost: 0xf87d23, absorption: 0x2552a5, saturation: 0xf82423,
  glowing: 0x94a061, levitation: 0xceffff, luck: 0x59c106, unluck: 0xc0a44d, slow_falling: 0xf3cfb9,
  conduit_power: 0x1dc2d1, dolphins_grace: 0x88a3be, bad_omen: 0x0b6138, hero_of_the_village: 0x44ff44,
  darkness: 0x292721, trial_omen: 0x16a6a6, raid_omen: 0xde4058, wind_charged: 0xbdc9ff, weaving: 0x78695a,
  oozing: 0x99ffa3, infested: 0x8c9b8c, breath_of_the_nautilus: 0x00ffee,
};

type Effect = readonly [effect: string, amplifier: number];

/** The effects of each potion (26.3 `Potions`), by potion path. */
const POTIONS: Readonly<Record<string, readonly Effect[]>> = (() => {
  const out: Record<string, readonly Effect[]> = { water: [], mundane: [], thick: [], awkward: [] };
  const plain = (name: string, effect: string, long = true, strong = false) => {
    out[name] = [[effect, 0]];
    if (long) out[`long_${name}`] = [[effect, 0]];
    if (strong) out[`strong_${name}`] = [[effect, 1]];
  };
  plain('night_vision', 'night_vision');
  plain('invisibility', 'invisibility');
  plain('leaping', 'jump_boost', true, true);
  plain('fire_resistance', 'fire_resistance');
  plain('swiftness', 'speed', true, true);
  plain('slowness', 'slowness', true, false);
  out['strong_slowness'] = [['slowness', 3]];
  out['turtle_master'] = [['slowness', 3], ['resistance', 2]];
  out['long_turtle_master'] = [['slowness', 3], ['resistance', 2]];
  out['strong_turtle_master'] = [['slowness', 5], ['resistance', 3]];
  plain('water_breathing', 'water_breathing');
  plain('healing', 'instant_health', false, true);
  plain('harming', 'instant_damage', false, true);
  plain('poison', 'poison', true, true);
  plain('regeneration', 'regeneration', true, true);
  plain('strength', 'strength', true, true);
  plain('weakness', 'weakness');
  plain('luck', 'luck', false);
  plain('slow_falling', 'slow_falling');
  plain('wind_charged', 'wind_charged', false);
  plain('weaving', 'weaving', false);
  plain('oozing', 'oozing', false);
  plain('infested', 'infested', false);
  return out;
})();

function path(id: string): string {
  return id.startsWith('minecraft:') ? id.slice(10) : id;
}

const rgb = (argb: number) => argb & 0xffffff;

function numberOf(value: NbtValue | undefined): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

/** `PotionContents.getColorOr`: custom colour, else the mix of its visible effects, else `fallback`. */
export function potionColor(contents: NbtValue | undefined, fallback: number): number {
  if (contents === undefined) return rgb(fallback);
  const compound: NbtCompound = typeof contents === 'string' ? { potion: contents } : isCompound(contents) ? contents : {};
  const custom = numberOf(compound['custom_color']);
  if (custom !== undefined) return rgb(custom);
  const effects: Effect[] = [];
  const potion = compound['potion'];
  if (typeof potion === 'string') effects.push(...(POTIONS[path(potion)] ?? []));
  const customEffects = compound['custom_effects'];
  if (Array.isArray(customEffects)) {
    for (const entry of customEffects) {
      if (!isCompound(entry) || typeof entry['id'] !== 'string') continue;
      if (entry['show_particles'] === 0) continue; // `isVisible`
      effects.push([path(entry['id']), numberOf(entry['amplifier']) ?? 0]);
    }
  }
  let r = 0;
  let g = 0;
  let b = 0;
  let total = 0;
  for (const [effect, amplifier] of effects) {
    const color = EFFECT_COLORS[effect];
    if (color === undefined) continue;
    const weight = amplifier + 1;
    r += weight * ((color >> 16) & 255);
    g += weight * ((color >> 8) & 255);
    b += weight * (color & 255);
    total += weight;
  }
  if (total === 0) return rgb(fallback);
  return (Math.trunc(r / total) << 16) | (Math.trunc(g / total) << 8) | Math.trunc(b / total);
}

/** `dyed_color`: an int (26.x) or `{rgb}` (1.20.5–1.21.4). */
export function dyedColor(value: NbtValue | undefined): number | undefined {
  if (typeof value === 'number') return rgb(value);
  if (isCompound(value)) return numberOf(value['rgb']) === undefined ? undefined : rgb(value['rgb'] as number);
  return undefined;
}

/** `Firework`: one colour as it is, several averaged, none the default. */
export function fireworkColor(explosion: NbtValue | undefined, fallback: number): number {
  const raw = isCompound(explosion) ? explosion['colors'] : undefined;
  const colors: number[] = raw instanceof Int32Array ? [...raw] : Array.isArray(raw) ? raw.filter((c): c is number => typeof c === 'number') : [];
  if (colors.length === 0) return rgb(fallback);
  if (colors.length === 1) return rgb(colors[0]!);
  let r = 0;
  let g = 0;
  let b = 0;
  for (const c of colors) {
    r += (c >> 16) & 255;
    g += (c >> 8) & 255;
    b += c & 255;
  }
  const n = colors.length;
  return (Math.trunc(r / n) << 16) | (Math.trunc(g / n) << 8) | Math.trunc(b / n);
}

/** `GrassColor.get(temperature, downfall)` on the grass colour map. */
export function grassColor(context: TintContext, temperature: number, downfall: number): number {
  const fallback = 0xff00ff;
  if (context.grassColorMap === undefined) return 0x91bd59; // plains, should the map be missing
  return colorMapLookup(context.grassColorMap, temperature, downfall, fallback) & 0xffffff;
}

/** One tint source's colour for a stack, 0xRRGGBB. */
export function evaluateTint(source: unknown, stack: ItemStack, context: TintContext): number {
  if (typeof source !== 'object' || source === null) return 0xffffff;
  const json = source as Record<string, unknown>;
  const type = typeof json['type'] === 'string' ? path(json['type']) : '';
  const def = typeof json['default'] === 'number' ? json['default'] : -1;
  switch (type) {
    case 'constant':
      return rgb(typeof json['value'] === 'number' ? json['value'] : -1);
    case 'dye':
      return dyedColor(component(stack, 'dyed_color')) ?? rgb(def);
    case 'grass':
      return grassColor(
        context,
        typeof json['temperature'] === 'number' ? json['temperature'] : 0.5,
        typeof json['downfall'] === 'number' ? json['downfall'] : 1,
      );
    case 'firework':
      return fireworkColor(component(stack, 'firework_explosion'), def);
    case 'potion':
      return potionColor(component(stack, 'potion_contents'), def);
    case 'map_color': {
      const color = numberOf(component(stack, 'map_color'));
      return rgb(color ?? (typeof json['default'] === 'number' ? json['default'] : 0x46402e));
    }
    case 'team':
      return rgb(def); // no holder, so no team
    case 'custom_model_data': {
      const data = component(stack, 'custom_model_data');
      const index = typeof json['index'] === 'number' ? json['index'] : 0;
      const colors = isCompound(data) ? data['colors'] : undefined;
      const list = colors instanceof Int32Array ? [...colors] : Array.isArray(colors) ? colors : [];
      const color = list[index];
      return typeof color === 'number' ? rgb(color) : rgb(def);
    }
    default:
      return 0xffffff;
  }
}
