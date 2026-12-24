import assert from 'node:assert/strict';
import { isCompound } from '../../renderer/src/core/nbt/values.ts';
import { parseLitematic } from '../../renderer/src/core/schematic/litematic.ts';
import { TARGET_VERSION } from '../../renderer/src/core/targetVersion.ts';
import type { NbtCompound, Vec3 } from '../../renderer/src/core/types.ts';

export const HOUR = 72_000;
export const SERVER_SHA256 = 'd052f14d7a173734fba553711e5b570162e2f2a313267ee31a21b975a679be64';

export interface Profile {
  anchor: Vec3;
  containers: Vec3[];
  items: string[];
  minimumPerHour?: Record<string, number>;
  watch?: string;
  min?: Vec3;
  max?: Vec3;
  maxOutside?: number;
  target?: string;
  conditions?: string;
  warmupTicks: number;
  measureTicks: number;
}

function point(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isSafeInteger);
}

function id(value: unknown): value is string {
  return typeof value === 'string' && /^minecraft:[a-z0-9_]+$/.test(value);
}

export function readProfile(input: unknown): Profile {
  assert(input && typeof input === 'object' && !Array.isArray(input), 'Expected a JSON object');
  const profile: Profile = {
    anchor: [0, 0, 0], warmupTicks: 24_000, measureTicks: HOUR, containers: [], items: [], ...input,
  };
  for (const key of Object.keys(profile)) {
    assert(['anchor', 'containers', 'items', 'watch', 'min', 'max', 'warmupTicks', 'measureTicks',
      'minimumPerHour', 'maxOutside', 'target', 'conditions'].includes(key),
      `Unknown simulation field ${key}`);
  }
  const { anchor, containers, items, watch, min, max, warmupTicks, measureTicks } = profile;
  const { minimumPerHour, maxOutside, target, conditions } = profile;
  assert(target === undefined || typeof target === 'string', 'target must be text');
  assert(conditions === undefined || typeof conditions === 'string', 'conditions must be text');
  assert(point(anchor) && anchor[1] === 0, 'anchor must be [x, 0, z]');
  assert(Array.isArray(containers) && containers.every(point), 'List container coordinates in containers');
  assert(new Set(containers.map(String)).size === containers.length, 'Duplicate container');
  assert(Array.isArray(items) && items.every(id) && new Set(items).size === items.length,
    'List distinct minecraft: item IDs in items');
  assert(Boolean(items.length) === Boolean(containers.length), 'Production needs both containers and items');
  if (minimumPerHour !== undefined) {
    assert(minimumPerHour && typeof minimumPerHour === 'object' && !Array.isArray(minimumPerHour)
      && Object.keys(minimumPerHour).length > 0
      && Object.entries(minimumPerHour).every(([item, rate]) => items.includes(item) && Number.isFinite(rate) && rate >= 0),
      'minimumPerHour must map measured item IDs to nonnegative rates');
  }
  if (watch !== undefined || min !== undefined || max !== undefined || maxOutside !== undefined) {
    assert(id(watch), 'watch must be a minecraft: entity ID');
    assert(point(min) && point(max) && min.every((n, i) => n <= max[i]!), 'Expected inclusive min and max coordinates');
    assert(maxOutside === undefined || (Number.isSafeInteger(maxOutside) && maxOutside >= 0),
      'maxOutside must be a nonnegative integer');
  }
  assert(items.length || watch, 'Select production or containment measurements');
  assert(Number.isInteger(warmupTicks) && warmupTicks >= 0 && Number.isInteger(measureTicks) && measureTicks > 0
    && warmupTicks + measureTicks < 2 ** 31 - 2000, 'Invalid warmupTicks or measureTicks');
  return profile;
}

export function sampleTicks({ warmupTicks, measureTicks }: Profile): number[] {
  const end = warmupTicks + measureTicks;
  const ticks = new Set([0, warmupTicks, end, Math.min(100, end)]);
  for (let t = 1000; t < end; t += 1000) ticks.add(t);
  return [...ticks].sort((a, b) => a - b);
}

export function prepareSimulation(bytes: Uint8Array, profile: Profile) {
  const schematic = parseLitematic(bytes);
  assert(TARGET_VERSION === '26.3' && schematic.dataVersion === 5023, 'Simulation requires a 26.3 Schematic (data version 5023)');
  assert(!schematic.warnings.length, schematic.warnings.join('\n'));
  assert(schematic.regions.length === 1, 'Simulation requires exactly one Region');
  const region = schematic.regions[0]!;
  assert(!region.blockEntities.length, 'Saved block entity data is unsupported');
  const { size, cells, entities } = region;
  const { anchor, containers, items, watch } = profile;
  const origin = [-anchor[0], 100, -anchor[2]];
  for (const axis of [0, 2]) {
    assert(origin[axis]! >= -16 && origin[axis]! + size[axis]! <= 32, 'Region extends beyond the stone pad');
  }
  assert(size[1] <= 220, 'Region exceeds world height');
  for (const p of containers) {
    assert(p.every((n, i) => n >= 0 && n < size[i]!), `Container outside Region at ${p}`);
  }
  // Match the depth-first order of the server's age samples, including nested passengers.
  const occupants: { id: string; pos?: Vec3; riding?: number }[] = [];
  function register(tag: NbtCompound, pos?: Vec3, riding?: number) {
    assert(id(tag.id), 'Invalid entity ID');
    const index = occupants.push({ id: tag.id, pos, riding }) - 1;
    const passengers = tag.Passengers ?? [];
    assert(Array.isArray(passengers) && passengers.every(isCompound), 'Malformed Passengers');
    for (const passenger of passengers) register(passenger, undefined, index);
  }
  const positions = entities.map(({ nbt, pos }) => {
    assert(pos.every((n, i) => n >= 0 && n < size[i]!), `Entity outside Region at ${pos}`);
    register(nbt, pos);
    return pos;
  });
  const states = region.states.map(({ name, properties }) =>
    name + '[' + Object.entries(properties).map(([k, v]) => k + '=' + v).join(',') + ']');
  const plan = { origin, size, states, cells: Array.from(cells), positions, containers, items, watch, sampleTicks: sampleTicks(profile) };
  const placement = {
    region: region.name, size, origin, blocks: cells.reduce((n, i) => n + Number(region.states[i]!.name !== 'minecraft:air'), 0),
    occupants,
  };
  return { plan, placement };
}

interface Sample {
  tick: number;
  clock: number;
  counts: number[];
  seen: number;
  ages: number[];
}

interface Spawn {
  tick: number;
  uuid: string;
  pos: Vec3;
}

/** Check the entire observation stream before reporting any rates. Intervals are (start, end]. */
export function summarize(raw: string, profile: Profile, occupantCount: number) {
  const ticks = sampleTicks(profile);
  const samples = new Map<number, Sample>();
  const seen = new Set<string>();
  const spawns: (Spawn & { inside: boolean; phase: string })[] = [];
  let previous = 0;
  for (const line of raw.trim().split('\n')) {
    const row: Sample | Spawn = JSON.parse(line);
    const { tick } = row;
    assert(Number.isInteger(tick) && tick >= previous && tick <= ticks[samples.size]!, 'Out-of-order observation');
    previous = tick;
    if ('uuid' in row) {
      assert(tick > 0 && tick > ticks[samples.size - 1]! && row.uuid && !seen.has(row.uuid) && point(row.pos),
        'Invalid or repeated first sighting');
      seen.add(row.uuid);
      const { watch, min, max } = profile;
      assert(watch && min && max, 'Unexpected sighting without a watched entity');
      const inside = row.pos.every((n, i) => n >= min[i]! && n <= max[i]!);
      spawns.push({ ...row, inside, phase: tick <= profile.warmupTicks ? 'warmup' : 'measurement' });
    } else {
      assert.equal(tick, ticks[samples.size], 'Missing sample');
      if (tick === 0) assert(Number.isInteger(row.clock) && row.clock >= 100 && row.clock <= 2000, 'Invalid setup clock');
      else assert.equal(row.clock, samples.get(0)!.clock + tick, 'World clock did not advance as expected');
      assert.equal(row.seen, seen.size, 'Missing spawn evidence');
      assert(row.ages.length === occupantCount && row.ages.every(age => age === tick),
        'Occupants stopped ticking');
      assert(row.counts.length === profile.items.length && row.counts.every(n => Number.isSafeInteger(n) && n >= 0),
        'Invalid container counts');
      samples.set(tick, row);
    }
  }
  assert.equal(samples.size, ticks.length, 'Incomplete simulation');
  function interval(start: number, end: number) {
    const from = samples.get(start)!, to = samples.get(end)!;
    const items = Object.fromEntries(profile.items.map((id, i) => {
      const initial = from.counts[i]!, final = to.counts[i]!, delta = final - initial;
      return [id, { initial, final, delta, perHour: delta * HOUR / (end - start) }];
    }));
    const outside = spawns.filter(s => s.tick > start && s.tick <= end && !s.inside).length;
    return { start, end, items, inside: to.seen - from.seen - outside, outside };
  }
  const { warmupTicks, measureTicks } = profile;
  const warmup = warmupTicks ? interval(0, warmupTicks) : undefined;
  const measurement = interval(warmupTicks, warmupTicks + measureTicks);
  const outside = spawns.filter(s => !s.inside).length;
  return { spawns, summary: { setupTicks: samples.get(0)!.clock, warmup, measurement, allSpawns: { total: seen.size, outside } } };
}
