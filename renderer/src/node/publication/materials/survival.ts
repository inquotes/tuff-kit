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
  // Lighting the frame creates the portal interior. Its obsidian is counted separately.
  if (['piston_head', 'water', 'bubble_column', 'fire', 'soul_fire', 'nether_portal'].includes(id)) return {};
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
  if (['lava', 'moving_piston', 'spawner', 'bedrock', 'barrier', 'structure_void', 'light'].includes(id)) return;
  if (id === 'farmland' || id === 'dirt_path') return { dirt:1 };
  if (id === 'wheat') return { wheat_seeds:1 };
  if (id === 'beetroots') return { beetroot_seeds:1 };
  if (id === 'carrots') return { carrot:1 };
  if (id === 'potatoes') return { potato:1 };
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

/** Overlap can erase one half of a placement. Check neighbors in the merged volume. */
function hasMate(volume: BlockVolume, index: number, state: BlockState) {
  const {name, properties:p} = state;
  const [width,height,depth] = volume.size;
  const x = index % width, y = Math.floor(index / (width*depth)), z = Math.floor(index / width) % depth;
  function adjacent(dx: number, dy: number, dz: number) {
    if (x+dx < 0 || x+dx >= width || y+dy < 0 || y+dy >= height || z+dz < 0 || z+dz >= depth) return;
    return volume.states[volume.cells[index + dx + width*(dz+depth*dy)]!];
  }
  if (p.half === 'upper' || p.half === 'lower') {
    const upper = p.half === 'upper';
    const other = adjacent(0,upper ? -1 : 1,0);
    return other?.name === name && other.properties.half === (upper ? 'lower' : 'upper');
  }
  const bed = name.endsWith('_bed');
  if (!bed && name !== 'minecraft:piston_head') return true;
  const direction = bed && p.part === 'foot' ? 1 : -1;
  const facing = p.facing;
  const other = adjacent(
    direction * (Number(facing === 'east') - Number(facing === 'west')),
    direction * (Number(facing === 'up') - Number(facing === 'down')),
    direction * (Number(facing === 'south') - Number(facing === 'north')),
  );
  if (!other || other.properties.facing !== facing) return false;
  if (bed) return other.name === name && other.properties.part === (p.part === 'head' ? 'foot' : 'head');
  return other.name === (p.type === 'sticky' ? 'minecraft:sticky_piston' : 'minecraft:piston');
}

export function survival(volume: BlockVolume, known: (item: string) => boolean, options: SurvivalOptions = {}) {
  const counts = new Uint32Array(volume.states.length);
  const unmatched = new Set<number>();
  volume.cells.forEach((state, index) => {
    counts[state]!++;
    if (state && !hasMate(volume,index,volume.states[state]!)) unmatched.add(state);
  });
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
    const cost = decision ? decision.items : unmatched.has(i) ? undefined : placement(state);
    states.push({ key, count, cost, decision });
    if (!cost || (decision && !decision.reason?.trim()) || !Object.entries(cost).every(([id, n]) =>
      itemId(id) && known(id) && Number.isSafeInteger(n) && n > 0)) {
      errors.push('Review unsupported placement in placements: ' + key + ' (' + count + ' cells)');
      continue;
    }
    for (const [item, n] of Object.entries(cost)) quantities[item] = (quantities[item] ?? 0) + count * n;
  }
  const {supplies,detected,entities,dropped}=inventoryCounts(volume);
  for (const [id,count] of Object.entries(detected)) add(quantities,id,count);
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

export function inventoryCounts(volume:BlockVolume) {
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
    } else add(entities, type, 1);
  }
  return {supplies,detected,entities,dropped};
}
