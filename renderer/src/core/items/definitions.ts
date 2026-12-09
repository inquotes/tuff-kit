/**
 * Item model definitions (`assets/<ns>/items/<id>.json`, 26.3 `ClientItem`) and their
 * evaluation for one stack in one display context, with no holder, no world and no time (a
 * Schematic is a still picture). The result is the list of leaf layers the game would draw:
 * plain models (with tints) and special models, each with the definition's composed
 * `transformation`.
 *
 * Model types: `model`, `composite`, `condition`, `select`, `range_dispatch`, `special`, `empty`,
 * `bundle/selected_item`. Properties that need what a Schematic doesn't have take the value the
 * game takes without it (no holder, no level) or the definition's fallback; `DEFAULTED_PROPERTIES`
 * lists them.
 */

import { namespaced } from '../models/ids.ts';
import type { NbtValue } from '../types.ts';
import type { Pose } from '../builtin/boxes.ts';
import { component, isCompound, type ItemStack } from './stack.ts';
import { composePose, parseTransformation } from './transform.ts';
import type { ItemDisplayContext } from './index.ts';

export type Leaf =
  | { readonly kind: 'model'; readonly model: string; readonly tints: readonly unknown[]; readonly transform: Pose | undefined }
  | {
      readonly kind: 'special';
      readonly base: string;
      readonly special: Readonly<Record<string, unknown>>;
      readonly transform: Pose | undefined;
    }
  /** The game's missing item model: a definition pointing nowhere or a select with no case and no fallback. */
  | { readonly kind: 'missing'; readonly why: string };

/** Properties evaluated from the stack and context. */
export const EVALUATED_PROPERTIES = [
  'display_context', 'block_state', 'trim_material', 'charge_type', 'has_component', 'broken', 'damaged', 'damage',
  'count', 'custom_model_data', 'component (select)', 'main_hand',
] as const;

/** Properties with no value without a holder, world or clock: what the game gives then, or the definition's fallback. */
export const DEFAULTED_PROPERTIES = [
  'using_item=false', 'fishing_rod/cast=false', 'bundle/has_selected_item=false', 'selected=false', 'carried=false',
  'extended_view=false', 'keybind_down=false', 'view_entity=false', 'component (condition)=false',
  'local_time→fallback', 'context_entity_type→fallback', 'context_dimension→fallback', 'compass=0', 'time=0',
  'cooldown=0', 'use_duration=0', 'use_cycle=0', 'crossbow/pull=0', 'bundle/fullness=0',
] as const;

type Json = Readonly<Record<string, unknown>>;

function isJson(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function strip(id: unknown): string {
  return typeof id !== 'string' ? '' : id.startsWith('minecraft:') ? id.slice(10) : id;
}


/** Default `max_damage` of the items whose 26.3 definitions test damage (`broken`): the rest have none. */
const MAX_DAMAGE: Readonly<Record<string, number>> = { 'minecraft:elytra': 432 };

function damageOf(stack: ItemStack): { damage: number; max: number } | undefined {
  const maxRaw = component(stack, 'max_damage');
  const max = typeof maxRaw === 'number' ? maxRaw : MAX_DAMAGE[stack.id];
  if (max === undefined || stack.components['!minecraft:damage'] !== undefined) return undefined;
  const damage = component(stack, 'damage');
  return { damage: typeof damage === 'number' ? damage : 0, max };
}

function hasComponent(stack: ItemStack, id: string): boolean {
  return stack.components[namespaced(id)] !== undefined;
}

function customModelData(stack: ItemStack, list: 'floats' | 'flags' | 'strings' | 'colors', index: number): NbtValue | undefined {
  const data = component(stack, 'custom_model_data');
  if (!isCompound(data)) return undefined;
  const values = data[list];
  if (Array.isArray(values)) return values[index];
  if (values instanceof Int32Array || values instanceof Int8Array) return values[index];
  return undefined;
}

function condition(json: Json, stack: ItemStack): boolean {
  switch (strip(json['property'])) {
    case 'has_component':
      return typeof json['component'] === 'string' && hasComponent(stack, json['component']);
    case 'broken': {
      const d = damageOf(stack);
      return d !== undefined && d.damage >= d.max - 1;
    }
    case 'damaged': {
      const d = damageOf(stack);
      return d !== undefined && d.damage > 0;
    }
    case 'custom_model_data': {
      const flag = customModelData(stack, 'flags', typeof json['index'] === 'number' ? json['index'] : 0);
      return typeof flag === 'number' && flag !== 0;
    }
    default:
      return false; // using_item, fishing_rod/cast, bundle/has_selected_item, selected, carried, … : no holder
  }
}

/** A select property's value, or undefined where only the fallback applies. */
function selectValue(json: Json, stack: ItemStack, context: ItemDisplayContext): string | undefined {
  switch (strip(json['property'])) {
    case 'display_context':
      return context;
    case 'main_hand':
      return 'right';
    case 'block_state': {
      const states = component(stack, 'block_state');
      const name = json['block_state_property'];
      const value = isCompound(states) && typeof name === 'string' ? states[name] : undefined;
      return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : undefined;
    }
    case 'trim_material': {
      const trim = component(stack, 'trim');
      const material = isCompound(trim) ? trim['material'] : undefined;
      return typeof material === 'string' ? namespaced(material) : undefined;
    }
    case 'charge_type': {
      const charged = component(stack, 'charged_projectiles');
      if (!Array.isArray(charged) || charged.length === 0) return 'none';
      const rocket = charged.some((p) => (isCompound(p) ? namespaced(String(p['id'] ?? '')) : String(p)) === 'minecraft:firework_rocket');
      return rocket ? 'rocket' : 'arrow';
    }
    case 'custom_model_data': {
      const value = customModelData(stack, 'strings', typeof json['index'] === 'number' ? json['index'] : 0);
      return typeof value === 'string' ? value : undefined;
    }
    case 'component': {
      const value = typeof json['component'] === 'string' ? component(stack, json['component']) : undefined;
      return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : undefined;
    }
    default:
      return undefined; // local_time, context_entity_type, context_dimension
  }
}

function matches(when: unknown, value: string, property: string): boolean {
  const list = Array.isArray(when) ? when : [when];
  return list.some((w) => {
    if (typeof w === 'string') return property === 'trim_material' ? namespaced(w) === value : w === value;
    if (typeof w === 'number' || typeof w === 'boolean') return String(w) === value;
    return false;
  });
}

function rangeValue(json: Json, stack: ItemStack): number {
  const normalize = json['normalize'] !== false;
  switch (strip(json['property'])) {
    case 'custom_model_data': {
      const v = customModelData(stack, 'floats', typeof json['index'] === 'number' ? json['index'] : 0);
      return typeof v === 'number' ? v : 0;
    }
    case 'damage': {
      const d = damageOf(stack);
      if (d === undefined) return 0;
      const damage = Math.min(Math.max(d.damage, 0), d.max);
      return normalize ? damage / d.max : damage;
    }
    case 'count': {
      const maxRaw = component(stack, 'max_stack_size');
      const max = typeof maxRaw === 'number' ? maxRaw : 64;
      return normalize ? Math.min(stack.count / max, 1) : Math.min(stack.count, max);
    }
    default:
      return 0; // compass, time, cooldown, use_duration, use_cycle, crossbow/pull, bundle/fullness
  }
}

/** Evaluates a definition's `model` for a stack: its leaf layers in drawing order. */
export function evaluateModel(model: unknown, stack: ItemStack, context: ItemDisplayContext, outer?: Pose): Leaf[] {
  const out: Leaf[] = [];
  walk(model, stack, context, outer, out, 0);
  return out;
}

function walk(node: unknown, stack: ItemStack, context: ItemDisplayContext, outer: Pose | undefined, out: Leaf[], depth: number): void {
  if (depth > 64) {
    out.push({ kind: 'missing', why: 'item model nested too deep' });
    return;
  }
  if (!isJson(node)) {
    out.push({ kind: 'missing', why: 'item model is not an object' });
    return;
  }
  const own = parseTransformation(node['transformation']);
  const transform = own === undefined ? outer : outer === undefined ? own : composePose(outer, own);
  const type = strip(node['type']);
  const next = (child: unknown) => walk(child, stack, context, transform, out, depth + 1);
  switch (type) {
    case 'model':
      if (typeof node['model'] !== 'string') out.push({ kind: 'missing', why: 'model without "model"' });
      else out.push({ kind: 'model', model: namespaced(node['model']), tints: Array.isArray(node['tints']) ? node['tints'] : [], transform });
      return;
    case 'special':
      if (typeof node['base'] !== 'string' || !isJson(node['model'])) out.push({ kind: 'missing', why: 'special without "base" or "model"' });
      else out.push({ kind: 'special', base: namespaced(node['base']), special: node['model'], transform });
      return;
    case 'composite':
      if (Array.isArray(node['models'])) for (const child of node['models']) next(child);
      return;
    case 'condition':
      next(condition(node, stack) ? node['on_true'] : node['on_false']);
      return;
    case 'select': {
      const value = selectValue(node, stack, context);
      const property = strip(node['property']);
      const cases = Array.isArray(node['cases']) ? node['cases'] : [];
      const hit = value === undefined ? undefined : cases.find((c) => isJson(c) && matches(c['when'], value, property));
      if (isJson(hit)) next(hit['model']);
      else if (node['fallback'] !== undefined) next(node['fallback']);
      else out.push({ kind: 'missing', why: `select on ${property} has no case for ${value ?? 'no value'} and no fallback` });
      return;
    }
    case 'range_dispatch': {
      const scale = typeof node['scale'] === 'number' ? node['scale'] : 1;
      const value = rangeValue(node, stack) * scale;
      const entries = (Array.isArray(node['entries']) ? node['entries'] : [])
        .filter(isJson)
        .filter((e) => typeof e['threshold'] === 'number')
        .sort((a, b) => (a['threshold'] as number) - (b['threshold'] as number));
      let pick: Json | undefined;
      for (const entry of entries) if ((entry['threshold'] as number) <= value) pick = entry;
      if (pick !== undefined) next(pick['model']);
      else if (node['fallback'] !== undefined) next(node['fallback']);
      else out.push({ kind: 'missing', why: `range_dispatch on ${strip(node['property'])} has no entry for ${value}` });
      return;
    }
    case 'empty':
    case 'bundle/selected_item': // no selected item without a holder
      return;
    default:
      out.push({ kind: 'missing', why: `unknown item model type ${String(node['type'])}` });
  }
}
