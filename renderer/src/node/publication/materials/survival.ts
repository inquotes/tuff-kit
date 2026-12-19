import { parseItemStack } from '../../../core/items/stack.ts';
import type { BlockState, BlockVolume } from '../../../core/types.ts';

export type Counts = Record<string, number>;
export interface SurvivalOptions {
  placements?: Record<string, { items: Counts; reason: string }>;
  setup?: { id: string; kind: 'add' | 'correct'; quantity: number; reason: string }[];
}

export function itemId(id: string): boolean {
  return typeof id === 'string' && /^[a-z][a-z0-9_]*$/.test(id) && !Object.hasOwn(Object.prototype, id);
}

function add(counts: Counts, id: string, amount: number) {
  counts[id] = (counts[id] ?? 0) + amount;
}

function placement({ name, properties: p }: BlockState): Counts | undefined {
  if (!name.startsWith('minecraft:')) return;
  const id = name.slice(10);
  if (['piston_head', 'water', 'bubble_column', 'fire', 'soul_fire'].includes(id)) return {};
  if (id.endsWith('_bed')) {
    if (p.part === 'head') return {};
    if (p.part !== 'foot') return;
  }
  if (id.endsWith('_door') || p.half === 'upper' || p.half === 'lower') {
    if (p.half === 'upper') return {};
    if (p.half !== 'lower') return;
  }
  if (id.endsWith('_slab')) {
    if (!['bottom', 'top', 'double'].includes(p.type ?? '')) return;
    return { [id]: p.type === 'double' ? 2 : 1 };
  }
  if (['lava', 'moving_piston', 'spawner', 'bedrock', 'barrier', 'structure_void', 'light', 'farmland', 'dirt_path'].includes(id)) return;
  if (id.startsWith('potted_')) return { flower_pot: 1, [id.slice(7)]: 1 };
  if (id.endsWith('_candle_cake') || id === 'candle_cake') return { cake: 1, [id.slice(0,-5)]: 1 };
  for (const key of ['candles', 'layers', 'eggs', 'pickles', 'flower_amount', 'segment_amount']) {
    if (p[key] !== undefined) {
      const n = Number(p[key]);
      return Number.isSafeInteger(n) && n > 0 && n <= (key === 'layers' ? 8 : 4) ? { [id]: n } : undefined;
    }
  }
  if (id === 'redstone_wire') return { redstone: 1 };
  if (id === 'wall_torch') return { torch: 1 };
  if (id === 'kelp_plant') return { kelp: 1 };
  if (id === 'tripwire') return { string: 1 };
  const item = id.replace(/_wall_(torch|banner|head|skull|sign|hanging_sign)$/, '_$1');
  return { [item]: 1 };
}

export function survival(volume: BlockVolume, known: (item: string) => boolean, options: SurvivalOptions = {}) {
  const counts = new Uint32Array(volume.states.length);
  for (const index of volume.cells) counts[index]!++;
  const quantities: Counts = Object.create(null);
  const errors: string[] = [];
  let occupied = 0, waterlogged = 0, water = 0;
  const states = [];
  for (let i = 1; i < counts.length; i++) {
    const count = counts[i]!;
    if (!count) continue;
    const state = volume.states[i]!;
    occupied += count;
    if (state.properties.waterlogged === 'true') waterlogged += count;
    if (state.name === 'minecraft:water' || state.name === 'minecraft:bubble_column') water += count;
    const key = [state.name, ...Object.keys(state.properties).sort().map(k => k + '=' + state.properties[k])].join(';');
    const decision = options.placements?.[key];
    const cost = decision ? decision.items : placement(state);
    states.push({ key, count, cost, decision });
    if (!cost || (decision && !decision.reason?.trim()) || !Object.entries(cost).every(([id, n]) =>
      itemId(id) && known(id) && Number.isSafeInteger(n) && n > 0)) {
      errors.push('Review unsupported placement in placements: ' + key + ' (' + count + ' cells)');
      continue;
    }
    for (const [item, n] of Object.entries(cost)) quantities[item] = (quantities[item] ?? 0) + count * n;
  }
  const supplies: Counts = {}, detected: Counts = {}, entities: Counts = {};
  let dropped = 0;
  for (const { nbt } of [...volume.blockEntities.values(), ...volume.entities]) {
    const contents = nbt.Items ?? nbt.items;
    if (Array.isArray(contents)) for (const entry of contents) {
      const stack = parseItemStack(entry);
      if (stack) add(supplies, stack.id.replace(/^minecraft:/, ''), stack.count);
    }
  }
  for (const { id } of volume.entities) {
    const type = id.replace(/^minecraft:/, '');
    if (type === 'item') dropped++;
    else if (/^(?:hopper_|chest_|furnace_|tnt_)?minecart$/.test(type)) {
      add(detected, type, 1);
      add(quantities, type, 1);
    } else add(entities, type, 1);
  }
  const edited = new Set<string>();
  for (const { id, kind, quantity, reason } of options.setup ?? []) {
    if (edited.has(id)) errors.push(id + ': duplicate setup decision');
    else if (!itemId(id) || !known(id) || !reason?.trim() || !Number.isSafeInteger(quantity) ||
      quantity < 0 || (kind !== 'correct' && (kind !== 'add' || quantity === 0))) errors.push(id + ': invalid setup decision');
    else if (kind === 'add' && quantities[id]) errors.push(id + ': already counted, use correct with the final total');
    else if (quantity === 0) delete quantities[id];
    else quantities[id] = quantity;
    edited.add(id);
  }
  const warnings = [];
  if (water || waterlogged) warnings.push('Plan renewable water and reusable buckets. Check waterlogged cells after placing.');
  if (Object.keys(detected).length) warnings.push('A paste with entities may already place the listed minecarts. Check rails and setup.');
  if (Object.keys(supplies).length || dropped) warnings.push('Inventory contents and loose items excluded. Confirm starting supplies.');
  if (Object.keys(entities).length) warnings.push('Review other entities and explain player-supplied mobs or add setup items.');
  return { occupied, waterlogged, water, quantities, states, supplies, detected, entities, dropped, errors, warnings };
}
