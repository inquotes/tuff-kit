import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { nbt, TAG_COMPOUND } from '../../renderer/src/core/nbt/index.ts';
import { writeLitematic } from '../../renderer/src/core/schematic/write.ts';
import { main } from './cli.ts';
import { defaultServerJar } from './commands/simulate.ts';
import { testBuild } from './testing.ts';
import { prepareSimulation, readProfile, sampleTicks, summarize } from './simulation.ts';

const profile = readProfile({
  containers: [[0, 0, 0]], items: ['minecraft:egg'], watch: 'minecraft:chicken',
  min: [1, 0, 0], max: [2, 1, 2], warmupTicks: 120, measureTicks: 180,
});
const region = {
  name: 'pond', size: [4, 2, 3] as const, states: [{ name: 'air' }, { name: 'chest' }],
  cells: [1, ...Array(23).fill(0)],
  entities: [{
    id: 'minecraft:oak_boat', pos: [2.5, 0, 1.5] as const,
    nbt: nbt.compound({ Passengers: nbt.list(TAG_COMPOUND, [nbt.compound({ id: nbt.string('minecraft:chicken') })]) }),
  }],
};
const input = { name: 'pond', dataVersion: 5023, regions: [region] };
const bytes = writeLitematic(input);
const production = { containers: profile.containers, items: profile.items, minimumPerHour: { 'minecraft:egg': 1.5 } };
const containment = { watch: profile.watch, min: profile.min, max: profile.max, maxOutside: 0 };

describe('simulation setup', () => {
  it('preserves typed starting occupants and nested passengers in script coordinates', () => {
    const b = testBuild();
    b.fill([-2, -3, -4], [1, -3, -2], 'cobblestone');
    b.setBlock([-2, -2, -4], 'cobblestone');
    b.addEntity([0.5, -2, -2.5], 'oak_boat', region.entities[0]!.nbt);
    const { plan, placement } = prepareSimulation(writeLitematic(b.schematic().input), profile);
    expect(plan.positions).toEqual([[2.5, 1, 1.5]]);
    expect(placement.occupants[1]).toEqual({ id: 'minecraft:chicken', riding: 0 });
    expect(() => b.addEntity([NaN, 0, 0], 'chicken')).toThrow(/finite/);
    b.addEntity([2, -2, -3], 'chicken');
    expect(() => b.schematic()).toThrow(/outside the Region/);
  });

  it('uses the local cache when there is no explicit server environment setting', () => {
    try {
      vi.stubEnv('TUFF_KIT_SERVER_JAR', undefined);
      vi.stubEnv('LOCALAPPDATA', tmpdir());
      expect(defaultServerJar()).toBe(join(tmpdir(), 'tuff-kit', 'gametest', '26.3', 'server.jar'));
      vi.stubEnv('TUFF_KIT_SERVER_JAR', 'local.jar');
      expect(defaultServerJar()).toBe('local.jar');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('allows either measurement alone and keeps preferences verbatim', () => {
    const prefs = { target: 'At least 1.5 eggs/h', conditions: 'Flat, Normal' };
    expect(readProfile({ ...production, ...prefs })).toMatchObject({ ...production, ...prefs });
    expect(readProfile(containment)).toMatchObject({ ...containment, items: [], containers: [] });
    expect(readProfile(readProfile(containment))).toEqual(readProfile(containment));
    for (const invalid of [
      {}, { items: profile.items }, { ...production, watch: 'minecraft:chicken' }, { ...production, maxOutside: 0 },
      { ...containment, maxOutside: -1 }, { ...containment, maxOutside: 0.5 },
      { ...production, minimumPerHour: { 'minecraft:egg': -1 } }, { ...production, minimumPerHour: { 'minecraft:dirt': 0 } },
      { ...production, minimumPerHour: { 'minecraft:egg': Infinity } }, { ...production, target: 3 }, { ...containment, conditions: [] },
    ]) expect(() => readProfile(invalid)).toThrow();
  });

  it('uses the shared Region reader and records the mount in sample order', () => {
    const { plan, placement } = prepareSimulation(bytes, { ...profile, anchor: [2, 0, 1] });
    expect(plan.origin).toEqual([-2, 100, -1]);
    expect(plan.positions).toEqual([[2.5, 0, 1.5]]);
    expect(placement.blocks).toBe(1);
    expect(placement.occupants).toEqual([
      { id: 'minecraft:oak_boat', pos: [2.5, 0, 1.5] }, { id: 'minecraft:chicken', riding: 0 },
    ]);
    expect(sampleTicks(profile)).toEqual([0, 100, 120, 300]);
    const { warmupTicks, measureTicks, ...minimal } = profile;
    expect(readProfile(minimal)).toMatchObject({ warmupTicks: 24000, measureTicks: 72000 });
  });

  it('rejects ambiguous or unsupported measurements', () => {
    expect(() => readProfile({ ...profile, containers: [[1, 0, 1], [1, 0, 1]] })).toThrow(/Duplicate/);
    expect(() => readProfile({ ...profile, min: [4, 2, 1] })).toThrow(/min and max/);
    expect(() => readProfile({ ...profile, measurementTicks: 5 })).toThrow(/Unknown/);
    expect(() => readProfile({ ...profile, measureTicks: 0 })).toThrow(/measureTicks/);
    expect(() => prepareSimulation(bytes, { ...profile, anchor: [17, 0, 0] })).toThrow(/stone pad/);
    expect(() => prepareSimulation(bytes, { ...profile, containers: [[4, 0, 0]] })).toThrow(/outside Region/);
    expect(() => prepareSimulation(writeLitematic({ ...input, dataVersion: 1 }), profile)).toThrow(/26.3/);
    const multiple = writeLitematic({ ...input, regions: [region, { ...region, name: 'second' }] });
    expect(() => prepareSimulation(multiple, profile)).toThrow(/one Region/);
  });

  it('rejects arbitrary scratch paths and a server with the wrong hash before starting Java', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'simulation-'));
    try {
      const errors: string[] = [];
      const io = { cwd, stdout() {}, stderr: (line: string) => errors.push(line) };
      expect(await main(['simulate', 'pond.litematic'], io)).toBe(2);
      expect(await main(['simulate', 'pond/scratch/other.litematic'], io)).toBe(2);
      expect(await main(['simulate', 'pond/other/pond.litematic'], io)).toBe(2);
      writeFileSync(join(cwd, 'pond_v001.litematic'), bytes);
      writeFileSync(join(cwd, 'test.json'), JSON.stringify(profile));
      const code = await main(['simulate', 'pond_v001.litematic', '--profile', 'test.json', '--server-jar', 'test.json'], io);
      expect(code).toBe(1);
      expect(errors.at(-1)).toMatch(/SHA-256/);
      expect(readdirSync(cwd)).toHaveLength(2);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

function sample(tick: number, count: number, seen: number) {
  return { tick, clock: tick + 100, counts: [count], ages: [tick, tick], seen };
}
const first = { tick: 120, uuid: 'first', pos: [1, 0, 0] };
const last = { tick: 300, uuid: 'last', pos: [3, 1, 2] };
const rows = [sample(0, 1, 0), sample(100, 2, 0), first, sample(120, 4, 1), last, sample(300, 6, 2)];
const raw = (records: unknown[]) => records.map(r => JSON.stringify(r)).join('\n');

describe('simulation evidence', () => {
  it('does not accept sightings for an unobserved entity type', () => {
    const onlyItems = readProfile({ ...production, warmupTicks: 120, measureTicks: 180 });
    expect(() => summarize(raw(rows), onlyItems, 2)).toThrow(/Unexpected sighting/);
  });

  it('separates warm-up, handles inclusive edges and reports net gains per simulated hour', () => {
    const { spawns, summary } = summarize(raw(rows), profile, 2);
    expect(spawns).toEqual([
      { ...first, inside: true, phase: 'warmup' }, { ...last, inside: false, phase: 'measurement' },
    ]);
    expect(summary.warmup?.items['minecraft:egg']?.delta).toBe(3);
    expect(summary.measurement.items['minecraft:egg']).toEqual({ initial: 4, final: 6, delta: 2, perHour: 800 });
    expect(summary.measurement).toMatchObject({ inside: 0, outside: 1 });
    expect(summary.allSpawns).toEqual({ total: 2, outside: 1 });
  });

  it('accepts zero output and no warm-up', () => {
    const stream = raw([0, 100, 180].map(tick => ({ ...sample(tick, 0, 0), clock: 217 + tick })));
    const { summary } = summarize(stream, { ...profile, warmupTicks: 0 }, 2);
    expect(summary.setupTicks).toBe(217);
    expect(summary.warmup).toBeUndefined();
    expect(summary.measurement.items['minecraft:egg']?.perHour).toBe(0);
  });

  it('rejects partial, stalled or inconsistent observations', () => {
    const beforeEnd = rows.slice(0, -1);
    const end = sample(300, 6, 2);
    expect(() => summarize(raw(beforeEnd), profile, 2)).toThrow(/Incomplete/);
    expect(() => summarize(raw(rows.filter(r => r.tick !== 100)), profile, 2)).toThrow(/order/);
    expect(() => summarize(raw([...beforeEnd, last, end]), profile, 2)).toThrow(/repeated/);
    expect(() => summarize(raw([...beforeEnd, { ...end, seen: 1 }]), profile, 2)).toThrow(/spawn evidence/);
    expect(() => summarize(raw([...beforeEnd, { ...end, clock: 399 }]), profile, 2)).toThrow(/clock/);
    expect(() => summarize(raw([...beforeEnd, { ...end, ages: [300, 299] }]), profile, 2)).toThrow(/ticking/);
    expect(() => summarize(raw(rows), profile, 3)).toThrow(/ticking/);
  });
});

const jar = process.env.TUFF_KIT_SERVER_JAR;
it.skipIf(!jar)('keeps scratch trials apart from numbered evidence with the default profile and jar', async () => {
  const root = mkdtempSync(join(tmpdir(), 'simulation test-'));
  try {
    const cwd = join(root, 'pond');
    const scratch = join(cwd, 'scratch');
    mkdirSync(scratch, { recursive: true });
    const numbered = writeLitematic({ ...input, name: 'Pond v001' });
    writeFileSync(join(scratch, 'pond.litematic'), bytes);
    writeFileSync(join(cwd, 'pond_v001.litematic'), numbered);
    const errors: string[] = [];
    const io = { cwd, stdout() {}, stderr: (line: string) => errors.push(line) };
    for (const [file, folder, data, requested] of [
      ['scratch/pond.litematic', 'trials', bytes, production],
      ['pond_v001.litematic', 'simulations', numbered, containment],
    ] as const) {
      const config = { ...requested, warmupTicks: 0, measureTicks: 20, conditions: 'Normal' };
      writeFileSync(join(scratch, 'simulation.json'), JSON.stringify(config));
      const code = await main(['simulate', file], io);
      expect(code, errors.join('')).toBe(0);
      const parent = join(scratch, folder);
      expect(readdirSync(parent)).toHaveLength(1);
      const results = join(parent, readdirSync(parent)[0]!);
      const details = JSON.parse(readFileSync(join(results, 'conditions.json'), 'utf8'));
      expect(details).toMatchObject({
        schematic: file.split('/').at(-1), sha256: createHash('sha256').update(data).digest('hex'), profile: readProfile(config),
      });
      const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'));
      expect(summary.allSpawns.total).toBe(0);
      expect(Object.keys(summary.measurement.items)).toEqual(readProfile(config).items);
      if (folder === 'trials') expect(readdirSync(scratch).sort()).toEqual(['pond.litematic', 'simulation.json', 'trials']);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 240_000);

it.skipIf(!jar)('runs GameTest with an existing passenger of the observed type', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'simulation test-'));
  try {
    writeFileSync(join(cwd, 'pond_v001.litematic'), bytes);
    writeFileSync(join(cwd, 'test.json'), JSON.stringify(profile));
    const args = ['simulate', 'pond_v001.litematic', '--profile', 'test.json', '--server-jar', resolve(jar!)];
    const errors: string[] = [];
    const code = await main(args, { cwd, stdout() {}, stderr: text => errors.push(text) });
    if (code !== 0) {
      const message = errors.join('');
      const log = message.match(/See (.+server\.log)/)?.[1];
      throw new Error(message + (log ? readFileSync(log, 'utf8').slice(-2000) : ''));
    }
    const folder = join(cwd, 'scratch', 'simulations');
    const results = join(folder, readdirSync(folder)[0]!);
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'));
    expect(summary.allSpawns.total).toBe(0);
    expect(summary.measurement.end).toBe(300);
    expect(readFileSync(join(results, 'observations.jsonl'), 'utf8')).toContain('"ages":[300,300]');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 120_000);
